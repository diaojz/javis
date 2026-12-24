"""曾经出过错的边界情况，每条对应一个修好的缺陷。"""
import json, sqlite3
import httpx
import pytest
from server import atlas, brain, config, ingest, media, pack, parsers, store


@pytest.mark.parametrize("model,thinks", [
    ("gpt-4o-mini", False), ("gpt-4.1", False), ("deepseek-chat", False), ("gpt-5-mini", True), ("gpt-6.2-sol", True), ("o3", True)])
def test_reasoning_only_for_reasoning_models(monkeypatch, model, thinks):
    seen = []

    def reply(req):
        seen.append(json.loads(req.content))
        return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n')
    real = httpx.Client
    monkeypatch.setattr(config, "_net", real(transport=httpx.MockTransport(reply)))
    config.save({"api_key": "k", "model": model})
    assert brain.complete([{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]) == "好"
    assert ("reasoning_effort" in seen[0]) == thinks and ("temperature" in seen[0]) != thinks


def test_spoken_questions_use_the_fast_model(monkeypatch, vault):
    seen = []

    def reply(req):
        seen.append(json.loads(req.content))
        if len(seen) == 1:
            raise httpx.RemoteProtocolError("the kept connection was closed")            # asked once more, unnoticed
        return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n')
    monkeypatch.setattr(config, "_net", httpx.Client(transport=httpx.MockTransport(reply)))
    config.save({"api_key": "k", "model": "gpt-6.2-sol", "voice_model": "gpt-6-luna"})
    for voice in (True, False):
        assert [d for e, d in brain.chat(vault, "你好呀今天过得怎么样？", voice=voice) if e == "token"] == ["好"]
    assert [(b["model"], b["reasoning_effort"]) for b in seen[1:]] == [("gpt-6-luna", "none"), ("gpt-6.2-sol", "low")]


def test_local_speech_saves_without_url(client):
    assert client.patch("/api/settings", json={"speech": "local", "speech_url": ""}).status_code == 200
    assert client.patch("/api/settings", json={"speech_url": "ftp://x"}).status_code == 422


def test_relay_speech_needs_url():
    assert not config.relay_speech(config.save({"speech": "relay", "speech_key": "k", "speech_url": ""}))


@pytest.mark.parametrize("name", ["A.JSONL", "a.jsonl"])
def test_suffix_case(tmp_path, name):
    f = tmp_path / name
    f.write_text('{"sender":"甲","text":"一"}\n{"sender":"乙","text":"二"}\n')
    assert len(parsers.parse(f).messages) == 2


@pytest.mark.parametrize("raw,same", [("中午1:30", "13:30"), ("中午12:10", "12:10"), ("中午11:30", "11:30")])
def test_noon(raw, same):
    assert parsers.ts(f"2024-05-01 {raw}") == parsers.ts(f"2024-05-01 {same}")


def test_atlas_with_identical_memories(vault):
    d = vault.add_doc(sha="x", title="t", kind="note", source="s")
    vault.add_chunks(d, [{"kind": "note", "text": "完全一样"} for _ in range(5)])
    a = atlas.build(vault)
    json.dumps(a, allow_nan=False)
    assert len(a["points"]) == 5 and sum(c["count"] for c in a["clusters"]) == 5


def test_topic_names_are_whole_words(vault):
    d = vault.add_doc(sha="x", title="t", kind="note", source="s")
    vault.add_chunks(d, [{"kind": "note", "text": t} for t in ("服务器账单又涨了", "唱片还有人买吗") for _ in range(4)])
    names = {w for c in atlas.build(vault)["clusters"] for w in c["label"].split(" · ")}
    assert names & {"服务器", "唱片"} and not names & {"务器", "服务", "人买"}


def test_timeline_pages_through_equal_times(client, vault):
    d = vault.add_doc(sha="x", title="t", kind="note", source="s")
    vault.add_chunks(d, [{"kind": "note", "ts": 1e9, "text": f"第{i}条"} for i in range(5)])
    url = f"/api/p/{vault.id}/timeline?limit=3"
    a = client.get(url).json()
    b = client.get(f"{url}&before={a[-1]['ts']}&before_id={a[-1]['id']}").json()
    assert len({m["id"] for m in a + b}) == len(a + b) == 5


def test_running_job_stays_visible_in_long_queue(client, vault, monkeypatch):
    js = {str(i): {"id": str(i), "persona": vault.id, "created": i, "state": "queued"} for i in range(400)}
    js["0"]["state"] = "running"
    monkeypatch.setattr(ingest, "jobs", js)
    got = client.get(f"/api/p/{vault.id}/jobs").json()
    assert got[0]["id"] == "0" and len(got) == 300


@pytest.mark.parametrize("escape", ["absolute", "relative"])
def test_restored_pack_cannot_reach_outside(client, vault, tmp_path, escape):
    secret = tmp_path / "secret.txt"
    secret.write_text("SECRET")
    name = str(secret) if escape == "absolute" else "../../../secret.txt"
    d = vault.add_doc(sha="x", title="t", kind="image", source="s", file=name)
    vault.add_chunks(d, [{"kind": "image", "text": "图", "thumb": name}])
    pack.export(vault, "correct-horse", tmp_path / "a.jarvis")
    v = store.vault(pack.restore(tmp_path / "a.jarvis", "correct-horse")["id"])
    cid = v.db.execute("SELECT id FROM chunks").fetchone()[0]
    assert client.get(f"/api/p/{v.id}/media/{d}").status_code == 404
    assert client.get(f"/api/p/{v.id}/thumb/{cid}").status_code == 404
    assert v.delete_doc(d) and secret.exists()


def test_stored_media_still_served_and_deleted(client, vault):
    f = vault.dir / "files" / "a.png"
    f.write_bytes(b"png")
    d = vault.add_doc(sha="x", title="t", kind="image", source="s", file="a.png")
    assert client.get(f"/api/p/{vault.id}/media/{d}").content == b"png"
    assert vault.delete_doc(d) and not f.exists()


def test_calls_without_date(client, vault, tmp_path, wait):
    src = tmp_path / "calls.db"
    db = sqlite3.connect(src)
    db.execute("CREATE TABLE ZCALLRECORD(ZDATE,ZDURATION,ZADDRESS,ZNAME,ZORIGINATED,ZANSWERED)")
    db.executemany("INSERT INTO ZCALLRECORD VALUES(?,?,?,?,?,?)", [(None, 5, "100", None, 1, 0), (7e8, 60, "101", "小周", 0, 1)])
    db.commit(); db.close()
    ingest.queue_connector(vault.id, "calls", src)
    assert wait(vault.id)[0]["state"] == "done"
    assert [r[0] for r in vault.db.execute("SELECT ts FROM chunks ORDER BY id")] == [None, 7e8 + ingest.APPLE]


def test_other_systems_degrade_readably(client, monkeypatch):
    monkeypatch.setattr(media, "MAC", False)
    assert client.get("/api/voices").json() == [] and media.ocr(None) == ""
    r = client.post("/api/tts", json={"text": "你好"})
    assert r.status_code == 502 and "macOS" in r.json()["detail"]
