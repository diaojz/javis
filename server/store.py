"""One vault per person: SQLite holds the truth, a usearch HNSW file is a rebuildable index."""
import hashlib, json, re, shutil, sqlite3, threading, time, uuid
from contextlib import contextmanager
from datetime import datetime, timedelta
import jieba
import numpy as np
from usearch.index import Index
from . import config, embed

jieba.setLogLevel(60)
SCHEMA = """
CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY, sha TEXT UNIQUE, title TEXT, kind TEXT, source TEXT,
  file TEXT, added REAL, chunks INT DEFAULT 0, chars INT DEFAULT 0, meta TEXT DEFAULT '{}');
CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id INT REFERENCES docs(id) ON DELETE CASCADE,
  kind TEXT, ts REAL, people TEXT, text TEXT, chars INT, offset REAL, thumb TEXT, vec BLOB);
CREATE INDEX IF NOT EXISTS c_doc ON chunks(doc_id); CREATE INDEX IF NOT EXISTS c_ts ON chunks(ts);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, doc_id INT REFERENCES docs(id) ON DELETE CASCADE,
  conv TEXT, sender TEXT, ts REAL, text TEXT);
CREATE INDEX IF NOT EXISTS m_doc ON messages(doc_id); CREATE INDEX IF NOT EXISTS m_sender ON messages(sender);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(body, content='', contentless_delete=1);
CREATE TABLE IF NOT EXISTS dialog(id INTEGER PRIMARY KEY, role TEXT, mode TEXT, text TEXT, sources TEXT, ts REAL);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS bonds(id INTEGER PRIMARY KEY, a INT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE, b INT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, why TEXT NOT NULL, src TEXT NOT NULL, ts REAL NOT NULL, private INT NOT NULL DEFAULT 0, n INT NOT NULL DEFAULT 1, UNIQUE(a,b,kind,private));
CREATE INDEX IF NOT EXISTS b_b ON bonds(b);
"""
CJK = re.compile(r"[\u4e00-\u9fff]")
STOP = set("的 了 是 我 你 他 她 它 们 在 和 与 有 就 都 也 不 吗 呢 吧 啊 什么 怎么 怎样 哪 哪些 哪个 谁 一个 这 那 这个 那个 "
           "我们 你们 他们 自己 过 着 被 把 给 对 跟 为 很 会 能 要 说 去 到 上 下 里 还 最 时候 有没有 是不是 多少 几 "
           "the a an is are was were of to in on and or i you he she it my me what who when where how do does did".split())

MEANING = 0.6         # weight of the meaning (vectors) against the words (full text)
OWN = 5               # places kept for what a short question finds without the one before it
EXACT = 200_000       # up to this many chunks every vector is compared
RECENT = re.compile("最近|近来|近期|这几天|这两天|这阵子|这段时间|目前|现在|如今|眼下|最新|上次|上一次|上回|最后一次|刚才|刚刚|前几天|前两天")


def tokens(text: str) -> list[str]:
    return [t for t in (w.strip().lower() for w in jieba.cut_for_search(text)) if t and re.search(r"\w", t)]


