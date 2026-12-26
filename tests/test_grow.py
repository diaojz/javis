"""对话长进树：只有使用者自己的原话能成为记忆，私密的不出本机，撤回要干净，重启不重复，新叶子不惊动整棵树。"""
import json, sqlite3, time
import pytest
from server import atlas, brain, config, embed, fog, future, grow, ingest, pack, store


@pytest.fixture(autouse=True)
def quiet():
    yield
    grow._due.clear(); grow._fails.clear(); grow._busy.clear()


@pytest.fixture
def model(monkeypatch):
    """挑叶子时返回 `keep`（列表或异常），聊天时依次返回 `says`。"""
    def stream(messages, **kw):
        if kw.get("fmt") is grow.FORM:
            stream.asked.append({"text": messages[1]["content"], "private": kw["private"], "v": kw["v"]})
            r = stream.keep(messages[1]["content"]) if callable(stream.keep) else stream.keep
            if isinstance(r, Exception):
                raise r
            if isinstance(r, list):                                       # 只写原话时，自己找它是第几句
                r = [(next(i for i, b in enumerate(messages[1]["content"].split("\n\n"), 1) if x in b), x) if isinstance(x, str) else x for x in r]
            yield r if isinstance(r, str) else json.dumps({"keep": [{"n": n, "text": t} for n, t in r], "danger": stream.danger}, ensure_ascii=False)
        elif kw.get("fmt") is future.ANGLES:
            yield '{"queries": []}'
        elif kw.get("fmt") is future.READING:
            yield '{"words": [], "tensions": [], "unsaid": "", "basis": []}'
        elif kw.get("fmt") is future.CARE:
            yield '{"over": false, "reply": "我在。"}'
        else:
            yield stream.says.pop(0) if stream.says else "嗯。"
    stream.keep, stream.danger, stream.says, stream.asked = [], [], [], []
    monkeypatch.setattr(brain, "stream", stream)
    return stream


def said(v):
    return [r[0] for r in v.db.execute("SELECT c.text FROM chunks c JOIN docs d ON d.id=c.doc_id WHERE d.source='dialog' ORDER BY c.id")]


def ids(v):
    return [r[0] for r in v.db.execute("SELECT c.id FROM chunks c JOIN docs d ON d.id=c.doc_id WHERE d.source='dialog' ORDER BY c.id")]


def tell(v, text, **kw):
    return list(brain.chat(v, text, **kw))


# ---------------------------------------------------------------- 谁的话能进来
def test_使用者的原话长成一片叶子(vault, model):
    model.keep = [(1, "我下个月搬去城西")]
    tell(vault, "我下个月搬去城西，你觉得怎么样？")
    assert grow.grow(vault) == 1 and said(vault) == ["我下个月搬去城西"]
    d = vault.db.execute("SELECT * FROM docs WHERE source='dialog'").fetchone()
    c = vault.db.execute("SELECT * FROM chunks WHERE doc_id=?", (d["id"],)).fetchone()
    row = vault.db.execute("SELECT id,ts FROM dialog WHERE role='user'").fetchone()
    assert json.loads(d["meta"]) == {"origin": {"table": "dialog", "mode": "jarvis", "fog": None, "ts": row["ts"], "row": row["id"]}}
    assert c["ts"] == row["ts"] and c["kind"] == "said"
    hits, _ = vault.search("搬去城西")
    assert hits[0]["id"] == c["id"]
    assert "使用者在对话中说的原话" in str(brain.prompt(vault, "jarvis", "搬去哪", hits, []))


def test_AI的话进不来(vault, model):
    model.says = ["你其实一直想当老师。"]
    model.keep = [(1, "你其实一直想当老师"), (2, "你其实一直想当老师"), (0, "x"), ("1", "y"), (1, None)]
    tell(vault, "我今天给新同事讲了一下午课")
    assert grow.grow(vault) == 0 and not said(vault)
    assert "想当老师" not in model.asked[0]["text"]              # 连看都不给它看


