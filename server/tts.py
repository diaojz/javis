"""A human-sounding voice that runs on this machine. What JARVIS reads aloud are memories, so they need not leave it."""
import base64, functools, hashlib, importlib.util, io, platform, shutil, sys, threading, wave
from concurrent.futures import Future, ThreadPoolExecutor
import httpx
from . import config

NAME = "Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit"                      # Apache-2.0
DIR = config.MODELS / "tts" / NAME
VOX = config.MODELS / "tts" / "VoxCPM2-8bit"                       # Apache-2.0
SCHOLAR = config.ROOT / "server/voices/scholar.wav"               # a designed voice, nobody's own; every sentence is read after it
PEOPLE = {"scholar": "知性从容（男，起声较慢）", "uncle_fu": "低沉稳重（男）", "dylan": "清朗自然（男）", "ryan": "明快有力（男）", "serena": "温柔（女）", "vivian": "明亮（女）"}
STYLE = "沉稳温和，像一位可靠的私人管家，语速自然，不夸张。"
# MLX streams are bound to a thread, so the voice owns one. It also keeps sentences in order.
_pool = ThreadPoolExecutor(1, thread_name_prefix="tts", initializer=config.ahead)
_model, _held = None, None                         # one model at a time: each takes several GB


def ready() -> bool:
    return sys.platform == "darwin" and platform.machine() == "arm64" and DIR.exists() and importlib.util.find_spec("mlx_audio") is not None


def people() -> dict:
    return {k: v for k, v in PEOPLE.items() if k != "scholar" or VOX.exists()} if ready() else {}


def _how(text: str, person: str) -> dict:
    # A run-away reading is cut, a normal one never. Chinese has about four characters a second;
    # Qwen3-TTS spends 12.5 tokens on a second, VoxCPM2 about 6.
    if person == "scholar":
        return {"ref_audio": str(SCHOLAR), "max_tokens": min(1000, 30 + 4 * len(text)), "inference_timesteps": 6}   # 10 by default: a third slower
    return {"voice": person, "lang_code": "chinese", "instruct": STYLE, "max_tokens": min(1500, 60 + 8 * len(text))}


def _load(person: str = "uncle_fu"):
    global _model, _held
    want = VOX if person == "scholar" else DIR
    if _held != want:
        import mlx.core as mx
        from mlx_audio.tts.utils import load_model
        if not want.exists():
            raise RuntimeError(f"没有安装 {want.name}，请运行 ./jarvis setup")
        _model = _held = None
        mx.clear_cache()
        m = load_model(want)
        if person == "scholar":                       # the sample is the same for every sentence: listen to it once
            heard = m._encode_wav(str(SCHOLAR), padding_mode="right")
            m._encode_wav = lambda *a, **k: heard
        list(m.generate("你好。", **_how("你好。", person)))       # compile once, before anybody waits
        _model, _held = m, want
    return _model


def _speak(text: str, person: str, gone: threading.Event, emit) -> None:
    """Hands over 16-bit samples as they are made: emit(rate, pcm). Qwen3-TTS starts after 0.2 s, VoxCPM2 only knows whole sentences."""
    if gone.is_set():
        return
    import mlx.core as mx, numpy as np
    model = _load(person)
    mx.random.seed(7)                              # the same mood in every sentence
    live = {} if person == "scholar" else {"stream": True, "streaming_interval": 0.4}
    made = model.generate(text.replace("\n", " "), **_how(text, person), **live)
    try:
        for r in made:
            if gone.is_set():                      # interrupted: the next sentence must not wait for this one
                break
            pcm = np.clip(np.array(r.audio, dtype=np.float32).reshape(-1), -1, 1) * 32767
            emit(model.sample_rate, pcm.astype("<i2").tobytes())
    finally:
        made.close()
        mx.clear_cache()


def as_wav(rate: int, pcm: bytes) -> bytes:
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm)
    return b.getvalue()


GEMINI_MODEL = "gemini-3.8-flash-tts"
GEMINI_VOICES = ["Charon"]
GEMINI_STYLE = "中文普通话。像高度智能的私人管家：低沉、冷静、精准，吐字清晰，语速适中略快，克制而礼貌。"


@functools.lru_cache(maxsize=32)                   # hearing the same words again costs no request
def gemini(text: str, key: str, voice: str = "Charon") -> bytes:
    """Charon over Google's cloud voice; the words are sent to Gemini. The style has its own field: inside the text it is read aloud."""
    body = {"contents": [{"role": "user", "parts": [{"text": text.replace("\n", " "), "speechMetadata": {"style": GEMINI_STYLE}}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}}}}
    try:
        r = httpx.post(f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent",
                       headers={"x-goog-api-key": key}, json=body, timeout=httpx.Timeout(90, connect=8))
    except httpx.HTTPError as e:
        raise RuntimeError(f"连不上 Gemini（{type(e).__name__}），检查网络代理") from e
    if r.status_code == 429:
        raise RuntimeError("Charon 今天的免费额度用完了" if "PerDay" in r.text else "Charon 请求太频繁或额度不足，稍后再试")
    if r.status_code != 200:
        raise RuntimeError(f"Gemini 语音返回 {r.status_code}：{r.text[:160]}")
    try:
        pcm = b"".join(base64.b64decode(p["inlineData"]["data"]) for p in r.json()["candidates"][0]["content"]["parts"] if "inlineData" in p)
    except (KeyError, IndexError, ValueError) as e:
        raise RuntimeError("Gemini 语音格式异常") from e
    if not pcm:
        raise RuntimeError("Gemini 没有返回声音")
    return as_wav(24000, pcm)


def submit(text: str, person: str, gone: threading.Event | None = None, emit=lambda rate, pcm: None) -> Future:
    """`gone`: set when nobody waits for this sentence any more."""
    return _pool.submit(_speak, text, person if person in PEOPLE else "uncle_fu", gone or threading.Event(), emit)


def warm(person: str = "uncle_fu"):
    if person in people():
        _pool.submit(_load, person).result()


def download(to_dir=None):
    """ModelScope first, which is fast in China; every file is checked against the hash that Hugging Face publishes."""
    home = to_dir or DIR
    if home.exists():
        return
    import os
    repo, hub, part = "mlx-community/" + home.name, os.environ["HF_ENDPOINT"], home.with_name(home.name + ".part")
    with httpx.Client(follow_redirects=True, timeout=60) as c:
        files = c.get(f"{hub}/api/models/{repo}/tree/main?recursive=true").raise_for_status().json()
        for f in files:
            if f["type"] != "file" or f["path"].endswith((".md", ".gitattributes")):
                continue
            to, want = part / f["path"], (f.get("lfs") or {}).get("oid")
            if to.exists() and to.stat().st_size == f["size"]:
                continue
            to.parent.mkdir(parents=True, exist_ok=True)
            for url in (f"https://modelscope.cn/models/{repo}/resolve/master/{f['path']}", f"{hub}/{repo}/resolve/main/{f['path']}"):
                tmp, h = to.with_name(to.name + ".tmp"), hashlib.sha256()
                try:
                    with c.stream("GET", url) as r, tmp.open("wb") as out:
                        r.raise_for_status()
                        for b in r.iter_bytes(1 << 20):
                            out.write(b); h.update(b)
                except httpx.HTTPError:
                    continue
                if tmp.stat().st_size == f["size"] and want in (None, h.hexdigest()):
                    tmp.replace(to); break
            else:
                raise RuntimeError(f"语音模型下载失败：{f['path']}，请重新运行 ./jarvis setup")
    shutil.move(part, home)
