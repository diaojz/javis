"""Import queue: files, folders, inbox, voice, notes and local macOS sources."""
import os, re, shutil, sqlite3, stat, tempfile, threading, time, traceback, uuid, zipfile
from pathlib import Path
from queue import Queue
from . import config, media, parsers, store

MAX_ZIP = 20 * 2**30
jobs: dict[str, dict] = {}
_q: Queue = Queue()
SKIP = {"node_modules", "__pycache__", "__MACOSX", ".git"}


def job(pid, name, fn, **extra) -> dict:
    j = {"id": uuid.uuid4().hex[:10], "persona": pid, "name": name, "state": "queued", "step": "排队中", "progress": 0.0,
         "chunks": 0, "error": "", "warnings": [], "created": time.time(), **extra}
    jobs[j["id"]] = j
    for old in [k for k, v in jobs.items() if v["state"] in ("done", "failed", "skipped")][:-400]:
        jobs.pop(old, None)
    _q.put((j, fn))
    return j


def _worker():
    while True:
        j, fn = _q.get()
        j["state"] = "running"
        try:
            v = store.vault(j["persona"])
            before = len(v.index)
            fn(v, j)
            j["chunks"] = len(v.index) - before
            if j["state"] == "running":
                j["state"], j["step"] = "done", f"完成，新增 {j['chunks']} 段记忆"
            if j["chunks"]:
                v.save_index()
        except (parsers.Unsupported, KeyError) as e:
            j["state"], j["error"] = "failed", "这个人物已被删除" if isinstance(e, KeyError) and str(e).strip("'") == j["persona"] else str(e)
        except Exception as e:
            traceback.print_exc()
            j["state"], j["error"] = "failed", f"{type(e).__name__}: {e}"[:300]
        finally:
            j["progress"] = 1.0
            if j["error"]:
                j["step"] = "失败"
            for t in j.pop("_tmp", []):
                shutil.rmtree(t, ignore_errors=True)


def start():
    threading.Thread(target=_worker, daemon=True, name="ingest").start()
    threading.Thread(target=_inbox, daemon=True, name="inbox").start()


def public(j):
    return {k: v for k, v in j.items() if not k.startswith("_")}


def _store_chunks(v, j, doc, chunks, total=None):
    buf, n = [], 0
    for c in chunks:
        buf.append(c)
        if len(buf) >= 256:
            n += v.add_chunks(doc, buf); buf = []
            j["step"] = f"写入记忆 {n}" + (f" / 约 {total}" if total else "")
            j["progress"] = min(0.98, n / total) if total else 0.5
    return n + v.add_chunks(doc, buf)


