"""The mist: one worry is one light in it. What was said there, what was guessed and what the person agreed to are kept apart.
Of all this only what the person said, in their own words, can become a memory (grow.py). Nothing the self of 2030 says, no
guess and no light ever does, agreed to or not."""
import json, time, traceback
from datetime import datetime
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from . import future, grow, store

SCHEMA = """
CREATE TABLE IF NOT EXISTS fogs(id INTEGER PRIMARY KEY, title TEXT NOT NULL, opened REAL NOT NULL, seen REAL NOT NULL, private INT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS fog_turns(id INTEGER PRIMARY KEY, fog INT NOT NULL REFERENCES fogs(id) ON DELETE CASCADE, role TEXT NOT NULL, text TEXT NOT NULL, ts REAL NOT NULL, meta TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS fog_guesses(id INTEGER PRIMARY KEY, fog INT NOT NULL REFERENCES fogs(id) ON DELETE CASCADE, turn INT NOT NULL, text TEXT NOT NULL, sources TEXT NOT NULL, ts REAL NOT NULL, agreed INT);
CREATE TABLE IF NOT EXISTS fog_lights(id INTEGER PRIMARY KEY, fog INT NOT NULL REFERENCES fogs(id) ON DELETE CASCADE, text TEXT NOT NULL, deed TEXT NOT NULL DEFAULT '', sources TEXT NOT NULL, ts REAL NOT NULL);
"""
router = APIRouter(prefix="/api/p/{pid}/fogs")
_ready: set[tuple] = set()


def _v(pid) -> store.Vault:
    try:
        v = store.vault(pid)
    except KeyError:
        raise HTTPException(404, "没有这个人物")
    if (key := (str(v.dir), id(v))) not in _ready:
        v.db.executescript(SCHEMA)
        _ready.add(key)
    return v


def _fog(v, fid) -> dict:
    r = v.db.execute("SELECT * FROM fogs WHERE id=?", (fid,)).fetchone()
    if not r:
        raise HTTPException(404, "这团雾已经不在了")
    return dict(r)


def _write(v, *steps):
    with v.lock, v.db:
        return [v.db.execute(q, a).lastrowid for q, a in steps][-1]


def _source(h) -> dict:
    """Enough to recognise the memory by, should it be deleted later."""
    return {"id": h["id"], "title": h["title"], "ts": h["ts"], "kind": h["kind"]}


def _lights(v, fid=None) -> list[dict]:
    q, a = ("WHERE fog=? ", (fid,)) if fid else ("", ())
    return [dict(r) | {"sources": json.loads(r["sources"])} for r in v.db.execute(f"SELECT * FROM fog_lights {q}ORDER BY ts", a)]


def _view(v, f) -> dict:
    turns = [dict(r) | {"meta": json.loads(r["meta"])} for r in v.db.execute("SELECT id,role,text,ts,meta FROM fog_turns WHERE fog=? ORDER BY id", (f["id"],))]
    guesses = [dict(r) | {"sources": json.loads(r["sources"])} for r in v.db.execute("SELECT id,turn,text,sources,ts,agreed FROM fog_guesses WHERE fog=? ORDER BY id", (f["id"],))]
    return f | {"turns": turns, "guesses": guesses, "lights": _lights(v, f["id"])}


