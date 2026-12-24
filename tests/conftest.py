"""测试全程使用临时数据目录和假模型：不读 data/，不联网，不加载真实模型。"""
import hashlib, os, tempfile, time

os.environ["JARVIS_DATA"] = tempfile.mkdtemp(prefix="jarvis-test-")   # 必须早于 import server

import numpy as np
import pytest
from fastapi.testclient import TestClient
from server import app as api, config, embed, media, store, tts


def _vec(text):
    """词袋哈希向量：用词重合越多越相似，结果可复现。"""
    v = np.full(embed.DIM, 1e-6, np.float32)
    for t in store.tokens(text):
        v[int(hashlib.md5(t.encode()).hexdigest(), 16) % embed.DIM] += 1
    return v / np.linalg.norm(v)


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DATA", tmp_path)
    monkeypatch.setattr(config, "VAULTS", tmp_path / "vaults")
    monkeypatch.setattr(embed, "passages", lambda ts: np.stack([_vec(t) for t in ts]))
    monkeypatch.setattr(embed, "query", _vec)
    monkeypatch.setattr(embed, "rerank", lambda q, ts: [float(_vec(q) @ _vec(t)) for t in ts])
    monkeypatch.setattr(api, "warm", lambda: None)
    monkeypatch.setattr(tts, "VOX", tmp_path / "vox")
    monkeypatch.setattr(tts, "DIR", tmp_path / "tts")                  # 不加载本机真实的语音模型
    monkeypatch.setattr(media, "LIVE", tmp_path / "asr")
    config.VAULTS.mkdir()
    config.save({"local_url": "http://127.0.0.1:9"})                  # 不碰本机真实的 Ollama
    yield
    for v in list(store._open.values()):
        v.close()
    store._open.clear()


@pytest.fixture(scope="session")
def worker():
    import threading
    from server import ingest
    threading.Thread(target=ingest._worker, daemon=True).start()


@pytest.fixture
def client(worker):
    return TestClient(api.app, base_url="http://127.0.0.1")           # 不进入 lifespan，避免预热和收件箱线程


@pytest.fixture
def vault():
    return store.vault(store.create("测试人物", aliases=["阿测"])["id"])


@pytest.fixture
def wait(client):
    def _wait(pid, timeout=10):
        end = time.time() + timeout
        while time.time() < end:
            js = client.get(f"/api/p/{pid}/jobs").json()
            if js and all(j["state"] not in ("queued", "running") for j in js):
                return js
            time.sleep(0.02)
        raise AssertionError("导入任务超时")
    return _wait
