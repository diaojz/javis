"""HTTP API. Listens on loopback only; refuses foreign Host/Origin so web pages cannot reach the vaults."""
import asyncio, base64, hmac, json, os, re, shutil, tempfile, threading, traceback
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse
import httpx
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from starlette.middleware.gzip import DEFAULT_EXCLUDED_CONTENT_TYPES, GZipMiddleware
from . import atlas, brain, config, demo, embed, fog, grow, handoff, ingest, media, mock, pack, store, tts

LOCAL = {"127.0.0.1", "localhost", "[::1]"}


def warm():
    try:
        embed.query("预热")
        embed.rerank("预热", ["预热"])
        s = config.load()
        if not config.relay_speech(s):
            media.warm()
            if s["speaker"] and not config.gemini_speech(s):
                tts.warm(s["speaker"])
        m = config.llm()
        if m["provider"] == "ollama":
            httpx.post(m["url"] + "/api/generate", timeout=180,
                       json={"model": m["model"], "keep_alive": "45m", "options": {"num_ctx": 16384}})
    except Exception as e:
        print("预热跳过：", e)
    try:
        embed.on_gpu()                                # last: everything answers without it, only slower
    except Exception as e:
        print("重排留在 CPU 上：", e)


@asynccontextmanager
async def life(_):
    config.VAULTS.mkdir(parents=True, exist_ok=True)
    config.save({})
    ingest.start()
    grow.start()
    threading.Thread(target=warm, daemon=True).start()
    yield


app = FastAPI(title="JARVIS", lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'")


class Squeeze(GZipMiddleware):
    """Compress for a browser that comes in over the tunnel. On this machine it would only cost time, and a range must
    keep its bytes. Event streams stay as they are (excluded by default)."""
    async def __call__(self, scope, receive, send):
        h = dict(scope.get("headers") or [])
        host = re.sub(r":\d+$", "", h.get(b"host", b"").decode("latin-1").lower())
        await (self.app if host in LOCAL or b"range" in h else super().__call__)(scope, receive, send)


app.add_middleware(Squeeze, compresslevel=6, exclude_content_types=(*DEFAULT_EXCLUDED_CONTENT_TYPES, "application/octet-stream"))


@app.middleware("http")
async def guard(req: Request, call):
    host = re.sub(r":\d+$", "", req.headers.get("host", "").lower())
    origin = req.headers.get("origin")
    origin_host = re.sub(r":\d+$", "", urlparse(origin).netloc.lower()) if origin else ""
    allowed = LOCAL | config.PUBLIC_HOSTS
    if host not in allowed or (origin and origin_host not in allowed) \
            or req.headers.get("sec-fetch-site") == "cross-site":
        return JSONResponse({"detail": "只接受本机访问"}, 403)
    if host not in LOCAL:
        if not config.PUBLIC_PASSWORD:
            return JSONResponse({"detail": "未配置访问密码"}, 403)
        ok = False
        auth = req.headers.get("authorization", "")
        if auth[:6].lower() == "basic ":
            try:
                ok = hmac.compare_digest(base64.b64decode(auth[6:]).decode(), f"{config.PUBLIC_USER}:{config.PUBLIC_PASSWORD}")
            except Exception:
                ok = False
        if not ok:
            return Response("需要登录", status_code=401, headers={"WWW-Authenticate": 'Basic realm="JARVIS", charset="UTF-8"'})
    r = await call(req)
    r.headers["X-Content-Type-Options"] = "nosniff"
    r.headers["X-Frame-Options"] = "DENY"
    r.headers["Referrer-Policy"] = "no-referrer"
    if not req.url.path.startswith("/api/"):
        r.headers["Content-Security-Policy"] = CSP
        # names under assets/ carry a hash of the content; private: the copy in the tunnel's cache would skip the password
        named = req.url.path.startswith("/assets/") and r.status_code in (200, 206, 304)
        r.headers["Cache-Control"] = "private, max-age=31536000, immutable" if named else "no-cache"
    return r


@app.exception_handler(brain.LLMError)
async def _llm(_, e): return JSONResponse({"detail": str(e)}, 502)


@app.exception_handler(media.SpeechError)
async def _speech(_, e): return JSONResponse({"detail": str(e)}, 502)


@app.exception_handler(ValueError)
async def _val(_, e): return JSONResponse({"detail": str(e)}, 400)


@app.exception_handler(FileNotFoundError)
async def _nf(_, e): return JSONResponse({"detail": str(e)}, 404)


def V(pid) -> store.Vault:
    try:
        return store.vault(pid)
    except KeyError:
        raise HTTPException(404, "没有这个人物")


# ---- system
RELAY_MODELS = ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]       # the best first, then the quicker ones
SECRETS = ("api_key", "speech_key")