@pytest.mark.parametrize("piece", ["我今天终于把方案交出去了", "我昨天把方案交了", "方案交出去了，心情很好"])
def test_改过的片段进不来(vault, model, piece):
    model.keep = [(1, piece)]
    tell(vault, "昨天我终于把方案交出去了，睡了十个小时。")
    assert grow.grow(vault) == 0


def test_分身的对话不收(vault, model):
    model.keep = [(1, "我在广州开了一家花店")]
    tell(vault, "我在广州开了一家花店", mode="twin")
    assert grow.grow(vault) == 0 and not model.asked and not grow._due


@pytest.mark.parametrize("text,piece,out", [
    ("我没有辞职。", "辞职", "我没有辞职"),
    ("嗯，好的。", "好的", None),                                      # 太短
    ("我没有打算辞职去旅行。", "打算辞职去旅行", "我没有打算辞职去旅行"),
    ("小林说，她下周就要走了。", "她下周就要走了", "小林说，她下周就要走了"),
    ("我打算，如果下周雨停，就去爬山。", "就去爬山", "如果下周雨停，就去爬山"),
    ("我搬到了城西,最近睡得很好", "最近睡得很好", "最近睡得很好"),
    ("如果我是一只鸟，我就飞走", "我就飞走了", None),
    ("如果我是一只鸟，我就飞走吧", "我就飞走吧", None),
    ("我是不是该辞职", "我是不是该辞职", None),
    ("我还在想要不要辞职", "我还在想要不要辞职", "我还在想要不要辞职"),
    ("我是在哪年搬的家？", "我是在哪年搬的家", None),
    ("帮我查一下明天的天气", "帮我查一下明天的天气", None),
    ("我中了五百万，骗你的", "我中了五百万", None),
    ("帮我翻译这段：我爱上了一个水手", "我爱上了一个水手", None),
    ("我 爱 吃 香菜。", "我爱吃香菜", "我 爱 吃 香菜"),               # 藏名字可能挪动空格
    ("我" + "很累" * 200, "我" + "很累" * 200, None),
])
def test_片段落在完整的分句上(text, piece, out):
    assert grow.fit(piece, text) == out


def test_纯提问和命令不花钱问模型(vault, model):
    for t in ("我上次去海边是哪天？", "帮我总结一下这周", "嗯"):
        tell(vault, t)
    assert grow.grow(vault) == 0 and not model.asked


def test_紧接着收回的玩笑不收(vault, model):
    model.keep = [(1, "我昨天把老板骂了一顿")]
    tell(vault, "我昨天把老板骂了一顿"); tell(vault, "开玩笑的啦")
    assert grow.grow(vault) == 0


def test_已经记住的和几乎相同的不重复收(vault, model):
    tell(vault, "记住：我对花生过敏")
    n = vault.stats()["chunks"]
    ingest.add_note(vault.id, "每周三晚上我去游泳，雷打不动。")
    model.keep = lambda t: [(i, x) for i, x in enumerate(["我对花生过敏", "每周三晚上我去游泳", "每周四晚上我去游泳"], 1)]
    for t in ("我对花生过敏", "每周三晚上我去游泳", "每周四晚上我去游泳"):
        tell(vault, t)
    assert grow.grow(vault) == 1 and said(vault) == ["每周四晚上我去游泳"] and vault.stats()["chunks"] == n + 2


def test_意思相反的不算重复():
    assert not grow._same("想去北京工作", "我不想去北京工作") and grow._same("我想去北京工作", "其实我想去北京工作很久了")


# ---------------------------------------------------------------- 危险、私密
def test_危险的话和前后几句都不收(vault, model):
    model.keep = lambda t: [(i, x) for i, x in enumerate(["我今天去看了海"], 1)]
    tell(vault, "我今天去看了海"); tell(vault, "我不想活了"); tell(vault, "晚饭吃了面条")
    assert grow.grow(vault) == 0 and not model.asked
    assert not vault.db.execute("SELECT 1 FROM bonds").fetchone()


def test_模型认出的危险也不收(vault, model):
    model.keep, model.danger = [(1, "药我都攒好了"), (2, "我把猫送给邻居了")], [1]
    tell(vault, "药我都攒好了"); tell(vault, "我把猫送给邻居了")
    assert grow.grow(vault) == 0


