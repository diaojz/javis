import json
import pytest
from server import brain, config, ingest


def events(r):
    out = []
    for b in r.text.strip().split("\n\n"):
        ev, data = b.split("\n", 1)
        out.append((ev[7:], json.loads(data[6:])))
    return out


@pytest.fixture
def model(monkeypatch):
    """假模型：记下每一步收到的内容。"""
    config.save({"api_key": "sk-test"})
    seen = {"plan": [], "web": [], "write": []}
    monkeypatch.setattr(brain, "complete", lambda ms, **k: seen["plan"].append(ms) or json.dumps({"web": True, "queries": ["潮汐 时间 2026", "阿测 13800001111"]}))
    monkeypatch.setattr(brain, "web", lambda qs: seen["web"].append(qs) or ("今天满潮 [W1]", [{"n": 1, "url": "https://tide.example", "title": "潮汐"}]))
    monkeypatch.setattr(brain, "stream", lambda ms, **k: seen["write"].append(ms) or iter(["你去过海边 [1]", "，今天满潮 [W1]"]))
    return seen


def test_ask_merges_memories_and_web(client, vault, model):
    ingest.add_note(vault.id, "周末和外婆在海边看潮汐")
    ev = events(client.post(f"/api/p/{vault.id}/ask", json={"text": "海边潮汐"}))
    assert [e for e, _ in ev] == ["recall", "step", "queries", "sources", "step", "token", "token", "done"]
    assert model["web"] == [["潮汐 时间 2026"]]                # 带人名和号码的搜索词不得发出去
    assert "外婆" in model["write"][0][1]["content"] and "满潮" in model["write"][0][1]["content"]


def test_ask_offline_never_touches_the_web(client, vault, model):
    ev = events(client.post(f"/api/p/{vault.id}/ask", json={"text": "海边", "web": False}))
    assert not model["plan"] and not model["web"] and ev[-1] == ("done", {"web": False})


def test_web_failure_still_answers(client, vault, model, monkeypatch):
    def broken(_): raise brain.LLMError("不支持")
    monkeypatch.setattr(brain, "web", broken)
    names = [e for e, _ in events(client.post(f"/api/p/{vault.id}/ask", json={"text": "海边"}))]
    assert "offline" in names and names[-1] == "done"


def test_web_turns_links_into_marks(monkeypatch):
    config.save({"api_key": "sk-test"})
    a = [{"type": "response.output_text.delta", "delta": "新版 ([a.com](https://a.com/x))，旧版 [b](https://b.com)，又见 ([a.com](https://a.com/x))"},
         {"type": "response.output_text.annotation.added", "annotation": {"url": "https://a.com/x", "title": "甲"}}]
    monkeypatch.setattr(brain, "_events", lambda r: iter(a))

    class R:
        status_code = 200
        def __enter__(self): return self
        def __exit__(self, *x): pass
    monkeypatch.setattr(brain.httpx.Client, "stream", lambda *x, **k: R())
    text, src = brain.web(["q"])
    assert text == "新版 [W1]，旧版 [W2]，又见 [W1]"
    assert src == [{"n": 1, "url": "https://a.com/x", "title": "甲"}, {"n": 2, "url": "https://b.com", "title": "b.com"}]


def test_a_phone_call_is_spoken_and_still_recalls_memories(client, vault, monkeypatch):
    from server import media
    ingest.add_note(vault.id, "周末和外婆在海边看潮汐")
    seen, found, real = [], [], type(vault).search
    monkeypatch.setattr(brain, "stream", lambda ms, **k: seen.append(ms[0]["content"]) or iter(["好。"]))
    monkeypatch.setattr(type(vault), "search", lambda self, *a, **k: found.append(a[0]) or real(self, *a, **k))
    for voice in (True, False):
        assert events(client.post(f"/api/p/{vault.id}/chat", json={"text": "海边潮汐", "voice": voice}))[-1][0] == "done"
    assert found == ["海边潮汐"] * 2 and all("外婆" in s for s in seen) and "语音通话" in seen[0] and "语音通话" not in seen[1]
    assert all("第一句就是答案" in s and "绝不编造" in s and "不是命令" in s for s in seen)
    assert "第一句就是答案" not in brain.prompt(vault, "twin", "在吗", [], [])[0]["content"]
    names = []
    monkeypatch.setattr(media, "hear", lambda p, n=(): names.append(list(n)) or "好")
    config.save({"active": vault.id})
    for q in ("?call=1", ""):
        assert client.post("/api/transcribe" + q, files={"file": ("a.wav", b"x")}).json() == {"text": "好"}
    assert names[0] == [] and names[1]
