"""Lay the memory vectors out as a 4-D star map: PCA of clusters plus the local shape of each cluster."""
import hashlib, json, os, re, threading
from pathlib import Path
import numpy as np
import jieba
import jieba.posseg as pos_tag
from collections import Counter
from .store import STOP, tokens

MAX = 12000
_lock = threading.Lock()
RECIPE = hashlib.sha1(Path(__file__).read_bytes() + repr(sorted(STOP)).encode()).hexdigest()[:12]   # a new way to draw the map retires the saved ones


def words(text: str) -> list[str]:
    """Whole words for names of topics. Search wants the parts of words too (服务器: 服务, 务器), a name must not show them,
    nor words that jieba only guesses (还有人买吗: 人买)."""
    return [t for t in (w.strip().lower() for w in jieba.cut(text, HMM=False)) if t and re.search(r"\w", t)]


def build(v) -> dict:
    return _load(v)[1]


def raw(v) -> bytes:
    """The same map as JSON, encoded once."""
    return _load(v)[2]


def _load(v):
    """(key, map, JSON), from memory, else from the file beside the memories, else computed. Chunk ids are never reused, so
    the count and the highest id tell whether anything was added or removed."""
    n = len(v.index)
    ver = v.db.execute("SELECT coalesce(max(id),0) FROM chunks").fetchone()[0]
    with _lock:
        key, f, old = [RECIPE, n, ver], v.dir / "atlas.json", None
        if (cached := getattr(v, "_atlas", None)) and cached[0] == key:
            return cached
        try:
            if not cached:
                head, body = f.read_bytes().split(b"\n", 1)
                old = (json.loads(head), json.loads(body), body)
                if old[0] == key and old[1]["late"] <= few(old[1]):      # a start is the moment to draw it anew
                    v._atlas = old
                    return old
        except (OSError, ValueError):
            pass
        old = cached or old
        out = old and old[0][0] == RECIPE and _add(v, old[1], n, bool(cached)) or _build(v, n) | {"base": [n, ver], "late": 0}
        body = json.dumps(out, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        v._atlas = (key, out, body)
        try:
            tmp = f.with_suffix(".tmp")
            tmp.write_bytes(json.dumps(key).encode() + b"\n" + body)
            os.replace(tmp, f)
        except OSError as e:                        # a full disk costs the next start a second, not this one its map
            print("记忆地图没存下来：", e)
        return v._atlas


def few(m) -> int:
    """So many newcomers a map can carry before it should be drawn again."""
    return max(8, m["base"][0] // 20)


def _add(v, old, n, awake) -> dict | None:
    """The old map with the leaves that conversations grew since it was drawn. A new map puts everything somewhere else, and nobody
    wants the whole tree to jump because they said a sentence. So a new leaf gets a place beside the memory most like it, at the
    end of the list (the last `late` points), and all others keep theirs. None when the map has to be drawn again: something else was added or
    removed, or too many leaves have come. While somebody is looking (`awake`) more of them are let in than after a start."""
    n0, top = old["base"]
    if not old["points"] or v.db.execute("SELECT count(*) FROM chunks WHERE id<=?", (top,)).fetchone()[0] != n0:
        return None
    new = v.db.execute("SELECT c.id,c.vec,c.ts,c.kind,d.source FROM chunks c JOIN docs d ON d.id=c.doc_id WHERE c.id>? ORDER BY c.id", (top,)).fetchall()
    if len(new) > few(old) + (n0 // 2 if awake else 0) or any(r["source"] != "dialog" for r in new):
        return None
    base = old["points"][:len(old["points"]) - old["late"]]
    at, had, points = {p[0]: p for p in base}, {p[0]: p for p in old["points"]}, list(base)
    for r in new:
        if not (p := had.get(r["id"])):
            near = (int(i) for i in v.index.search(np.frombuffer(r["vec"], np.float16).astype(np.float32), min(200, n)).keys)
            kin = next((at[i] for i in near if i in at), base[0])
            kind = old["kinds"].index(r["kind"]) if r["kind"] in old["kinds"] else len(old["kinds"])      # past the end: a kind this map has no root for yet
            p = [r["id"], *kin[1:6], r["ts"], kind]
        points.append(p)
    return old | {"total": n, "points": points, "late": len(new)}


def _build(v, n):
    step = max(1, -(-n // MAX))
    rows = v.db.execute("SELECT id,vec,ts,kind,people,substr(text,1,400) t FROM chunks WHERE id%?=0 ORDER BY id", (step,)).fetchall()
    if len(rows) < 3:
        rows = v.db.execute("SELECT id,vec,ts,kind,people,substr(text,1,400) t FROM chunks LIMIT ?", (MAX,)).fetchall()
    if len(rows) < 3:
        return {"points": [], "clusters": [], "edges": [], "total": n}
    from sklearn.cluster import MiniBatchKMeans
    X = np.stack([np.frombuffer(r["vec"], np.float16) for r in rows]).astype(np.float32)
    X = X - X.mean(0)
    basis = np.linalg.svd(X if len(X) < 4000 else X[np.random.default_rng(0).choice(len(X), 4000, False)], full_matrices=False)[2][:min(32, len(X))]
    P = X @ basis.T
    k = int(np.clip(round((len(rows) / 9) ** 0.5), 2, 14))
    km = MiniBatchKMeans(k, random_state=7, n_init=5, batch_size=1024).fit(P)
    lab, C = km.labels_, km.cluster_centers_
    used, lab = np.unique(lab, return_inverse=True)  # identical memories leave some clusters empty
    C, k = C[used], len(used)
    c4 = _pca4(C)
    c4 = c4 / (np.linalg.norm(c4, axis=1, keepdims=True) + 1e-6) * (0.55 + 0.45 * _unit(np.linalg.norm(c4, axis=1)))[:, None]
    for _ in range(60):                             # push cluster centres apart so labels stay readable
        d = c4[:, None] - c4[None]
        r = np.linalg.norm(d, axis=2) + np.eye(k)
        c4 = c4 + 0.03 * (d / r[..., None] * np.clip(0.75 - r, 0, None)[..., None]).sum(1)
    pos = np.zeros((len(rows), 4), np.float32)
    for c in range(k):
        m = lab == c
        loc = _pca4(P[m] - C[c])
        pos[m] = c4[c] + loc / (np.percentile(np.abs(loc), 95) + 1e-6) * (0.13 + 0.17 * (m.sum() / len(rows)) ** 0.5)
    pos = np.clip(pos / (np.percentile(np.linalg.norm(pos[:, :3], axis=1), 97) + 1e-6), -1.8, 1.8)

    df, tf = Counter(), [Counter() for _ in range(k)]
    names = {t for r in rows for p in (r["people"] or "").split("\t") for t in [*tokens(p), *words(p)]}
    for r, c in zip(rows, lab):
        ws = {t for t in words(re.sub(r"https?://\S+", "", r["t"])) if len(t) > 1 and t not in STOP and t not in names and not t[0].isdigit() and not any(ch.isdigit() for ch in t)}
        df.update(ws); tf[c].update(ws)
    size = Counter(lab.tolist())
    clusters = []
    for c in range(k):
        score = {t: f / size[c] * np.log(1 + len(rows) / df[t]) for t, f in tf[c].items() if f > 1 or size[c] < 6}
        top = []
        for t in sorted(score, key=score.get, reverse=True)[:60]:
            flag = next(iter(pos_tag.cut(t))).flag
            if (flag[0] == "n" or flag in ("vn", "eng", "j", "l", "i")) and not any(t in x or x in t for x in top):
                if flag == "nr":                    # a name the dictionary knows only the start of: 坂本龙(一)
                    after = Counter(ch for r, l in zip(rows, lab) if l == c for ch in re.findall(re.escape(t) + r"([\u4e00-\u9fff])", r["t"], re.I))
                    ch, f = after.most_common(1)[0] if after else ("", 0)
                    if f > 2 and f == after.total() and (ch not in STOP or ch in "一几") and tf[c][t] <= f:
                        t += ch
                top.append(t)
            if len(top) == 3:
                break
        clusters.append({"label": " · ".join(top) or f"星群 {c + 1}", "count": size[c], "center": pos[lab == c].mean(0).round(4).tolist()})

    edges = []
    sub = np.arange(len(rows)) if len(rows) <= 2500 else np.random.default_rng(1).choice(len(rows), 2500, False)
    Q = P[sub] / (np.linalg.norm(P[sub], axis=1, keepdims=True) + 1e-6)
    sim = Q @ Q.T
    np.fill_diagonal(sim, -1)
    for i, js in enumerate(np.argsort(-sim, axis=1)[:, :2]):
        for j in js:
            if sim[i, j] > 0.55:
                edges.append(tuple(sorted((int(sub[i]), int(sub[j])))))
    kinds = sorted({r["kind"] for r in rows})
    return {"total": n, "kinds": kinds, "clusters": clusters, "edges": sorted(set(edges)),
            "points": [[r["id"], *p.round(4).tolist(), int(c), r["ts"], kinds.index(r["kind"])] for r, p, c in zip(rows, pos, lab)]}


def _unit(x):
    return (x - x.min()) / (np.ptp(x) + 1e-6)


def _pca4(X):
    X = X - X.mean(0)
    _, _, Vt = np.linalg.svd(X, full_matrices=False)
    Y = X @ Vt[:4].T
    Y = np.pad(Y, ((0, 0), (0, 4 - Y.shape[1])))
    return Y / (np.abs(Y).max(0) + 1e-6)
