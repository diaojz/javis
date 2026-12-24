"""真人声朗读：选哪个声音、出错时退回哪里、没人听了就不再合成。模型本身用替身。"""
import asyncio, sys, threading
from concurrent.futures import Future
import numpy as np
import pytest
from server import app as api, config, media, tts


def done(value=None, error=None):
    f = Future()
    f.set_exception(error) if error else f.set_result(value)
    return f


def fake_mlx(monkeypatch):
    core = type("C", (), {"random": type("R", (), {"seed": staticmethod(lambda n: None)}), "clear_cache": staticmethod(lambda: None)})
    monkeypatch.setitem(sys.modules, "mlx", type("M", (), {"core": core})); monkeypatch.setitem(sys.modules, "mlx.core", core)


@pytest.fixture
def plain(monkeypatch):
    monkeypatch.setattr(media, "speak", lambda *a: b"plain")


def test_human_voice_is_used_when_installed(client, monkeypatch, plain):
    seen = []
    monkeypatch.setattr(tts, "ready", lambda: True)
    monkeypatch.setattr(tts, "submit", lambda text, who, gone, emit: (seen.append((text, who)), emit(24000, b"hu"), emit(24000, b"man!"), done())[-1])
    config.save({"speech": "relay", "speech_key": "", "speaker": "dylan"})          # relay without a key: local
    r = client.post("/api/tts", json={"text": "你好"})
    assert (r.content, r.headers["content-type"], seen) == (b"human!", "audio/pcm;rate=24000", [("你好", "dylan")])
    config.save({"speaker": ""})
    assert client.post("/api/tts", json={"text": "你好"}).content == b"plain"


def test_system_voice_when_missing_or_broken(client, monkeypatch, plain):
    monkeypatch.setattr(tts, "ready", lambda: False)
    assert client.post("/api/tts", json={"text": "你好"}).content == b"plain"
    assert client.get("/api/system").json()["speech"]["people"] == {}
    monkeypatch.setattr(tts, "ready", lambda: True)
    monkeypatch.setattr(tts, "submit", lambda *a: done(error=RuntimeError("坏了")))
    assert client.post("/api/tts", json={"text": "你好"}).content == b"plain"


def test_speaker_setting_is_checked(client):
    assert client.patch("/api/settings", json={"speaker": "vivian"}).json()["speaker"] == "vivian"
    assert client.patch("/api/settings", json={"speaker": ""}).status_code == 200
    assert client.patch("/api/settings", json={"speaker": "../x"}).status_code == 422


def test_abandoned_sentence_is_not_synthesised(monkeypatch):
    class Model:
        sample_rate = 24000
        def generate(self, *a, **k): raise AssertionError("不该合成")
    monkeypatch.setattr(tts, "_load", lambda *a: Model())
    gone = threading.Event(); gone.set()
    tts.submit("没人听了", "uncle_fu", gone).result(5)


def test_interrupted_sentence_stops_half_way(monkeypatch):
    import numpy as np
    gone, got = threading.Event(), []
    class Model:
        sample_rate = 24000
        def generate(self, *a, **k):
            assert k["stream"]
            for _ in range(50): yield type("R", (), {"audio": np.ones(240)})
    fake_mlx(monkeypatch)
    monkeypatch.setattr(tts, "_load", lambda *a: Model())
    tts.submit("很长的一句", "uncle_fu", gone, lambda rate, pcm: (got.append((rate, len(pcm))), len(got) == 3 and gone.set())).result(5)
    assert got == [(24000, 480)] * 3


def test_a_voice_that_breaks_half_way_is_not_replaced(monkeypatch, plain):
    monkeypatch.setattr(tts, "ready", lambda: True)
    monkeypatch.setattr(tts, "submit", lambda t, w, g, emit: emit(24000, b"ab") or done(error=RuntimeError("坏了")))
    config.save({"speech": "local", "speaker": "dylan"})
    assert media.say("你好", None)[0] == b"plain"          # nobody has heard anything yet
    with pytest.raises(media.SpeechError):
        media.say("你好", None, lambda *a: None)