def public(s): return s | {k: bool(s[k]) for k in SECRETS}


def llm_status(s):
    m, ms = config.llm(s), []
    try:
        ms = [x["name"] for x in httpx.get(s["local_url"] + "/api/tags", timeout=2).json()["models"]]
    except (httpx.HTTPError, KeyError, ValueError):
        pass
    ok = bool(m["model"]) if m["provider"] == "openai" else m["model"] in ms or m["model"] + ":latest" in ms
    return {"ok": ok, "models": ms, "relay_models": RELAY_MODELS, "model": m["model"], "local": config.is_local(m["url"]), "fallback": m["fallback"]}


@app.get("/api/system")
def system():
    s, ps = config.load(), store.personas()
    if ps and s["active"] not in [p["id"] for p in ps]:
        s = config.save({"active": ps[0]["id"]})
    return {"personas": ps, "active": s["active"] if ps else "",
            "llm": llm_status(s), "speech": {"relay": config.relay_speech(s), "gemini": config.gemini_speech(s), "quick": not config.relay_speech(s) and media.quick_ear(), "voices": media.RELAY_VOICES + tts.GEMINI_VOICES, "people": tts.people()}, "settings": public(s)}


class Settings(BaseModel):
    provider: str | None = Field(None, pattern="^(ollama|openai)$")
    base_url: str | None = Field(None, pattern="^https?://")
    model: str | None = None
    voice_model: str | None = Field(None, max_length=100)
    future_model: str | None = Field(None, max_length=100)
    api_key: str | None = None
    local_url: str | None = Field(None, pattern="^https?://")
    local_model: str | None = None
    speech: str | None = Field(None, pattern="^(relay|gemini|local)$")
    speech_url: str | None = Field(None, pattern="^(https?://|$)")
    speech_key: str | None = None
    speech_voice: str | None = Field(None, pattern="^[A-Za-z0-9_-]{1,64}$")
    speaker: str | None = Field(None, pattern="^(%s|)$" % "|".join(tts.PEOPLE))
    voice: str | None = None
    speech_rate: int | None = Field(None, ge=80, le=400)
    caption_media: bool | None = None
    grow: bool | None = None
    active: str | None = None


@app.patch("/api/settings")
def settings(b: Settings):
    d, cur = b.model_dump(exclude_none=True), config.load()
    if d.get("active"):
        V(d["active"])
    for k in ("base_url", "local_url", "speech_url"):
        if d.get(k, "").startswith("http://") and not config.is_local(d[k]):
            raise ValueError("远端服务必须使用 https，避免隐私明文传输")
    for url, key in (("base_url", "api_key"), ("speech_url", "speech_key")):
        if d.get(url, cur[url]) != cur[url] and key not in d:
            d[key] = ""                               # never hand an old key to a new host
    return public(config.save(d))


@app.post("/api/check/{what}")
def check(what: str):
    """Really call the configured service, so that a saved key is known to work."""
    if what == "llm":
        m, v = config.llm(), config.llm(voice=True)
        text = [brain.complete([{"role": "system", "content": "你是 JARVIS。"}, {"role": "user", "content": "用一句话报到。"}], limit=80, voice=x)[:200]
                for x in ([False, True] if v["model"] != m["model"] else [False])]
        return {"model": m["model"], "voice_model": v["model"], "local": config.is_local(m["url"]), "text": text[0]}
    if what == "speech":
        said = "安静的夜里，系统已经就绪。"
        audio, _ = media.say(said)
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "a.bin"
            p.write_bytes(audio)
            s = config.load()
            return {"relay": config.relay_speech(s), "gemini": config.gemini_speech(s), "said": said, "text": media.hear(p)}
    raise HTTPException(404)


@app.get("/api/voices")
def voices(): return media.voices()


class Say(BaseModel):
    text: str = Field(min_length=1, max_length=600)


