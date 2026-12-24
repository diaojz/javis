import pytest


@pytest.fixture
def pid(client):
    return client.post("/api/personas", json={"name": "小测"}).json()["id"]


@pytest.fixture
def send(client, pid):
    return lambda records, **k: client.post(f"/api/p/{pid}/records", json={"source": "微博", "records": records, **k})


POST = {"content": "周末去看了灯塔", "title": "出门", "created_at": "2026-01-31 20:15:00"}
SAID = {"conversation": "和小王的聊天", "sender": "小王", "content": "周末去吗", "created_at": "2026-01-31 20:15:00"}
MINE = {"conversation": "和小王的聊天", "is_self": True, "content": "去"}


def test_rehearsal_is_the_default_and_writes_nothing(client, pid, send):
    r = send([POST, SAID, MINE]).json()
    assert (r["dry_run"], r["to_import"], r["chat"], r["post"], r["without_time"], r["job"]) == (True, 3, 2, 1, 1, None)
    assert client.get(f"/api/p/{pid}/docs").json() == client.get(f"/api/p/{pid}/jobs").json() == []


def test_write_then_find(client, pid, send, wait):
    assert send([POST, SAID, MINE], dry_run=False).json()["job"]
    assert wait(pid)[0]["state"] == "done"
    assert client.get(f"/api/p/{pid}/docs").json()[0]["title"] == "微博"
    assert "灯塔" in client.get(f"/api/p/{pid}/search", params={"q": "灯塔"}).json()["hits"][0]["text"]
    assert {p["name"]: p["self"] for p in client.get(f"/api/p/{pid}/people").json()} == {"小王": False, "我": True}


def test_a_later_run_only_adds_what_is_new(client, pid, send, wait):
    long = {"content": "很长的一篇。" * 300, "created_at": "2026-02-01"}
    send([POST, SAID, long], dry_run=False); wait(pid)
    r = send([POST, SAID, long, POST | {"content": "新的一条"}]).json()
    assert r["to_import"] == 1 and r["skipped"]["already_imported"] == 3


def test_overlapping_pages(send):
    r = send([POST, POST, SAID, SAID, MINE, MINE]).json()
    assert r["skipped"]["repeated"] == 2 and r["possible_repeats"] == 1 and r["to_import"] == 4


@pytest.mark.parametrize("bad, code", [
    ({"content": "x", "created_at": "前几天"}, 400), ({"content": "x", "conversation": "群"}, 400),
    ({"content": "x", "is_self": True}, 400), ({"content": "x", "author": "我"}, 422), ({"content": ""}, 422)])
def test_bad_records_are_refused_whole(client, pid, send, bad, code):
    assert send([POST, bad], dry_run=False).status_code == code
    assert client.get(f"/api/p/{pid}/jobs").json() == []


def test_guide_example_really_works(client, pid, send):
    import json, re
    r = client.get(f"/api/p/{pid}/guide")
    assert r.headers["content-type"].startswith("text/markdown") and "「小测」" in r.text and f"/api/p/{pid}/records" in r.text
    example = json.loads(re.search(r"```json\n(.+?)```", r.text, re.S)[1])
    assert client.post(f"/api/p/{pid}/records", json=example).json()["to_import"] == 3
    assert client.get("/api/p/nobody/guide").status_code == 404


def test_other_sites_cannot_write(client, pid):
    assert client.post(f"/api/p/{pid}/records", json={}, headers={"origin": "https://evil.example"}).status_code == 403