def test_模型认出的危险只牵连同一段时间的话(vault, model):
    """前后按时间算，不按编号算：没送去看的提问会让编号挨在一起。"""
    model.keep, model.danger = ["我把猫送给邻居了", "我改成游泳了"], [1]
    now = time.time()
    with vault.tx() as db:
        for t, ago in (("药我都攒好了", 9000), ("我把猫送给邻居了", 8900), ("明天天气怎么样？", 5000), ("我改成游泳了", 4000)):
            db.execute("INSERT INTO dialog(role,mode,text,sources,ts,private) VALUES('user','jarvis',?,'[]',?,0)", (t, now - ago))
    vault.set_kv("grow", {"open": now - 10000, "local": now - 10000})
    assert grow.grow(vault) == 1 and said(vault) == ["我改成游泳了"]


def test_私密对话只用本机模型且叶子只留本机(vault, model):
    ingest.add_note(vault.id, "复查结果不太好", meta={"tier": "local"})
    model.keep = lambda t: [(1, "复查结果不太好，我还没告诉家里")] if "复查" in t else [(1, "我周末去爬山了")]
    tell(vault, "复查结果不太好，我还没告诉家里")
    vault.db.execute("UPDATE dialog SET private=1"); vault.db.commit()
    with vault.tx() as db:
        db.execute("INSERT INTO dialog(role,mode,text,sources,ts,private) VALUES('user','jarvis','我周末去爬山了','[]',?,0)", (time.time(),))
    assert grow.grow(vault) == 2
    assert {("复查" in a["text"], a["private"]) for a in model.asked} == {(True, True), (False, False)}
    m = {x["text"]: x["private"] for x in vault.get(ids(vault)).values()}
    assert m == {"复查结果不太好，我还没告诉家里": True, "我周末去爬山了": False}


def test_本机模型不在时不拖住其他话(vault, model, monkeypatch):
    model.keep = [(1, "我周末去爬山了")]
    with vault.tx() as db:
        for t, p in (("这件事我谁也没说过", 1), ("我周末去爬山了", 0)):
            db.execute("INSERT INTO dialog(role,mode,text,sources,ts,private) VALUES('user','jarvis',?,'[]',?,?)", (t, time.time(), p))
    real = brain.stream
    monkeypatch.setattr(brain, "stream", lambda m, **kw: (_ for _ in ()).throw(brain.LLMError("没有本机模型")) if kw["private"] else real(m, **kw))
    with pytest.raises(brain.LLMError):
        grow.grow(vault)
    assert said(vault) == ["我周末去爬山了"]
    monkeypatch.setattr(brain, "stream", real)
    model.keep = [(1, "这件事我谁也没说过")]
    assert grow.grow(vault) == 1 and vault.get(ids(vault)[-1:])[ids(vault)[-1]]["private"]


# ---------------------------------------------------------------- 光脉
def cite(v, model, text="带新人的事", answer="你说过想试试 [1]，也说过先减客户量 [2]。"):
    ingest.add_note(v.id, "刘主管让我带新人，我说想试试。"); ingest.add_note(v.id, "带新人之前，客户量得减一点。"); ingest.add_note(v.id, "带新人真难。")
    model.says = [answer]
    return tell(v, text)


def test_一起被引用的记忆连成光脉(vault, model):
    ev = cite(vault, model)
    hits = next(d for e, d in ev if e == "recall")["hits"]
    b = [dict(r) for r in vault.db.execute("SELECT * FROM bonds")]
    assert len(b) == 1 and {b[0]["a"], b[0]["b"]} == {hits[0]["id"], hits[1]["id"]} and b[0]["a"] < b[0]["b"]
    assert b[0]["why"] == f"{grow.today(time.time())} 你问「带新人的事」时一起被想起" and b[0]["n"] == 1 and b[0]["kind"] == "recall"
    model.says = ["还是那两件 [1][2]。"]
    tell(vault, "带新人的事")
    assert [r[0] for r in vault.db.execute("SELECT n FROM bonds")] == [2]