def import_file(v: store.Vault, j: dict, path: Path, name: str, private=False):
    ext = path.suffix.lower()
    if ext not in parsers.SUPPORTED:
        parsers.parse(path)                         # raises a readable Unsupported
    if ext == ".zip":
        return import_zip(v, j, path, name, private)
    import hashlib
    h = hashlib.sha256()
    with path.open("rb") as f:
        while b := f.read(1 << 20):
            h.update(b)
    sha, is_media = h.hexdigest(), ext in parsers.AUDIO | parsers.VIDEO | parsers.IMAGE
    kind = "voice" if ext in parsers.AUDIO else "video" if ext in parsers.VIDEO else "image" if ext in parsers.IMAGE else "text"
    if v.db.execute("SELECT 1 FROM docs WHERE sha=?", (sha,)).fetchone():
        j["state"], j["step"] = "skipped", "内容完全相同，已跳过"
        return
    parsed = None
    if not is_media:
        j["step"] = "解析中"
        parsed = parsers.parse(path)                # parse before writing: a bad file leaves nothing behind
        kind = "chat" if parsed.messages else parsed.items[0]["kind"]
    stored = None
    if is_media:
        stored = sha[:24] + ext
        shutil.copyfile(path, v.dir / "files" / stored)
    doc = v.add_doc(sha=sha, title=name, kind=kind, source=ext[1:], file=stored, meta={"tier": "local"} if private else None)
    try:
        if parsed:
            for i in range(0, len(parsed.messages), 20000):
                v.add_messages(doc, parsed.messages[i:i + 20000])
            def gen():
                yield from parsers.chat_chunks(parsed.messages)
                for it in parsed.items:
                    for t in parsers.split(it["text"]):
                        yield it | {"text": t}
            chars = sum(len(m[3]) for m in parsed.messages) + sum(len(i["text"]) for i in parsed.items)
            n = _store_chunks(v, j, doc, gen(), max(1, chars // 300))
        else:
            n = _media(v, j, doc, path, kind, sha)
        if not n:
            raise parsers.Unsupported({"voice": "没有识别到人声", "video": "没有识别到人声或画面内容"}.get(kind, "没有识别到可用内容"))
    except BaseException:
        v.delete_doc(doc)
        raise


def _media(v, j, doc, path, kind, sha):
    if kind == "image":
        j["step"] = "识别画面"
        im, when = media.open_image(path)
        text, warn = media.describe(im)
        if warn:
            j["warnings"].append(warn)
        media.thumb(im, v.dir / "thumbs" / f"{sha[:24]}.jpg")
        return v.add_chunks(doc, [{"kind": "image", "ts": when, "text": t, "thumb": f"{sha[:24]}.jpg"} for t in parsers.split(text)[:4]])
    info, n = media.probe(path), 0
    base = info["ts"]
    if info["audio"]:
        j["step"], j["progress"] = "语音转文字", 0.2
        n += v.add_chunks(doc, list(media.speech_chunks(media.transcribe(path, [n for n in v.names() if n != "我"] + [p["name"] for p in v.people(16) if not p["self"]]), kind, base)))
    if kind == "video":
        out = []
        for i, (at, im) in enumerate(media.frames(path, info["duration"])):
            j["step"], j["progress"] = f"理解画面 {i + 1}", 0.5 + i * 0.05
            text, warn = media.describe(im)
            if warn and warn not in j["warnings"]:
                j["warnings"].append(warn)
            if text:
                t = f"{sha[:24]}-{i}.jpg"
                media.thumb(im, v.dir / "thumbs" / t)
                out.append({"kind": "video", "ts": base and base + at, "offset": at, "text": text[:900], "thumb": t})
        n += v.add_chunks(doc, out)
    return n


def import_zip(v, j, path, name, private=False):
    tmp = Path(tempfile.mkdtemp(prefix="jarvis-zip-"))
    failed = done = 0
    try:
        with zipfile.ZipFile(path) as z:
            infos = [i for i in z.infolist() if not i.is_dir() and not stat.S_ISLNK(i.external_attr >> 16)
                     and Path(i.filename).suffix.lower() in parsers.SUPPORTED - {".zip"}
                     and not any(p in SKIP or p.startswith(".") for p in Path(i.filename).parts)]
            if sum(i.file_size for i in infos) > min(MAX_ZIP, shutil.disk_usage(tmp).free // 2):
                raise parsers.Unsupported("压缩包解开后太大，请分批导入")
            if not infos:
                raise parsers.Unsupported("压缩包里没有支持的文件")
            for k, i in enumerate(infos):
                fname = Path(i.filename).name
                dest = tmp / f"{k}" / re.sub(r"[^\w.\-()（） ]", "_", fname)[-120:]   # own name: no path traversal
                dest.parent.mkdir()
                with z.open(i) as src, dest.open("wb") as out:
                    shutil.copyfileobj(src, out)
                try:
                    import_file(v, j, dest, fname, private); done += j["state"] != "skipped"
                except Exception as e:
                    failed += 1
                    if len(j["warnings"]) < 30:
                        j["warnings"].append(f"{fname}：{e}"[:200])
                j["state"] = "running"
                j["progress"] = (k + 1) / len(infos)
                j["name"] = f"{name}（{k + 1}/{len(infos)}）"
                shutil.rmtree(dest.parent, ignore_errors=True)
        if failed and not done:
            raise parsers.Unsupported("压缩包里的文件都没有导入成功：" + j["warnings"][0])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def queue_upload(pid, tmpdir: Path, path: Path, name: str, private=False):
    return job(pid, name, lambda v, j: import_file(v, j, path, name, private), _tmp=[tmpdir])


def queue_path(pid, raw: str, private=False) -> list[dict]:
    p = Path(raw).expanduser().resolve()
    if not p.exists():
        raise FileNotFoundError(f"找不到 {p}")
    if p.is_relative_to(config.DATA.resolve()):
        raise ValueError("不能导入 JARVIS 自己的数据目录")
    files = [p] if p.is_file() else sorted(
        Path(d) / f for d, ds, fs in os.walk(p) if not ds.__setitem__(slice(None), [x for x in ds if x not in SKIP and not x.startswith(".")])
        for f in fs if Path(f).suffix.lower() in parsers.SUPPORTED and not f.startswith("."))
    return [job(pid, f.name, lambda v, j, f=f: import_file(v, j, f, f.name, private)) for f in files]


def add_note(pid, text, title="手记", kind="note", when=None, meta=None) -> dict:
    v = store.vault(pid)
    doc = v.add_doc(sha=store.sha(f"{kind}|{title}|{text}"), title=title, kind=kind, source="input", meta=meta)
    if doc is None:
        return {"chunks": 0, "duplicate": True}
    n = v.add_chunks(doc, [{"kind": kind, "ts": when or time.time(), "text": t, "people": []} for t in parsers.split(text)])
    v.save_index()
    return {"chunks": n, "doc": doc}


# ---- inbox: drop files into data/vaults/<id>/inbox and they import themselves
def _inbox():
    seen: dict[Path, tuple] = {}
    while True:
        time.sleep(4)
        try:
            for p in store.personas():
                box = config.VAULTS / p["id"] / "inbox"
                if not box.exists():
                    continue
                for f in box.iterdir():
                    if not f.is_file() or f.is_symlink() or f.name.startswith("."):
                        continue
                    st = f.stat(); sig = (st.st_size, st.st_mtime)
                    if seen.get(f) != sig:          # still being copied
                        seen[f] = sig
                        continue
                    seen.pop(f)
                    tmp = Path(tempfile.mkdtemp(prefix="jarvis-in-"))
                    dest = tmp / f.name
                    shutil.move(f, dest)
                    queue_upload(p["id"], tmp, dest, f.name)
        except Exception:
            traceback.print_exc()


# ---- macOS local sources. Read-only copies; needs Full Disk Access for the terminal.
APPLE = 978307200
HOME = Path.home()
CONNECTORS = {
    "imessage": ("信息 / iMessage", HOME / "Library/Messages/chat.db"),
    "calls": ("通话记录（iPhone 同步）", HOME / "Library/Application Support/CallHistoryDB/CallHistory.storedata"),
    "chrome": ("Chrome 浏览历史", HOME / "Library/Application Support/Google/Chrome/Default/History"),
}


def attributed(b: bytes | None) -> str:
    """Newer iMessages keep text only inside a typedstream blob."""
    if not b or b"NSString" not in b:
        return ""
    b = b.split(b"NSString", 1)[1][5:]
    if not b:
        return ""
    if b[0] == 0x81:
        n, b = int.from_bytes(b[1:3], "little"), b[3:]
    elif b[0] == 0x82:
        n, b = int.from_bytes(b[1:5], "little"), b[5:]
    else:
        n, b = b[0], b[1:]
    return b[:n].decode("utf-8", "replace")


def read_connector(kind: str, src: Path) -> parsers.Parsed:
    out = parsers.Parsed()
    with tempfile.TemporaryDirectory() as d:
        dst = Path(d) / "copy.db"
        try:
            for suf in ("", "-wal", "-shm"):
                if Path(str(src) + suf).exists() or not suf:
                    shutil.copyfile(str(src) + suf, str(dst) + suf)
        except PermissionError:
            raise parsers.Unsupported("没有权限：请在 系统设置 → 隐私与安全性 → 完全磁盘访问权限 里打开你的终端，再重启 JARVIS")
        except FileNotFoundError:
            raise parsers.Unsupported("这台电脑上没有找到该数据")
        db = sqlite3.connect(dst)
        try:
            if kind == "imessage":
                for t, me, who, text, blob, room in db.execute(
                        "SELECT m.date,m.is_from_me,h.id,m.text,m.attributedBody,c.display_name FROM message m "
                        "LEFT JOIN handle h ON h.ROWID=m.handle_id LEFT JOIN chat_message_join j ON j.message_id=m.ROWID "
                        "LEFT JOIN chat c ON c.ROWID=j.chat_id ORDER BY m.date"):
                    body = (text or attributed(blob)).replace("\ufffc", "").strip()
                    if body:
                        t = (t / 1e9 if t > 1e11 else t) + APPLE if t else None
                        out.messages.append((room or who or "iMessage", "我" if me else who or "未知", t, body))
            elif kind == "calls":
                for t, dur, who, name, orig, ans in db.execute(
                        "SELECT ZDATE,ZDURATION,ZADDRESS,ZNAME,ZORIGINATED,ZANSWERED FROM ZCALLRECORD ORDER BY ZDATE"):
                    who = who.decode() if isinstance(who, bytes) else who
                    peer = name or who or "未知号码"
                    typ = "拨出" if orig else "接听" if ans else "未接"
                    out.items.append({"kind": "call", "ts": t + APPLE if t else None, "people": [peer], "text": f"通话记录：{typ}，对方 {peer}，时长 {int(dur or 0)} 秒"})
            elif kind == "chrome":
                for url, title, t, n in db.execute("SELECT url,title,last_visit_time,visit_count FROM urls WHERE title<>'' ORDER BY last_visit_time DESC LIMIT 20000"):
                    out.items.append({"kind": "web", "ts": t / 1e6 - 11644473600, "text": f"浏览网页《{title}》 {url.split('?')[0][:160]}（访问 {n} 次）"})
        finally:
            db.close()
    return out


def queue_connector(pid, kind, src: Path | None = None):
    label, default = CONNECTORS[kind]

    def fn(v, j):
        j["step"] = "读取本机数据"
        p = read_connector(kind, src or default)
        if kind == "calls" or kind == "chrome":     # small records: pack neighbours together
            packed, cur = [], None
            for it in sorted(p.items, key=lambda i: i["ts"] or 0):
                if cur and len(cur["text"]) < 380 and (it["ts"] or 0) - (cur["ts"] or 0) < 86400 * 3:
                    cur["text"] += "\n" + it["text"]; cur["people"] = list(dict.fromkeys(cur.get("people", []) + it.get("people", [])))
                else:
                    cur = dict(it); packed.append(cur)
            p.items = packed
        # A re-run replaces the previous snapshot of the same source.
        doc = v.add_doc(sha=f"connector:{kind}:{time.time()}", title=label, kind="chat" if p.messages else p.items[0]["kind"] if p.items else "note", source=kind)
        n = 0
        try:
            v.add_messages(doc, p.messages)
            n = _store_chunks(v, j, doc, [*parsers.chat_chunks(p.messages), *p.items], max(1, len(p.messages) // 8 + len(p.items)))
        finally:
            if not n:
                v.delete_doc(doc)
        if not n:
            raise parsers.Unsupported("没有读到任何记录")
        for r in v.db.execute("SELECT id FROM docs WHERE source=? AND id<>?", (kind, doc)).fetchall():
            v.delete_doc(r[0])
    return job(pid, label, fn)
