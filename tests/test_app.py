import io, json, zipfile
import pytest
from server import brain, config


@pytest.fixture
def pid(client):
    return client.post("/api/personas", json={"name": "小测"}).json()["id"]


@pytest.mark.parametrize("headers", [
    {"host": "evil.example"}, {"origin": "https://evil.example"}, {"origin": "null"},
    {"host": "127.0.0.1.evil.example"}, {"sec-fetch-site": "cross-site"}])
def test_guard_blocks_foreign(client, headers):
    assert client.get("/api/system", headers=headers).status_code == 403


def test_guard_allows_local(client):
    r = client.get("/api/system", headers={"host": "localhost:8787", "origin": "http://127.0.0.1:8787"})
    assert r.status_code == 200 and r.headers["x-frame-options"] == "DENY"


def test_secrets_never_returned(client):
    r = client.patch("/api/settings", json={"api_key": "sk-test-secret"})
    assert r.json()["api_key"] is True
    assert "sk-test-secret" not in r.text + client.get("/api/system").text
    assert config.load()["api_key"] == "sk-test-secret"
    assert (config.DATA / "settings.json").stat().st_mode & 0o777 == 0o600


def test_new_host_drops_old_key(client):
    client.patch("/api/settings", json={"api_key": "sk-test-secret"})
    client.patch("/api/settings", json={"base_url": "https://other.example/v1"})
    assert config.load()["api_key"] == ""


def test_remote_http_refused(client):
    assert client.patch("/api/settings", json={"base_url": "http://other.example/v1"}).status_code == 400
    assert client.patch("/api/settings", json={"base_url": "http://127.0.0.1:1234/v1"}).status_code == 200


def test_llm_falls_back_without_key():
    assert config.llm()["provider"] == "ollama" and config.llm()["fallback"]
    config.save({"api_key": "sk-test-secret"})
    assert config.llm()["provider"] == "openai"


def test_persona_lifecycle(client, pid):
    assert client.patch(f"/api/p/{pid}", json={"aliases": ["阿测"]}).json()["aliases"] == ["阿测"]
    assert client.delete(f"/api/p/{pid}", params={"confirm": "写错了"}).status_code == 400
    assert client.delete(f"/api/p/{pid}", params={"confirm": "小测"}).status_code == 200
    assert client.get(f"/api/p/{pid}/stats").status_code == 404


def test_upload_search_delete(client, pid, wait):
    up = lambda: client.post(f"/api/p/{pid}/files", files={"files": ("note.md", "周末去看了灯塔".encode())})
    assert up().status_code == 200 and wait(pid)[0]["state"] == "done"
    assert client.get(f"/api/p/{pid}/search", params={"q": "灯塔"}).json()["hits"][0]["text"] == "周末去看了灯塔"
    up()
    assert sorted(j["state"] for j in wait(pid)) == ["done", "skipped"]
    doc = client.get(f"/api/p/{pid}/docs").json()[0]["id"]
    assert client.delete(f"/api/p/{pid}/docs/{doc}").status_code == 200
    assert client.get(f"/api/p/{pid}/stats").json()["chunks"] == 0


def test_zip_import(client, pid, wait):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("docs/ok.txt", "压缩包里的正文")
        z.writestr("../../escape.txt", "越界条目")
        z.writestr(".hidden/a.txt", "隐藏目录")
        z.writestr("skip.exe", "x")
    client.post(f"/api/p/{pid}/files", files={"files": ("a.zip", b.getvalue())})
    j = wait(pid)[0]
    assert j["state"] == "done" and j["chunks"] == 1               # 越界、隐藏和不支持的条目都被忽略
    assert client.get(f"/api/p/{pid}/docs").json()[0]["title"] == "ok.txt"


def test_cannot_import_own_data(client, pid):
    assert client.post(f"/api/p/{pid}/path", json={"path": str(config.DATA)}).status_code == 400
    assert client.post(f"/api/p/{pid}/path", json={"path": "/no/such/path"}).status_code == 404


def events(r):
    return [(b.split("\n")[0][7:], json.loads(b.split("\n")[1][6:])) for b in r.text.strip().split("\n\n")]


def test_chat_stream_and_remember(client, pid, monkeypatch):
    seen = []
    monkeypatch.setattr(brain, "stream", lambda messages, **kw: seen.append(messages) or iter(["好的", "，记下了 [1]"]))
    ev = events(client.post(f"/api/p/{pid}/chat", json={"text": "记住：钥匙在蓝色抽屉"}))
    assert [e[0] for e in ev] == ["memory", "recall", "token", "token", "done"]
    assert "钥匙在蓝色抽屉" in seen[0][0]["content"]
    assert [d["role"] for d in client.get(f"/api/p/{pid}/dialog").json()] == ["user", "assistant"]
    assert client.get(f"/api/p/{pid}/dialog", params={"mode": "twin"}).json() == []


def test_chat_reports_model_down(client, pid):
    ev = events(client.post(f"/api/p/{pid}/chat", json={"text": "你好"}))
    assert ev[-1][0] == "error" and "Ollama" in ev[-1][1]["message"]
    assert client.get(f"/api/p/{pid}/dialog").json() == []