def test_新叶子和让它被说出来的记忆相连(vault, model):
    cite(vault, model)
    model.keep, model.says = ["我决定下周就答应刘主管"], ["好。"]
    tell(vault, "我决定下周就答应刘主管")
    grow.grow(vault)
    r = grow.roots(vault, ids(vault)[0])
    assert r["origin"]["said"] == "我决定下周就答应刘主管" and r["origin"]["mode"] == "jarvis"
    assert len(r["bonds"]) == 2 and all("谈到这段记忆以后，你说了这句话" in b["why"] for b in r["bonds"])
    assert {b["memory"]["text"][:2] for b in r["bonds"]} <= {"刘主", "带新"}


def test_碰到私密记忆的光脉也私密(vault):
    a = ingest.add_note(vault.id, "公开的一段"); b = ingest.add_note(vault.id, "私密的一段", meta={"tier": "local"})
    a, b = (vault.db.execute("SELECT id FROM chunks WHERE doc_id=?", (x["doc"],)).fetchone()[0] for x in (a, b))
    grow.bond(vault, a, b, kind="echo", why="两年前后说的是同一件事", src="t", ts=1.0)
    assert vault.db.execute("SELECT private FROM bonds").fetchone()[0] == 1
    grow.bond(vault, a, 999, kind="echo", why="没有这一端", src="t", ts=1.0); grow.bond(vault, a, a, kind="echo", why="自己", src="t", ts=1.0)
    assert vault.db.execute("SELECT count(*) FROM bonds").fetchone()[0] == 1


def test_清空对话后光脉不再引用那句问话(vault, model, client):
    cite(vault, model)
    client.delete(f"/api/p/{vault.id}/dialog")
    why = vault.db.execute("SELECT why FROM bonds").fetchone()[0]
    assert "带新人的事" not in why and why.startswith(grow.today(time.time()))


# ---------------------------------------------------------------- 撤回、重启、备份
def test_撤回后什么都不剩(vault, model, client):
    cite(vault, model)
    model.keep, model.says = ["我决定下周就答应刘主管"], ["好 [1]。"]
    tell(vault, "我决定下周就答应刘主管"); grow.grow(vault)
    cid = ids(vault)[0]
    base, n = f"/api/p/{vault.id}", len(vault.index)
    g = client.get(base + "/grown").json()
    assert [m["id"] for m in g["leaves"]] == [cid] and not client.get(base + f"/grown?after={g['last']}").json()["leaves"]
    assert client.delete(base + f"/docs/{g['leaves'][0]['doc']}").status_code == 200
    assert not said(vault) and len(vault.index) == n - 1 and cid not in vault.index
    assert not vault.db.execute("SELECT 1 FROM bonds WHERE a=? OR b=?", (cid, cid)).fetchone()
    assert not vault.db.execute("SELECT 1 FROM fts WHERE rowid=?", (cid,)).fetchone()
    assert client.get(base + f"/chunk/{cid}/roots").status_code == 404
    assert grow.grow(vault) == 0 and not said(vault)                       # 撤回了就不会自己长回来


def test_重启后接着做且不重复(vault, model):
    model.keep = brain.LLMError("连不上")
    tell(vault, "我周末去爬山了")
    with pytest.raises(brain.LLMError):
        grow.grow(vault)
    pid = vault.id
    vault.close(); store._open.clear(); grow._due.clear()
    grow._left_over()                                                     # 新进程：还有没看过的话
    assert pid in grow._due
    v = store.vault(pid)
    model.keep = [(1, "我周末去爬山了")]
    assert grow.grow(v) == 1 and grow.grow(v) == 0 and said(v) == ["我周末去爬山了"]
    v.set_kv("grow", {"open": 0, "local": 0})                             # 存下叶子以后、记下水位线以前断电
    assert grow.grow(v) == 0 and said(v) == ["我周末去爬山了"]
    grow._due.clear(); grow._left_over()
    assert not grow._due


