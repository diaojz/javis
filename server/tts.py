"""A human-sounding voice that runs on this machine. What JARVIS reads aloud are memories, so they need not leave it."""
import base64, functools, hashlib, importlib.util, io, platform, shutil, sys, threading, wave
from concurrent.futures import Future, ThreadPoolExecutor
import httpx
from . import config

NAME = "Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit"                      # Apache-2.0
DIR = config.MODELS / "tts" / NAME
PEOPLE = {"uncle_fu": "低沉稳重（男）", "dylan": "清朗自然（男）", "ryan": "明快有力（男）", "serena": "温柔（女）", "vivian": "明亮（女）"}
STYLE = "沉稳温和，像一位可靠的私人管家，语速自然，不夸张。"
# MLX streams are bound to a thread, so the voice owns one. It also keeps sentences in order.
_pool = ThreadPoolExecutor(1, thread_name_prefix="tts")
_model = None


def ready() -> bool:
    return sys.platform == "darwin" and platform.machine() == "arm64" and DIR.exists() and importlib.util.find_spec("mlx_audio") is not None


def _load():
    global _model
    if _model is None:
        from mlx_audio.tts.utils import load_model
        _model = load_model(DIR)
        list(_model.generate("你好。", voice="uncle_fu", lang_code="chinese", max_tokens=60))       # compile once, before anybody waits
    return _model


def _speak(text: str, person: str, gone: threading.Event) -> bytes:
    import mlx.core as mx, numpy as np
    from scipy.io import wavfile
    model = _load()
    if gone.is_set():
        return b""
    mx.random.seed(7)                              # the same mood in every sentence
    # Speech has 12.5 tokens a second and Chinese about four characters: a run-away reading is cut, a normal one never.
    limit = min(1500, 60 + 8 * len(text))
    parts = [np.array(r.audio, dtype=np.float32).reshape(-1) for r in
             model.generate(text.replace("\n", " "), voice=person, lang_code="chinese", instruct=STYLE, max_tokens=limit)]
    b = io.BytesIO()
    wavfile.write(b, model.sample_rate, (np.clip(np.concatenate(parts), -1, 1) * 32767).astype(np.int16))
    mx.clear_cache()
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
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes(pcm)
    return b.getvalue()


def submit(text: str, person: str, gone: threading.Event | None = None) -> Future:
    """`gone`: set when nobody waits for this sentence any more."""
    return _pool.submit(_speak, text, person if person in PEOPLE else "uncle_fu", gone or threading.Event())


def warm():
    if ready():
        _pool.submit(_load).result()


def download():
    """ModelScope first, which is fast in China; every file is checked against the hash that Hugging Face publishes."""
    if DIR.exists():
        return
    import os
    repo, hub, part = "mlx-community/" + NAME, os.environ["HF_ENDPOINT"], DIR.with_name(NAME + ".part")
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
    shutil.move(part, DIR)