class Vault:
    def __init__(self, pid: str):
        if not re.fullmatch(r"[a-z0-9]{6,32}", pid):
            raise KeyError(pid)
        self.id, self.dir = pid, config.VAULTS / pid
        if not (self.dir / "persona.json").exists():
            raise KeyError(pid)
        for d in ("files", "thumbs", "inbox"):
            (self.dir / d).mkdir(exist_ok=True)
        self._tl, self.lock = threading.local(), threading.RLock()
        self._conns = []
        self.db.executescript(SCHEMA)
        if "private" not in {r[1] for r in self.db.execute("PRAGMA table_info(dialog)")}:      # vaults made before the tiers
            self.db.execute("ALTER TABLE dialog ADD COLUMN private INT DEFAULT 0")
        if self.kv("grow") is None:                                   # what was said before conversations could grow leaves stays what it was
            self.set_kv("grow", {"open": time.time(), "local": time.time()})
        self.index = Index(ndim=embed.DIM, metric="cos", dtype="f16")
        f = self.dir / "vectors.usearch"
        if f.exists():
            try:
                self.index.load(str(f))
            except Exception:
                self.index.reset()
        n = self.db.execute("SELECT count(*) FROM chunks").fetchone()[0]
        if len(self.index) != n:
            self.rebuild()

    # ---- basics
    @property
    def db(self) -> sqlite3.Connection:
        c = getattr(self._tl, "c", None)
        if c is None:
            c = sqlite3.connect(self.dir / "memory.db", timeout=60, check_same_thread=False)
            c.row_factory = sqlite3.Row
            c.executescript("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;")
            self._tl.c = c
            self._conns.append(c)
        return c

    @contextmanager
    def tx(self):
        with self.lock:
            try:
                yield self.db
                self.db.commit()
            except BaseException:
                self.db.rollback()
                raise

    @property
    def persona(self) -> dict:
        return json.loads((self.dir / "persona.json").read_text())

    def patch_persona(self, **kw) -> dict:
        with self.lock:
            p = self.persona | {k: v for k, v in kw.items() if v is not None}
            tmp = self.dir / "persona.tmp"
            tmp.write_text(json.dumps(p, ensure_ascii=False, indent=2))
            tmp.replace(self.dir / "persona.json")
            return p

    def names(self) -> list[str]:
        p = self.persona
        return list(dict.fromkeys([p["name"], *p.get("aliases", []), "我"]))

    def kv(self, k, default=None):
        r = self.db.execute("SELECT v FROM kv WHERE k=?", (k,)).fetchone()
        return json.loads(r[0]) if r else default

    def set_kv(self, k, v):
        with self.tx() as db:
            db.execute("INSERT OR REPLACE INTO kv VALUES(?,?)", (k, json.dumps(v, ensure_ascii=False)))

    def rebuild(self):
        with self.lock:
            self.index.reset()
            cur = self.db.execute("SELECT id, vec FROM chunks")
            while rows := cur.fetchmany(20000):
                self.index.add(np.array([r[0] for r in rows], dtype=np.uint64),
                               np.stack([np.frombuffer(r[1], np.float16) for r in rows]).astype(np.float32))
            self.save_index()

    def save_index(self):
        with self.lock:
            tmp = self.dir / "vectors.tmp"
            self.index.save(str(tmp))
            tmp.replace(self.dir / "vectors.usearch")

    # ---- write
    def add_doc(self, *, sha, title, kind, source, file=None, meta=None):
        """Returns doc id, or None when identical content is already stored."""
        with self.tx() as db:
            if db.execute("SELECT 1 FROM docs WHERE sha=?", (sha,)).fetchone():
                return None
            return db.execute("INSERT INTO docs(sha,title,kind,source,file,added,meta) VALUES(?,?,?,?,?,?,?)",
                              (sha, title, kind, source, file, time.time(),
                               json.dumps(meta or {}, ensure_ascii=False))).lastrowid

    def add_chunks(self, doc_id: int, chunks: list[dict]):
        chunks = [c for c in chunks if c["text"].strip()]
        if not chunks:
            return 0
        vecs = embed.passages([c["text"] for c in chunks])
        bodies = [" ".join(tokens(c["text"])) for c in chunks]
        ids = []
        with self.tx() as db:
            for c, v, b in zip(chunks, vecs, bodies):
                i = db.execute(
                    "INSERT INTO chunks(doc_id,kind,ts,people,text,chars,offset,thumb,vec) VALUES(?,?,?,?,?,?,?,?,?)",
                    (doc_id, c["kind"], c.get("ts"), "\t".join(c.get("people") or []), c["text"], len(c["text"]),
                     c.get("offset"), c.get("thumb"), v.astype(np.float16).tobytes())).lastrowid
                db.execute("INSERT INTO fts(rowid,body) VALUES(?,?)", (i, b))
                ids.append(i)
            db.execute("UPDATE docs SET chunks=chunks+?, chars=chars+? WHERE id=?",
                       (len(chunks), sum(len(c["text"]) for c in chunks), doc_id))
            self.index.add(np.array(ids, dtype=np.uint64), vecs)
        return len(ids)

    def add_messages(self, doc_id: int, rows: list[tuple]):
        with self.tx() as db:
            db.executemany("INSERT INTO messages(doc_id,conv,sender,ts,text) VALUES(?,?,?,?,?)",
                           [(doc_id, *r) for r in rows])

    def asset(self, sub: str, name: str):
        """Path of a stored file. The name comes from the database, and a restored pack can carry any name: stay inside."""
        base = (self.dir / sub).resolve()
        p = (base / name).resolve()
        return p if p.parent == base else None

    def delete_doc(self, doc_id: int):
        with self.tx() as db:
            row = db.execute("SELECT file FROM docs WHERE id=?", (doc_id,)).fetchone()
            if not row:
                return False
            rows = db.execute("SELECT id, thumb FROM chunks WHERE doc_id=?", (doc_id,)).fetchall()
            db.executemany("DELETE FROM fts WHERE rowid=?", [(r[0],) for r in rows])
            db.execute("DELETE FROM docs WHERE id=?", (doc_id,))
            for r in rows:
                self.index.remove(r[0])
            shared = row[0] and db.execute("SELECT 1 FROM docs WHERE file=?", (row[0],)).fetchone()
        self.save_index()
        (self.dir / "atlas.json").unlink(missing_ok=True)      # its topic names may quote what was just deleted
        gone = [("thumbs", t) for t in {r[1] for r in rows if r[1]}] + ([("files", row[0])] if row[0] and not shared else [])
        for sub, name in gone:
            if p := self.asset(sub, name):
                p.unlink(missing_ok=True)
        return True

    # ---- read
    def private_docs(self) -> set[int]:
        """Documents that only a model on this machine may read."""
        return {r[0] for r in self.db.execute("SELECT id FROM docs WHERE json_extract(meta,'$.tier')='local'")}

    def get(self, ids: list[int]) -> dict[int, dict]:
        if not ids:
            return {}
        q = ",".join("?" * len(ids))
        return {r["id"]: public(r) for r in self.db.execute(
            f"SELECT c.id,c.kind,c.ts,c.people,c.text,c.offset,c.thumb,c.doc_id,d.title,d.source,d.file,d.meta "
            f"FROM chunks c JOIN docs d ON d.id=c.doc_id WHERE c.id IN ({q})", ids)}

    def people(self, limit=200) -> list[dict]:
        me = set(self.names())
        return [{"name": r[0], "count": r[1], "first": r[2], "last": r[3], "self": r[0] in me} for r in self.db.execute(
            "SELECT sender,count(*) n,min(ts),max(ts) FROM messages WHERE sender<>'' GROUP BY sender ORDER BY n DESC LIMIT ?",
            (limit,))]

    def search(self, text: str, k=12, kind=None, start=None, end=None, person=None, rerank=False, after="") -> tuple[list[dict], dict]:
        """`after`: the question before this one. "那后来呢？" needs it, a new subject is misled by it: so the first places go to
        what this question finds alone, the next ones to what both find together.
        `rerank`: judge 28 candidates with the cross-encoder and order by its `rank`; close to a second, and short notes sink."""
        t0 = time.perf_counter()
        info = {"total": len(self.index), "ms": 0.0}
        if not info["total"] or not text.strip():
            return [], info
        n = max(k, 28) if rerank else k
        out = self._find(text, n, kind, start, end, person)
        if after:
            both = self._find(f"{after} {text}", n, kind, start, end, person)
            out = list({h["id"]: h for h in [*out[:OWN], *both[:OWN], *out, *both]}.values())[:n]
        if rerank and out:
            out = [h | {"rank": round(x, 3)} for h, x in zip(out, embed.rerank(text, [h["text"] for h in out]))]
            out = sorted(out, key=lambda h: -h["rank"])[:k]
        return out, info | {"ms": round((time.perf_counter() - t0) * 1000, 1)}

    def _sims(self, ids, qv, want) -> list[tuple[int, float]]:
        """The closest of these chunks, compared one by one."""
        ids, rows = sorted(ids), []
        for i in range(0, len(ids), 900):
            part = ids[i:i + 900]
            rows += self.db.execute(f"SELECT id,vec FROM chunks WHERE id IN ({','.join('?' * len(part))})", part).fetchall()
        if not rows:
            return []
        sims = np.stack([np.frombuffer(r[1], np.float16) for r in rows]).astype(np.float32) @ qv
        return [(rows[i][0], float(sims[i])) for i in np.argsort(-sims)[:want]]

    def _find(self, text, k, kind, start, end, person) -> list[dict]:
        soft = None
        if start is None and end is None:
            start, end = time_hint(text)
            soft = time_near(text)
        where, args = [], []
        if kind:
            where.append("kind=?"); args.append(kind)
        if start is not None:
            where.append("ts>=?"); args.append(start)
        if end is not None:
            where.append("ts<?"); args.append(end)
        if person:
            where.append("people LIKE ?"); args.append(f"%{person}%")
        ids_of = lambda more="", extra=(): [r[0] for r in self.db.execute(
            "SELECT id FROM chunks WHERE " + " AND ".join([*where, "1"]) + more, (*args, *extra))]
        allowed = set(ids_of()) if where else None
        if where and not allowed:
            return []
        qv, want = embed.query(text), max(60, k * 5)
        if allowed is not None and len(allowed) <= 20000:
            dense = self._sims(allowed, qv, want)
        else:                                 # the graph search now and then misses the very best one, so compare with all while that is cheap
            m = self.index.search(qv, want if allowed is None else want * 10, exact=len(self.index) <= EXACT)
            dense = [(int(a), 1 - float(b)) for a, b in zip(m.keys, m.distances) if allowed is None or int(a) in allowed][:want]
        terms = [t for t in dict.fromkeys(tokens(text)) if t not in STOP][:24]
        sparse = []
        if terms:
            match = " OR ".join('"' + t.replace('"', '""') + '"' for t in terms)
            sparse = [(r[0], -r[1]) for r in self.db.execute(
                "SELECT rowid, rank FROM fts WHERE fts MATCH ? ORDER BY rank LIMIT ?", (match, want if allowed is None else want * 10))
                if allowed is None or r[0] in allowed][:want]
        # Both lists on a scale of 0 to 1. Adding up places instead would lose a memory that only one of them puts first.
        score = {}
        if dense:
            hi, lo = dense[0][1], dense[-1][1]
            score = {i: MEANING * (x - lo) / max(hi - lo, 1e-6) for i, x in dense}
        for i, x in sparse:
            score[i] = score.get(i, 0) + (1 - MEANING) * x / max(sparse[0][1], 1e-9)
        sim, new = dict(dense), []
        if soft and 0 < len(inside := ids_of(" AND ts>=? AND ts<?", soft)) <= 20000:
            for i, x in self._sims(inside, qv, 20):
                sim.setdefault(i, x); score.setdefault(i, 0.0)
            for i in score.keys() & set(inside):
                score[i] += 0.35
        elif RECENT.search(text):             # "最近在忙什么": the latest ones join, and newer beats older
            new = ids_of(" AND ts<=? ORDER BY ts DESC LIMIT 12", (time.time(),))
            pool = {*sorted(score, key=score.get, reverse=True)[:28], *new}
            when = {i: r["ts"] or 0 for i, r in self.get(list(pool)).items()}
            for n, i in enumerate(sorted(when, key=when.get, reverse=True)):
                score[i] = score.get(i, 0) + 0.5 * (1 - n / len(when))
        rows, low = self.get(list(score)), text.lower()
        for i, r in rows.items():             # someone named in the question: a nudge, or their chats bury everything else
            if any(len(p) > 1 and p.lower() in low for p in r["people"]):
                score[i] += 0.04
        out, seen = [], set()
        order = sorted(rows, key=score.get, reverse=True)
        for i in dict.fromkeys([*order[:OWN], *new[:4], *(i for i, _ in sparse[:3]), *order]):       # places of their own: the very latest, and the rare word
            key = re.sub(r"\W", "", rows[i]["text"])[:80]
            if key in seen:
                continue
            seen.add(key)
            out.append(rows[i] | {"score": round(score[i], 5), "sim": round(sim.get(i, 0.0), 4)})
            if len(out) >= k:
                break
        return out

    def stats(self) -> dict:
        db = self.db
        one = lambda q: db.execute(q).fetchone()
        n, chars, lo, hi = one("SELECT count(*),coalesce(sum(chars),0),min(ts),max(ts) FROM chunks")
        return {
            "chunks": n, "chars": chars, "first": lo, "last": hi,
            "docs": one("SELECT count(*) FROM docs")[0], "messages": one("SELECT count(*) FROM messages")[0],
            "people": one("SELECT count(DISTINCT sender) FROM messages")[0],
            "kinds": {r[0]: r[1] for r in db.execute("SELECT kind,count(*) FROM chunks GROUP BY kind ORDER BY 2 DESC")},
            "months": [[r[0], r[1]] for r in db.execute(
                "SELECT strftime('%Y-%m',ts,'unixepoch','localtime') m,count(*) FROM chunks WHERE ts IS NOT NULL GROUP BY m ORDER BY m")],
            "bytes": sum(f.stat().st_size for f in self.dir.rglob("*") if f.is_file()),
        }

    def close(self):
        for c in self._conns:
            c.close()
        self._conns.clear()
        self._tl = threading.local()