def test_disconnect_leaves_the_line(monkeypatch):
    def wait(text, gone, emit):
        assert gone.wait(5)
        return b"", "audio/wav"
    monkeypatch.setattr(media, "say", wait)

    class Req:
        async def receive(self): return {"type": "http.disconnect"}
    assert asyncio.run(api.read_aloud(api.Say(text="你好"), Req())).body == b""


def test_scholar_reads_after_its_sample(monkeypatch):
    import numpy as np
    seen = []
    class Model:
        sample_rate = 48000
        def generate(self, text, **k):
            seen.append(k); yield type("R", (), {"audio": np.zeros(480)})
    monkeypatch.setattr(tts, "_load", lambda who: seen.append(who) or Model())
    fake_mlx(monkeypatch)
    got = []
    tts.submit("你好", "scholar", None, lambda *a: got.append(a)).result(5)
    assert got == [(48000, bytes(960))] and tts.as_wav(*got[0])[:4] == b"RIFF"
    assert seen[0] == "scholar" and seen[1]["ref_audio"] == str(tts.SCHOLAR) and "voice" not in seen[1] and tts.SCHOLAR.exists()


def test_scholar_is_offered_only_when_installed(monkeypatch, tmp_path):
    monkeypatch.setattr(tts, "ready", lambda: True)
    assert "scholar" not in tts.people() and "uncle_fu" in tts.people()
    tts.VOX.mkdir()
    assert "scholar" in tts.people()


class Reply:
    def __init__(self, code, data): self.status_code, self.data, self.text = code, data, str(data)
    def json(self): return self.data


def test_charon_style_is_not_part_of_the_words(client, monkeypatch):
    sent = []
    audio = {"candidates": [{"content": {"parts": [{"inlineData": {"data": "AAAA"}}]}}]}
    monkeypatch.setattr(tts.httpx, "post", lambda url, **k: sent.append((url, k)) or Reply(200, audio))
    tts.gemini.cache_clear()
    config.save({"speech": "gemini", "speech_key": "secret-k", "speech_voice": "Charon"})
    for _ in range(2):
        assert client.post("/api/tts", json={"text": "系统正常"}).content[:4] == b"RIFF"
    assert len(sent) == 1                          # the second time comes from memory
    url, k = sent[0]
    part = k["json"]["contents"][0]["parts"][0]
    assert part["text"] == "系统正常" and part["speechMetadata"]["style"] and "secret-k" not in url


def test_no_other_voice_stands_in_for_charon(client, monkeypatch, plain):
    monkeypatch.setattr(tts, "ready", lambda: True)
    monkeypatch.setattr(tts, "submit", lambda *a: done(b"human"))
    monkeypatch.setattr(tts.httpx, "post", lambda url, **k: Reply(429, {"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"}))
    tts.gemini.cache_clear()
    config.save({"speech": "gemini", "speech_key": "k", "speech_voice": "Charon"})
    r = client.post("/api/tts", json={"text": "你好"})
    assert r.status_code == 502 and "免费额度" in r.json()["detail"]


def test_the_microphone_uses_the_quick_model_and_falls_back(monkeypatch):
    heard = []
    class Model:
        text = " 和苏晚开会。 "
        def generate(self, pcm, **k):
            heard.append(k)
            if self.text is None: raise RuntimeError("坏了")
            return type("R", (), {"text": self.text})
    m = Model()
    monkeypatch.setattr(media, "quick_ear", lambda: True); monkeypatch.setattr(media, "_live", m)
    monkeypatch.setattr(media, "_pcm", lambda p: np.ones(16000, np.float32))
    monkeypatch.setattr(media, "transcribe", lambda p, n=(): [{"text": "慢的"}])
    config.save({"speech": "local"})
    names = ["苏晚", "陈默", "林澈"]
    assert media.hear("a.wav", names) == "和苏晚开会。" and heard[0]["hotwords"] == names and "language" not in heard[0]
    m.text = "苏晚, 陈默, 林澈"                              # only the list of names: that was noise
    assert media.hear("a.wav", names) == ""
    m.text = None
    assert media.hear("a.wav", names) == "慢的"
    monkeypatch.setattr(media, "_pcm", lambda p: None)
    assert media.hear("a.wav", names) == ""
