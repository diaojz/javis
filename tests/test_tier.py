"""「只留本机」的记忆：云端模型、画像、历史、联网和云端朗读都不得收到。"""
import json
import pytest
from server import brain, config, ingest, media

SECRET, OPEN = "儿子喜欢贪吃蛇和牛油果", "封面配色不要太一致"


@pytest.fixture
def calls(monkeypatch):
    config.save({"api_key": "sk-test"})
    got = []
    def fake(ms, **k):
        got.append((k.get("private", False), json.dumps(ms, ensure_ascii=False)))
        return iter(["他喜欢牛油果。"] if k.get("private") else ["好。"])
    monkeypatch.setattr(brain, "stream", fake)
    return got


@pytest.fixture
def filled(vault):
    ingest.add_note(vault.id, SECRET, "家里", meta={"tier": "local"})
    for i in range(4):
        ingest.add_note(vault.id, f"{OPEN}，封面第 {i} 版", "工作")
    return vault


def ask(client, v, text, path="chat", **k):
    return client.post(f"/api/p/{v.id}/{path}", json={"text": text, **k}).text


def test_private_hit_goes_to_this_machine(client, filled, calls):
    r = ask(client, filled, "儿子喜欢贪吃蛇吗")
    assert '"private": true' in r and calls[-1][0] and SECRET in calls[-1][1]


def test_cloud_sees_neither_memory_nor_history(client, filled, calls):
    ask(client, filled, "儿子喜欢贪吃蛇吗")
    r = ask(client, filled, "封面配色怎么定，封面要不要一致呢")
    assert not calls[-1][0] and "牛油果" not in calls[-1][1] and "儿子" not in calls[-1][1] and "牛油果" not in r


def test_voice_samples_leave_private_lines_out(filled):
    d = filled.add_doc(sha="x", title="t", kind="chat", source="t", meta={"tier": "local"})
    filled.add_messages(d, [("c", "我", 1.0, SECRET)])
    assert SECRET not in brain.own_lines(filled, []) and SECRET in brain.own_lines(filled, [], private=True)


def test_search_with_private_hit_stays_offline(client, filled, calls, monkeypatch):
    monkeypatch.setattr(brain, "web", lambda q: pytest.fail("联网了"))
    monkeypatch.setattr(brain, "complete", lambda *a, **k: pytest.fail("云端规划收到了记忆"))
    assert "event: offline" in ask(client, filled, "儿子喜欢贪吃蛇吗", "ask") and calls[-1][0]


def test_portrait_never_reads_private(filled, monkeypatch):
    seen = []
    monkeypatch.setattr(brain, "complete", lambda ms, **k: seen.append(ms[1]["content"]) or json.dumps({k: [] for k in brain.LISTS} | {"speaking_style": ""}))
    brain._distill(filled, {})
    assert seen and not any("牛油果" in s for s in seen)


def test_private_never_uses_a_remote_address(monkeypatch):
    config.save({"local_url": "https://far.example"})
    with pytest.raises(brain.LLMError):
        list(brain.stream([{"role": "user", "content": "x"}], private=True))


def test_private_answer_is_not_read_aloud_by_a_service(monkeypatch):
    config.save({"speech": "gemini", "speech_key": "k", "speaker": ""})
    monkeypatch.setattr(media.tts, "gemini", lambda *a: b"cloud")
    monkeypatch.setattr(media, "speak", lambda *a: b"here")
    media.keep_here()[:] = ["他喜欢牛油果 [1]。真的。"]
    assert media.say("他喜欢牛油果。")[0] == b"here" and media.say("今天天气不错。")[0] == b"cloud"


def test_records_carry_the_tier(client, vault, wait):
    b = {"source": "家", "dry_run": False, "tier": "local", "records": [{"content": SECRET}]}
    client.post(f"/api/p/{vault.id}/records", json=b); wait(vault.id)
    assert client.get(f"/api/p/{vault.id}/docs").json()[0]["private"] == 1 and len(vault.private_docs()) == 1


def test_old_vault_gets_the_column(vault):
    from server import store
    with vault.tx() as db:
        db.execute("ALTER TABLE dialog DROP COLUMN private")
    store._open.pop(vault.id).close()
    assert store.vault(vault.id).db.execute("SELECT count(private) FROM dialog").fetchone()[0] == 0


def test_a_weak_private_neighbour_is_dropped_not_followed():
    config.save({"api_key": "sk-test"})
    near, far, other = {"private": True, "rank": 0.9}, {"private": True, "rank": -4.4}, {"private": False, "rank": -5.0}
    assert brain.tier([near, other]) == ([near, other], True)
    assert brain.tier([far, other]) == ([other], False)


def test_a_short_new_subject_leaves_the_private_one(client, filled, calls):
    ask(client, filled, "儿子喜欢贪吃蛇吗")
    ask(client, filled, "封面配色呢")
    assert not calls[-1][0] and "牛油果" not in calls[-1][1] and "儿子" not in calls[-1][1]