def public(r) -> dict:
    return {"id": r["id"], "doc": r["doc_id"], "kind": r["kind"], "ts": r["ts"], "text": r["text"], "offset": r["offset"],
            "people": [p for p in (r["people"] or "").split("\t") if p], "title": r["title"], "source": r["source"],
            "private": json.loads(r["meta"] or "{}").get("tier") == "local",
            "thumb": bool(r["thumb"]), "media": bool(r["file"]) and r["kind"] in ("voice", "video", "image")}


def time_hint(q: str):
    """Turn '2023年5月' / '去年' / '上个月' into an epoch range."""
    now = datetime.now()
    def span(y, m=None):
        a = datetime(y, m or 1, 1)
        b = datetime(y + 1, 1, 1) if not m or m == 12 else datetime(y, m + 1, 1)
        return a.timestamp(), b.timestamp()
    rel = {"大前年": -3, "前年": -2, "去年": -1, "今年": 0}
    y = next((now.year + d for w, d in rel.items() if w in q), None)
    if m := re.search(r"(?<!\d)((?:19|20)\d{2})\s*(?:年|[-/.](?=\d))", q):
        y = int(m[1])
    mo = re.search(r"(?<!\d)(1[0-2]|0?[1-9])\s*月(?!亮)", q) or re.search(r"(?:19|20)\d{2}[-/.](1[0-2]|0?[1-9])(?!\d)", q)
    if y:
        return span(y, int(mo[1]) if mo else None)
    if "上个月" in q or "上月" in q:
        return span(now.year - (now.month == 1), 12 if now.month == 1 else now.month - 1)
    if "这个月" in q or "本月" in q:
        return span(now.year, now.month)
    return None, None