def test_清空后编号重用也不漏不错(vault, model, client):
    model.keep = [(1, "我周末去爬山了")]
    tell(vault, "我周末去爬山了"); grow.grow(vault)
    client.delete(f"/api/p/{vault.id}/dialog")
    model.keep = [(1, "我养了一只三花猫")]
    tell(vault, "我养了一只三花猫")
    assert vault.db.execute("SELECT min(id) FROM dialog").fetchone()[0] == 1
    assert grow.grow(vault) == 1 and said(vault)[-1] == "我养了一只三花猫"
    assert grow.roots(vault, ids(vault)[0])["origin"]["said"] is None      # 不会错认成新的那一句


def test_模型读着的时候被清空就不收(vault, model):
    def keep(_):
        with vault.tx() as db:
            db.execute("DELETE FROM dialog")
        return [(1, "我周末去爬山了")]
    model.keep = keep
    tell(vault, "我周末去爬山了")
    assert grow.grow(vault) == 0


def test_旧对话不补收而且旧库能打开(vault, model):
    f = vault.dir / "memory.db"
    with vault.tx() as db:
        db.execute("INSERT INTO dialog(role,mode,text,sources,ts,private) VALUES('user','jarvis','我以前说过的话','[]',?,0)", (time.time(),))
        db.execute("DELETE FROM kv WHERE k='grow'"); db.execute("DROP TABLE bonds")
    vault.close(); store._open.clear()
    model.keep = [(1, "我以前说过的话")]
    v = store.vault(vault.id)
    assert grow.grow(v) == 0 and not model.asked
    assert sqlite3.connect(f).execute("SELECT count(*) FROM bonds").fetchone()[0] == 0


def test_关掉以后不收也不秋后算账(vault, model):
    config.save({"grow": False})
    model.keep = [(1, "我周末去爬山了")]
    tell(vault, "我周末去爬山了")
    assert not grow._due and grow.grow(vault) == 0
    config.save({"grow": True})
    assert grow.grow(vault) == 0 and not model.asked


def test_读不懂的回答最多付三次钱(vault, model):
    model.keep = "这不是 JSON"
    tell(vault, "我周末去爬山了")
    for _ in range(2):
        with pytest.raises(brain.LLMError):
            grow.grow(vault)
    assert grow.grow(vault) == 0 and grow.grow(vault) == 0 and len(model.asked) == 3


def test_连不上时有限次重试(vault, monkeypatch):
    tries = []
    monkeypatch.setattr(grow, "QUIET", 0); monkeypatch.setattr(grow, "AGAIN", (0.01, 0.01))
    monkeypatch.setattr(grow, "grow", lambda v: tries.append(1) or (_ for _ in ()).throw(brain.LLMError("x")))
    grow.wake(vault); assert grow.growing(vault.id)
    grow.start()
    end = time.time() + 3
    while len(tries) < 3 and time.time() < end:
        time.sleep(0.01)
    time.sleep(0.15)
    assert len(tries) == 3 and not grow.growing(vault.id)


def test_加密包恢复后叶子和光脉还在(vault, model, tmp_path, client):
    cite(vault, model)
    model.keep, model.says = ["我决定下周就答应刘主管"], ["好。"]
    tell(vault, "我决定下周就答应刘主管"); grow.grow(vault)
    n = vault.db.execute("SELECT count(*) FROM bonds").fetchone()[0]
    r = client.post(f"/api/p/{vault.id}/export", json={"password": "一个很长的口令123"})
    assert r.status_code == 200
    new = client.post("/api/personas/restore", files={"file": ("a.jarvis", r.content)}, data={"password": "一个很长的口令123"}).json()
    v = store.vault(new["id"])
    assert new["id"] != vault.id and said(v) == ["我决定下周就答应刘主管"] and n == 3
    assert len(grow.roots(v, ids(v)[0])["bonds"]) == 2
    assert grow.grow(v) == 0


