"""迷雾：话、推断、领悟分开存；AI 的话不进记忆；本机内容不出本机；备份能带走。"""
import json, time
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from server import brain, config, fog, future, ingest, pack, store
from test_future import READ, model  # noqa: F401


@pytest.fixture
def web(vault):
    a = FastAPI()
    a.include_router(fog.router)
    return TestClient(a), f"/api/p/{vault.id}/fogs", vault


def say(c, base, fid, text):
    r = c.post(f"{base}/{fid}/say", json={"text": text})
    return [(b.split("\n")[0][7:], json.loads(b.split("\n")[1][6:])) for b in r.text.strip().split("\n\n")]


def test_走一趟(web, model):
    c, base, v = web
    ingest.add_note(v.id, "刘主管让我带新人，我说想试试。")
    ingest.add_note(v.id, "带新人之前，客户量得减一点。")
    before = v.db.execute("SELECT count(*) FROM chunks").fetchone()[0], v.db.execute("SELECT count(*) FROM dialog").fetchone()[0]
    model.reading.update(unsaid="你先答应了", basis=[1, 2])
    model.says.append("你说过想试试 [1]。")
    fid = c.post(base, json={"text": "要不要带新人"}).json()["id"]
    ev = say(c, base, fid, "要不要带新人")
    assert [e for e, _ in ev] == ["recall", "words", "done"]
    f = ev[-1][1]
    assert [t["role"] for t in f["turns"]] == ["user", "assistant"]
    g = f["guesses"][0]
    assert g["agreed"] is None and len(g["sources"]) == 2      # 推断先不算数，等本人说
    assert c.post(f"{base}/{fid}/guesses/{g['id']}", json={"agreed": True}).json()["guesses"][0]["agreed"] == 1
    lit = c.post(f"{base}/{fid}/lights", json={"text": "我先答应了，才想起来要减。", "deed": "明天去说"}).json()["lights"][0]
    assert {s["id"] for s in lit["sources"]} == {s["id"] for s in g["sources"]}       # 每处光都回得到原始记忆
    assert c.get(base).json()[0]["lights"][0]["deed"] == "明天去说"
    after = v.db.execute("SELECT count(*) FROM chunks").fetchone()[0], v.db.execute("SELECT count(*) FROM dialog").fetchone()[0]
    assert before == after                                     # AI 的话没有变成关于本人的事实
    assert c.delete(f"{base}/{fid}/lights/{lit['id']}").json()["lights"] == []


def test_否认过的判断下次不再提(web, model):
    c, base, v = web
    ingest.add_note(v.id, "带新人这件事我想试试。")
    model.reading.update(unsaid="你在讨好主管", basis=[1])
    fid = c.post(base, json={"text": "带新人"}).json()["id"]
    g = say(c, base, fid, "带新人")[-1][1]["guesses"][0]
    c.post(f"{base}/{fid}/guesses/{g['id']}", json={"agreed": False})
    n = len(model.calls)
    say(c, base, fid, "不是这样")
    assert any("你在讨好主管" in x["text"] for x in model.calls[n:] if x["fmt"] is future.READING)


def test_碰过本机内容的雾一直留在本机(web, model, monkeypatch):
    c, base, v = web
    monkeypatch.setattr(config, "is_cloud", lambda *_: True)
    ingest.add_note(v.id, "体检报告里的结节", meta={"tier": "local"})
    ingest.add_note(v.id, "周末去爬山看日出")
    fid = c.post(base, json={"text": "体检报告里的结节"}).json()["id"]
    assert say(c, base, fid, "体检报告里的结节")[-1][1]["private"] == 1
    say(c, base, fid, "周末去爬山看日出")
    assert model.calls and all(x["private"] for x in model.calls)


def test_中断后重说不重复_隔天的话带日期(web, model, monkeypatch):
    c, base, v = web
    fid = c.post(base, json={"text": "怕"}).json()["id"]
    real = brain.stream

    def broken(*_, **__):
        raise brain.LLMError("断了")
        yield
    monkeypatch.setattr(brain, "stream", broken)
    assert say(c, base, fid, "怕")[-1][0] == "error"
    monkeypatch.setattr(brain, "stream", real)
    assert len(say(c, base, fid, "怕")[-1][1]["turns"]) == 2
    v.db.execute("UPDATE fog_turns SET ts=?", (time.mktime((2021, 5, 4, 9, 0, 0, 0, 0, 0)),)); v.db.commit()
    say(c, base, fid, "现在不怕了")
    assert "（2021-05-04 说的）怕" in model.calls[-1]["text"] and "从前走进来时说的" in model.calls[-1]["text"]


def test_危险时不留推断(web, model):
    c, base, _ = web
    fid = c.post(base, json={"text": "我不想活了"}).json()["id"]
    f = say(c, base, fid, "我不想活了")[-1][1]
    assert "12356" in f["turns"][-1]["text"] and not f["guesses"] and not model.calls
    f = say(c, base, fid, "在家，一个人")[-1][1]
    assert f["turns"][-1]["meta"]["danger"] and "12356" in f["turns"][-1]["text"] and not f["guesses"]


def test_备份在空目录完整恢复(web, model, monkeypatch, tmp_path):
    c, base, v = web
    ingest.add_note(v.id, "带新人")
    fid = c.post(base, json={"text": "带新人"}).json()["id"]
    say(c, base, fid, "带新人")
    c.post(f"{base}/{fid}/lights", json={"text": "想清楚了"})
    was = c.get(f"{base}/all").json()
    pack.export(v, "password-1", tmp_path / "x.jarvis")
    monkeypatch.setattr(config, "DATA", tmp_path / "new"); monkeypatch.setattr(config, "VAULTS", tmp_path / "new/vaults")
    p = pack.restore(tmp_path / "x.jarvis", "password-1")
    assert c.get(f"/api/p/{p['id']}/fogs/all").json() == was and was[0]["lights"]


def test_没有的雾和人物(web):
    c, base, _ = web
    assert c.get(base + "/99").status_code == 404 and c.get("/api/p/zzzzzzzz/fogs").status_code == 404
    assert c.post(base, json={"text": "  "}).status_code == 400