class Worry(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class Verdict(BaseModel):
    agreed: bool | None = None


class Light(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    deed: str = Field("", max_length=300)


@router.get("")
def fogs(pid: str):
    v = _v(pid)
    n = dict(v.db.execute("SELECT fog,count(*) FROM fog_turns WHERE role='user' GROUP BY fog").fetchall())
    lit: dict = {}
    for x in _lights(v):
        lit.setdefault(x["fog"], []).append(x)
    return [dict(r) | {"said": n.get(r["id"], 0), "lights": lit.get(r["id"], [])} for r in v.db.execute("SELECT * FROM fogs ORDER BY id")]


@router.get("/all")
def everything(pid: str):
    """All of it as plain JSON, to take away."""
    v = _v(pid)
    return [_view(v, dict(r)) for r in v.db.execute("SELECT * FROM fogs ORDER BY id")]


@router.post("")
def enter(pid: str, b: Worry):
    v, text, now = _v(pid), b.text.strip(), time.time()
    if not text:
        raise HTTPException(400, "先写下一句")
    line = text.splitlines()[0]
    fid = _write(v, ("INSERT INTO fogs(title,opened,seen) VALUES(?,?,?)", (line[:24] + ("…" if len(line) > 24 else ""), now, now)))
    return _view(v, _fog(v, fid))


@router.get("/{fid}")
def look(pid: str, fid: int):
    v = _v(pid)
    return _view(v, _fog(v, fid))


@router.delete("/{fid}")
def forget(pid: str, fid: int):
    v = _v(pid)
    _fog(v, fid)
    _write(v, ("DELETE FROM fogs WHERE id=?", (fid,)), grow.hush(f"fog:{fid}"))
    return {"ok": True}


def _speak(v, f, text):
    fid, now = f["id"], time.time()
    past = v.db.execute("SELECT id,role,text,ts,meta FROM fog_turns WHERE fog=? ORDER BY id", (fid,)).fetchall()
    # Interrupted before an answer came, and asked again: the same words are not said twice.
    if past and past[-1]["role"] == "user" and past[-1]["text"] == text:
        past = past[:-1]
        _write(v, ("UPDATE fogs SET seen=? WHERE id=?", (now, fid)))
    else:
        _write(v, ("INSERT INTO fog_turns(fog,role,text,ts) VALUES(?,'user',?,?)", (fid, text, now)), ("UPDATE fogs SET seen=? WHERE id=?", (now, fid)))
    today = f"{datetime.now():%Y-%m-%d}"
    history = [{"role": r["role"], "content": (f"（{d} 说的）" if r["role"] == "user" and (d := f"{datetime.fromtimestamp(r['ts']):%Y-%m-%d}") != today else "") + r["text"], "danger": bool(json.loads(r["meta"]).get("danger"))} for r in past]
    denied = [r[0] for r in v.db.execute("SELECT text FROM fog_guesses WHERE fog=? AND agreed=0", (fid,))]
    hits, reading, danger, out = [], {}, False, ""
    for ev, d in future.talk(v, text, history, keep=bool(f["private"]), denied=denied):
        if ev == "recall":
            hits = d["hits"]
            if d["private"] or any(h["private"] for h in hits):      # from now on, before anything else happens
                _write(v, ("UPDATE fogs SET private=1 WHERE id=?", (fid,)))
            yield "recall", {"hits": [_source(h) for h in hits], "private": d["private"]}
        elif ev == "reading":
            reading = d
            yield "words", [{"text": w["quote"], **_source(hits[w["id"] - 1])} for w in d["words"]]
        elif ev == "danger":
            danger = True
            yield ev, d
        elif ev == "token":
            out = d
        elif ev == "done":
            meta = {"sources": [_source(h) for h in hits], "danger": danger, "faults": d.get("faults", [])}
            tid = _write(v, ("INSERT INTO fog_turns(fog,role,text,ts,meta) VALUES(?,'assistant',?,?,?)", (fid, out, time.time(), json.dumps(meta, ensure_ascii=False))))
            if reading.get("unsaid") and not danger:
                _write(v, ("INSERT INTO fog_guesses(fog,turn,text,sources,ts) VALUES(?,?,?,?,?)",
                           (fid, tid, reading["unsaid"], json.dumps([_source(hits[i - 1]) for i in dict.fromkeys(reading["basis"])], ensure_ascii=False), time.time())))
            if not danger:
                grow.recalled(v, text, out, hits, src=f"fog:{fid}:{now}", ts=now, private=bool(_fog(v, fid)["private"]))
            grow.wake(v)
            yield "done", _view(v, _fog(v, fid))
        else:
            yield ev, d


@router.post("/{fid}/say")
def say(pid: str, fid: int, b: Worry):
    v = _v(pid)
    f, text = _fog(v, fid), b.text.strip()
    if not text:
        raise HTTPException(400, "先写下一句")

    def gen():
        try:
            for ev, d in _speak(v, f, text):
                yield f"event: {ev}\ndata: {json.dumps(d, ensure_ascii=False)}\n\n"
        except Exception as e:
            traceback.print_exc()
            yield f"event: error\ndata: {json.dumps({'message': f'内部错误：{type(e).__name__}'}, ensure_ascii=False)}\n\n"
    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@router.post("/{fid}/guesses/{gid}")
def judge(pid: str, fid: int, gid: int, b: Verdict):
    v = _v(pid)
    _fog(v, fid)
    _write(v, ("UPDATE fog_guesses SET agreed=? WHERE id=? AND fog=?", (None if b.agreed is None else int(b.agreed), gid, fid)))
    return _view(v, _fog(v, fid))


@router.post("/{fid}/lights")
def light(pid: str, fid: int, b: Light):
    """Only the person lights something, in words the person sent. It leans on what was agreed to, or else on what was quoted."""
    v = _v(pid)
    f = _view(v, _fog(v, fid))
    if not b.text.strip():
        raise HTTPException(400, "先写下一句")
    found = [s for g in f["guesses"] if g["agreed"] for s in g["sources"]]
    if not found:
        for t in f["turns"]:
            cited = [int(n) for m in future.MARK.finditer(t["text"]) for n in future.re.findall(r"\d+", m[2])] if t["role"] == "assistant" else []
            found += [t["meta"]["sources"][n - 1] for n in cited if 0 < n <= len(t["meta"].get("sources", []))]
    own = list({s["id"]: s for s in found}.values())
    _write(v, ("INSERT INTO fog_lights(fog,text,deed,sources,ts) VALUES(?,?,?,?,?)", (fid, b.text.strip(), b.deed.strip(), json.dumps(own, ensure_ascii=False), time.time())))
    return _view(v, _fog(v, fid))


@router.delete("/{fid}/lights/{lid}")
def dim(pid: str, fid: int, lid: int):
    v = _v(pid)
    _fog(v, fid)
    _write(v, ("DELETE FROM fog_lights WHERE id=? AND fog=?", (lid, fid)))
    return _view(v, _fog(v, fid))