# ---------------------------------------------------------------- 2030
def test_和2030说的话也长叶子(vault, model, client):
    base = f"/api/p/{vault.id}/fogs"
    fid = client.post(base, json={"text": "要不要接下带新人的事"}).json()["id"]
    model.says = ["那时候你想得比现在多。"]
    assert client.post(f"{base}/{fid}/say", json={"text": "我怕带不好新人，已经拖了两周"}).status_code == 200
    model.keep = lambda t: [(1, "我怕带不好新人，已经拖了两周")]
    assert grow.grow(vault) == 1 and "想得比现在多" not in model.asked[0]["text"]
    o = grow.roots(vault, ids(vault)[0])["origin"]
    assert (o["mode"], o["fog"], o["said"]) == ("future", fid, "我怕带不好新人，已经拖了两周")
    client.delete(f"{base}/{fid}")
    o = grow.roots(vault, ids(vault)[0])["origin"]
    assert said(vault) and o["said"] is None and o["fog"] is None


# ---------------------------------------------------------------- 资料列表和地图
def test_资料列表里归成一行(vault, model, client):
    ingest.add_note(vault.id, "普通笔记")
    model.keep = lambda t: [(1, "我周末去爬山了"), (2, "我养了一只三花猫")]
    tell(vault, "我周末去爬山了"); tell(vault, "我养了一只三花猫"); grow.grow(vault)
    ds = client.get(f"/api/p/{vault.id}/docs").json()
    assert [(d["title"], d.get("leaves")) for d in ds] == [("对话里长出的记忆", 2), ("手记", None)]
    one = client.get(f"/api/p/{vault.id}/docs?source=dialog").json()
    assert [d["text"] for d in one] == ["我养了一只三花猫", "我周末去爬山了"]


def _leafs(v, *texts):
    for i, t in enumerate(texts):
        assert grow._leaf(v, _row(v, t), t)


def _row(v, t):
    with v.tx() as db:
        ts = time.time()
        i = db.execute("INSERT INTO dialog(role,mode,text,sources,ts,private) VALUES('user','jarvis',?,'[]',?,0)", (t, ts)).lastrowid
    return {"id": i, "ts": ts, "table": "dialog", "mode": "jarvis", "fog": None, "private": 0}


def test_长叶子时别的叶子不动(vault, monkeypatch):
    built, real = [], atlas._build
    monkeypatch.setattr(atlas, "_build", lambda v, n: built.append(n) or real(v, n))
    for i in range(30):
        ingest.add_note(vault.id, f"{'爬山看云海' if i % 2 else '客户开会改合同'} 第{i}次")
    a = atlas.build(vault)
    _leafs(vault, "周末又去爬山看云海")
    b = atlas.build(vault)
    assert b["points"][:30] == a["points"] and b["clusters"] == a["clusters"] and b["edges"] == a["edges"] and b["kinds"] == a["kinds"]
    assert b["late"] == 1 and b["total"] == 31 and len(b["points"]) == 31 and b["base"] == a["base"]
    kin = max(a["points"], key=lambda p: "爬山" in vault.get([p[0]])[p[0]]["text"])
    assert b["points"][-1][5] == kin[5]                                    # 长在意思相近的那一片里
    del vault._atlas
    assert atlas.build(vault) == json.loads(json.dumps(b)) and built == [30]                       # 重启后还是同一张
    doc = vault.get([b["points"][-1][0]])[b["points"][-1][0]]["doc"]
    vault.delete_doc(doc)
    assert atlas.build(vault)["points"] == a["points"] and atlas.build(vault)["late"] == 0 and built == [30]    # 撤回也不动
    ingest.add_note(vault.id, "导入新的资料")
    assert atlas.build(vault)["late"] == 0 and built == [30, 31]


def test_攒够了在下次启动时重排(vault, monkeypatch):
    built, real = [], atlas._build
    monkeypatch.setattr(atlas, "_build", lambda v, n: built.append(n) or real(v, n))
    for i in range(20):
        ingest.add_note(vault.id, f"第{i}次爬山看云海")
    atlas.build(vault)
    for i in range(10):
        _leafs(vault, f"对话里说的第{i}件事")
        atlas.build(vault)
    assert built == [20] and atlas.build(vault)["late"] == 10               # 看着的时候不跳
    del vault._atlas
    assert atlas.build(vault)["late"] == 0 and built == [20, 30]