_TENS = re.compile(r"[一二三四五六七八九十]{1,3}(?=\s*[月日号])")


def _digits(m) -> str:
    a, ten, b = m[0].partition("十")
    n = lambda c, other: "一二三四五六七八九".find(c) + 1 if c else other
    return str(n(a, 1) * 10 + n(b, 0) if ten else n(a, 0)) if len(a) < 2 and len(b) < 2 else m[0]


def time_near(q: str, now=None):
    """Dates said without a year ('12月3日', '昨天', '上周', '10月'): an epoch range to prefer, not to insist on."""
    now, q = now or datetime.now(), _TENS.sub(_digits, q)
    today = datetime(now.year, now.month, now.day)
    days = lambda a, n=1: (a.timestamp(), (a + timedelta(days=n)).timestamp())
    if m := re.search(r"(?<!\d)(1[0-2]|0?[1-9])\s*月\s*(3[01]|[12]\d|0?[1-9])\s*[日号]", q):
        y = re.search(r"(?<!\d)((?:19|20)\d{2})\s*年", q)
        year = int(y[1]) if y else now.year - ("去年" in q)
        try:
            a = datetime(year, int(m[1]), int(m[2]))
            return days(a if y or a <= now else a.replace(year=year - 1))
        except ValueError:
            return None
    for w, n in (("大前天", 3), ("前天", 2), ("昨天", 1), ("昨晚", 1), ("今天", 0), ("今早", 0), ("今晚", 0)):
        if w in q:
            return days(today - timedelta(days=n))
    monday = today - timedelta(days=today.weekday())
    if m := re.search(r"(上|这|本)个?(?:周|星期|礼拜)", q):
        return days(monday - timedelta(days=7 * (m[1] == "上")), 7)
    if (m := re.search(r"(?<!\d)(1[0-2]|0?[1-9])\s*月(?!亮)", q)) and time_hint(q)[0] is None:
        mo = int(m[1])
        y = now.year - (mo > now.month)
        return datetime(y, mo, 1).timestamp(), datetime(y + mo // 12, mo % 12 + 1, 1).timestamp()
    return None


# ---- registry
_open: dict[str, Vault] = {}
_rl = threading.RLock()


def vault(pid: str) -> Vault:
    with _rl:
        if pid not in _open:
            _open[pid] = Vault(pid)
        return _open[pid]


def create(name: str, **extra) -> dict:
    pid = uuid.uuid4().hex[:12]
    d = config.VAULTS / pid
    d.mkdir(parents=True, mode=0o700)
    p = {"id": pid, "name": name.strip()[:60] or "未命名", "aliases": [], "bio": "", "hue": 190,
         "created": time.time()} | extra
    (d / "persona.json").write_text(json.dumps(p, ensure_ascii=False, indent=2))
    return p


def personas() -> list[dict]:
    if not config.VAULTS.exists():
        return []
    ps = [json.loads(f.read_text()) for f in config.VAULTS.glob("*/persona.json")]
    return sorted(ps, key=lambda p: p["created"])


def destroy(pid: str):
    with _rl:
        v = vault(pid)
        v.close()
        _open.pop(pid, None)
        shutil.rmtree(v.dir)


def sha(data: bytes | str) -> str:
    return hashlib.sha256(data.encode() if isinstance(data, str) else data).hexdigest()