@app.post("/api/tts")
async def read_aloud(b: Say, req: Request):
    """Sentences wait in line for the one voice. Those of an answer that was interrupted leave the line.
    A voice of this machine is sent while it is being made (audio/pcm), any other one as a file."""
    gone, made, loop = threading.Event(), asyncio.Queue(), asyncio.get_running_loop()
    job = asyncio.create_task(asyncio.to_thread(media.say, b.text, gone, lambda *x: loop.call_soon_threadsafe(made.put_nowait, x)))
    job.add_done_callback(lambda _: made.put_nowait(None))
    # The body is read, so the next message is the goodbye. is_disconnected() never sees it behind the middleware above.
    left = asyncio.create_task(req.receive())
    left.add_done_callback(lambda _: gone.set() if not left.cancelled() else None)
    try:
        first = await made.get()
    except asyncio.CancelledError:
        gone.set(); left.cancel()
        raise
    if first is None:
        left.cancel()
        audio, mime = await job
        return Response(audio, media_type=mime)

    async def pieces():
        try:
            x = first
            while x:
                yield x[1]
                x = await made.get()
            await job                                  # broken off half-way: the browser must hear of it
        finally:
            gone.set(); left.cancel()
    return StreamingResponse(pieces(), media_type=f"audio/pcm;rate={first[0]}")


