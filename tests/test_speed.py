"""打开页面这一路的提速：地图存盘、压缩、长缓存。提速不能让人看到旧内容，也不能绕过密码。"""
import base64, json
import pytest
from fastapi.staticfiles import StaticFiles
from server import app as api, atlas, config, media


def fill(v, words=("服务器账单又涨了", "唱片还有人买吗"), sha="x"):
    d = v.add_doc(sha=sha, title="t", kind="note", source="s")
    v.add_chunks(d, [{"kind": "note", "text": t} for t in words for _ in range(4)])
    return d


@pytest.fixture
def builds(monkeypatch):
    seen, real = [], atlas._build
    monkeypatch.setattr(atlas, "_build", lambda v, n: seen.append(n) or real(v, n))
    return seen


def test_the_map_survives_a_restart(vault, builds):
    fill(vault)
    a = json.loads(atlas.raw(vault))
    del vault._atlas
    assert json.loads(atlas.raw(vault)) == a == json.loads(json.dumps(atlas.build(vault))) and builds == [8]


def test_the_map_follows_the_memories(vault, builds):
    fill(vault)
    atlas.build(vault)
    d = fill(vault, ("装修报价出来了",), sha="y")
    assert atlas.build(vault)["total"] == 12
    vault.delete_doc(d)
    assert not (vault.dir / "atlas.json").exists()                   # 主题词可能来自刚删掉的内容
    assert atlas.build(vault)["total"] == 8 and builds == [8, 12, 8]


@pytest.mark.parametrize("junk", [b"", b"\xff\xfe", b"[1]\n{}", None])
def test_a_broken_map_file_is_computed_again(vault, builds, junk):
    fill(vault)
    atlas.build(vault)
    f = vault.dir / "atlas.json"
    f.write_bytes(f.read_bytes()[:-9] if junk is None else junk)
    del vault._atlas
    assert atlas.build(vault)["total"] == 8 and len(builds) == 2


def test_a_new_recipe_retires_the_saved_map(vault, builds, monkeypatch):
    fill(vault)
    atlas.build(vault)
    monkeypatch.setattr(atlas, "RECIPE", "new")
    atlas.build(vault)
    assert len(builds) == 2


@pytest.fixture
def remote(monkeypatch):
    monkeypatch.setattr(config, "PUBLIC_HOSTS", {"far.example"})
    monkeypatch.setattr(config, "PUBLIC_PASSWORD", "pw")
    auth = base64.b64encode(f"{config.PUBLIC_USER}:pw".encode()).decode()
    return {"host": "far.example", "authorization": f"Basic {auth}", "accept-encoding": "gzip"}


def test_only_the_tunnel_gets_compressed_answers(client, vault, remote):
    fill(vault, [f"第{i}件事" for i in range(20)])
    url = f"/api/p/{vault.id}/atlas"
    far, near = client.get(url, headers=remote), client.get(url, headers={"accept-encoding": "gzip"})
    assert far.headers["content-encoding"] == "gzip" and "content-encoding" not in near.headers
    assert far.json() == near.json()
    assert "content-encoding" not in client.get(url, headers=remote | {"range": "bytes=0-9"}).headers
    assert client.get(url, headers=remote | {"authorization": ""}).status_code == 401


def test_a_streamed_answer_is_never_held_back(client, vault, remote):
    r = client.post(f"/api/p/{vault.id}/chat", json={"text": "你好"}, headers=remote)
    assert r.headers["content-type"].startswith("text/event-stream") and "content-encoding" not in r.headers


def test_only_hashed_files_are_kept_for_long(client, tmp_path):
    (tmp_path / "w/assets").mkdir(parents=True)
    (tmp_path / "w/index.html").write_text("页面")
    (tmp_path / "w/assets/index-abc.js").write_text("1")
    api.app.mount("/", StaticFiles(directory=tmp_path / "w", html=True), name="test-web")
    mine = api.app.router.routes.pop()
    api.app.router.routes.insert(0, mine)
    try:
        cc = lambda p: client.get(p).headers["cache-control"]
        assert cc("/assets/index-abc.js") == "private, max-age=31536000, immutable"
        assert cc("/") == cc("/index.html") == cc("/assets/gone.js") == "no-cache"
    finally:
        api.app.router.routes.remove(mine)


def test_only_a_quick_ear_on_this_machine_may_listen_ahead(client, monkeypatch):
    quick = lambda: client.get("/api/system").json()["speech"]["quick"]
    monkeypatch.setattr(media, "quick_ear", lambda: True)
    assert quick() is True
    monkeypatch.setattr(config, "relay_speech", lambda s: True)       # 云端听写按次计费，也多传一份声音
    assert quick() is False
    monkeypatch.setattr(config, "relay_speech", lambda s: False)
    monkeypatch.setattr(media, "quick_ear", lambda: False)
    assert quick() is False