# ---- personas
class NewPersona(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    bio: str = Field("", max_length=2000)
    aliases: list[str] = []
    hue: int = Field(190, ge=0, le=360)


class EditPersona(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=60)
    bio: str | None = Field(None, max_length=2000)
    aliases: list[str] | None = None
    hue: int | None = Field(None, ge=0, le=360)


@app.post("/api/personas")
def new_persona(b: NewPersona):
    p = store.create(b.name, bio=b.bio, aliases=b.aliases, hue=b.hue)
    config.save({"active": p["id"]})
    return p


@app.post("/api/personas/demo")
def demo_persona():
    p = demo.create()
    config.save({"active": p["id"]})
    return p


@app.post("/api/personas/restore")
def restore(file: UploadFile = File(), password: str = Form()):
    with tempfile.NamedTemporaryFile() as t:
        shutil.copyfileobj(file.file, t)
        t.flush()
        p = pack.restore(Path(t.name), password)
    config.save({"active": p["id"]})
    return p


@app.patch("/api/p/{pid}")
def edit_persona(pid: str, b: EditPersona):
    return V(pid).patch_persona(**b.model_dump())


@app.delete("/api/p/{pid}")
def drop_persona(pid: str, confirm: str):
    if confirm != V(pid).persona["name"]:
        raise HTTPException(400, "名字不一致，没有删除")
    if any(j["persona"] == pid and j["state"] in ("running", "queued") for j in ingest.jobs.values()) or \
            brain.distilling.get(pid, {}).get("state") == "running":
        raise HTTPException(409, "还有任务在处理，等它结束再删除")
    store.destroy(pid)
    return {"ok": True}


class Pw(BaseModel):
    password: str


@app.post("/api/p/{pid}/export")
def export(pid: str, b: Pw):
    v = V(pid)
    fd, name = tempfile.mkstemp(suffix=".jarvis", dir=config.DATA)
    os.close(fd)
    try:
        pack.export(v, b.password, Path(name))
    except BaseException:
        os.unlink(name)
        raise
    return FileResponse(name, filename=f"{v.persona['name']}.jarvis", background=BackgroundTask(os.unlink, name))


# ---- memory
@app.get("/api/p/{pid}/stats")
def stats(pid: str):
    v = V(pid)
    return v.stats() | {"people_top": v.people(24), "inbox": str(v.dir / "inbox")}


@app.get("/api/p/{pid}/people")
def people(pid: str): return V(pid).people()


@app.get("/api/p/{pid}/atlas")
def get_atlas(pid: str): return Response(atlas.raw(V(pid)), media_type="application/json")


@app.get("/api/p/{pid}/search")
def search(pid: str, q: str, k: int = 20, kind: str | None = None, person: str | None = None,
           start: float | None = None, end: float | None = None):
    hits, info = V(pid).search(q, max(1, min(k, 100)), kind, start, end, person)
    return {"hits": hits, **info}


@app.get("/api/p/{pid}/chunk/{cid}")
def chunk(pid: str, cid: int):
    r = V(pid).get([cid])
    if not r:
        raise HTTPException(404, "这段记忆已不存在")
    return r[cid]


@app.get("/api/p/{pid}/chunk/{cid}/roots")
def roots(pid: str, cid: int):
    try:
        return grow.roots(V(pid), cid)
    except KeyError:
        raise HTTPException(404, "这段记忆已不存在")


@app.get("/api/p/{pid}/grown")
def grown(pid: str, after: int | None = None):
    """Leaves that grew out of conversations since chunk `after`, newest first, and whether more may be on the way. Without `after`: the last ones."""
    v, busy = V(pid), grow.growing(pid)             # asked first: a leaf that comes in between is seen now or next time
    last = v.db.execute("SELECT coalesce(max(id),0) FROM chunks").fetchone()[0]
    ids = [r[0] for r in v.db.execute("SELECT c.id FROM chunks c JOIN docs d ON d.id=c.doc_id WHERE d.source='dialog' AND c.id>? ORDER BY c.id DESC LIMIT 50", (after or 0,))]
    got = v.get(ids)
    return {"growing": busy, "last": last, "leaves": [got[i] for i in ids if i in got]}


@app.get("/api/p/{pid}/timeline")
def timeline(pid: str, before: float | None = None, before_id: int | None = None, after: float | None = None, limit: int = 60):
    v, w, a = V(pid), "ts IS NOT NULL", []
    if before is not None and before_id is not None:      # many messages share one second: page by (ts, id)
        w += " AND (ts<? OR (ts=? AND id<?))"
        a += [before, before, before_id]
    elif before is not None:
        w += " AND ts<?"
        a.append(before)
    if after is not None:
        w += " AND ts>=?"
        a.append(after)
    ids = [r[0] for r in v.db.execute(f"SELECT id FROM chunks WHERE {w} ORDER BY ts DESC, id DESC LIMIT ?", (*a, max(1, min(limit, 200))))]
    got = v.get(ids)
    return [got[i] for i in ids]


def asset(v, sub: str, name: str):
    p = v.asset(sub, name)
    if not p or not p.is_file():
        raise HTTPException(404)
    return FileResponse(p)


@app.get("/api/p/{pid}/thumb/{cid}")
def thumb(pid: str, cid: int):
    v = V(pid)
    r = v.db.execute("SELECT thumb FROM chunks WHERE id=?", (cid,)).fetchone()
    if not r or not r[0]:
        raise HTTPException(404)
    return asset(v, "thumbs", r[0])


@app.get("/api/p/{pid}/media/{doc}")
def media_file(pid: str, doc: int):
    v = V(pid)
    r = v.db.execute("SELECT file FROM docs WHERE id=?", (doc,)).fetchone()
    if not r or not r[0]:
        raise HTTPException(404)
    return asset(v, "files", r[0])


@app.get("/api/p/{pid}/docs")
def docs(pid: str, source: str | None = None):
    """Leaves from conversations are one document each. In the whole list they are one line, `source=dialog` lists them."""
    db, one = V(pid).db, source == "dialog"
    rows = [dict(r) for r in db.execute("SELECT id,title,kind,source,added,chunks,chars,coalesce(json_extract(meta,'$.tier'),'')='local' private,"
                                        "(SELECT substr(text,1,120) FROM chunks WHERE ?1 AND doc_id=docs.id) text,(SELECT id FROM chunks WHERE ?1 AND doc_id=docs.id) chunk "
                                        "FROM docs WHERE (source='dialog')=?1 ORDER BY id DESC LIMIT 1000", (one,))]
    if one:
        return rows
    said = db.execute("SELECT count(*) leaves,sum(chunks) chunks,sum(chars) chars,max(added) added FROM docs WHERE source='dialog'").fetchone()
    return ([dict(said) | {"id": 0, "title": "对话里长出的记忆", "kind": "said", "source": "dialog", "private": 0}] if said["leaves"] else []) + rows


@app.delete("/api/p/{pid}/docs/{doc}")
def del_doc(pid: str, doc: int):
    if not V(pid).delete_doc(doc):
        raise HTTPException(404)
    return {"ok": True}


# ---- ingest
@app.post("/api/p/{pid}/files")
def upload(pid: str, files: list[UploadFile] = File(), private: bool = Form(False)):
    V(pid)
    out = []
    for f in files:
        name = Path((f.filename or "file").replace("\\", "/")).name[-80:] or "file"
        tmp = Path(tempfile.mkdtemp(prefix="jarvis-up-"))
        dest = tmp / name
        with dest.open("wb") as o:
            shutil.copyfileobj(f.file, o)
        out.append(ingest.public(ingest.queue_upload(pid, tmp, dest, name, private)))
    return out


class PathIn(BaseModel):
    path: str
    private: bool = False


@app.post("/api/p/{pid}/path")
def from_path(pid: str, b: PathIn):
    V(pid)
    js = ingest.queue_path(pid, b.path, b.private)
    if not js:
        raise ValueError("这个文件夹里没有支持的文件")
    return [ingest.public(j) for j in js]


class Note(BaseModel):
    text: str = Field(min_length=1, max_length=200000)
    title: str = Field("手记", max_length=120)
    ts: float | None = None
    private: bool = False


@app.post("/api/p/{pid}/note")
def note(pid: str, b: Note):
    V(pid)
    return ingest.add_note(pid, b.text.strip(), b.title, when=b.ts, meta={"tier": "local"} if b.private else None)


@app.get("/api/p/{pid}/guide")
def guide(pid: str): return Response(handoff.guide(V(pid).persona), media_type="text/markdown; charset=utf-8")


@app.post("/api/p/{pid}/records")
def records(pid: str, b: handoff.Records): return handoff.take(V(pid), pid, b)


@app.get("/api/connectors")
def connectors(): return [{"id": k, "name": n, "found": p.exists()} for k, (n, p) in ingest.CONNECTORS.items()]


@app.post("/api/p/{pid}/connect/{kind}")
def connect(pid: str, kind: str):
    V(pid)
    if kind not in ingest.CONNECTORS:
        raise HTTPException(404)
    return ingest.public(ingest.queue_connector(pid, kind))


@app.get("/api/p/{pid}/jobs")
def job_list(pid: str):
    first = {"running": 0, "failed": 1}                 # a long queue must not push these off the list
    js = [j for j in list(ingest.jobs.values()) if j["persona"] == pid]
    return [ingest.public(j) for j in sorted(js, key=lambda j: (first.get(j["state"], 2), -j["created"]))[:300]]


@app.post("/api/transcribe")
def transcribe(file: UploadFile = File(), call: bool = False):
    # In the short sentences of a phone call Whisper sometimes reads the list of names out: leave it away. The quick model does not.
    a = "" if call and not media.quick_ear() else config.load()["active"]
    v = store.vault(a) if a else None
    names = [n for n in v.names() if n != "我"] + [p["name"] for p in v.people(16) if not p["self"]] if v else []
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "a.bin"
        with p.open("wb") as o:
            shutil.copyfileobj(file.file, o)
        return {"text": media.hear(p, names)}


# ---- simulated data, removable in one go
@app.post("/api/p/{pid}/mock")
def add_mock(pid: str): return mock.fill(V(pid))


@app.delete("/api/p/{pid}/mock")
def drop_mock(pid: str): return mock.clear(V(pid))


# ---- mind
@app.get("/api/p/{pid}/interview")
def interview(pid: str): return brain.interview(V(pid))


class Answer(BaseModel):
    q: str = Field(max_length=300)
    a: str = Field(min_length=1, max_length=50000)


@app.post("/api/p/{pid}/interview")
def interview_answer(pid: str, b: Answer): return brain.answer(V(pid), b.q, b.a.strip())


@app.get("/api/p/{pid}/portrait")
def portrait(pid: str):
    return {"portrait": V(pid).kv("portrait"), "status": brain.distilling.get(pid)}


@app.post("/api/p/{pid}/portrait")
def make_portrait(pid: str): return brain.distill(V(pid))


@app.get("/api/p/{pid}/dialog")
def dialog(pid: str, mode: str = "jarvis"):
    rs = V(pid).db.execute("SELECT id,role,text,sources,ts FROM dialog WHERE mode=? ORDER BY id DESC LIMIT 40", (mode,)).fetchall()[::-1]
    return [dict(r) | {"sources": json.loads(r["sources"])} for r in rs]


@app.delete("/api/p/{pid}/dialog")
def clear_dialog(pid: str, mode: str = "jarvis"):
    with V(pid).tx() as db:
        db.execute("DELETE FROM dialog WHERE mode=?", (mode,))
        if mode == "jarvis":
            db.execute(*grow.hush("dialog"))
    return {"ok": True}


class Ask(BaseModel):
    text: str = Field(min_length=1, max_length=8000)
    mode: str = Field("jarvis", pattern="^(jarvis|twin)$")
    voice: bool = False                                 # a phone call: short and spoken


class Search(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    web: bool = True
    kind: str | None = None
    person: str | None = None


def sse(events):
    def gen():
        try:
            for ev, data in events:
                yield f"event: {ev}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
        except Exception as e:
            traceback.print_exc()
            yield f"event: error\ndata: {json.dumps({'message': f'内部错误：{type(e).__name__}'}, ensure_ascii=False)}\n\n"
    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@app.post("/api/p/{pid}/chat")
def chat(pid: str, b: Ask):
    return sse(brain.chat(V(pid), b.text.strip(), b.mode, b.voice))


@app.post("/api/p/{pid}/ask")
def ask(pid: str, b: Search):
    return sse(brain.ask(V(pid), b.text.strip(), b.web, b.kind or None, b.person or None))


app.include_router(fog.router)
if config.WEB.exists():
    app.mount("/", StaticFiles(directory=config.WEB, html=True))


def main():
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=config.PORT, log_level="warning")


if __name__ == "__main__":
    main()
