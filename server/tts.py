"""A human-sounding voice that runs on this machine. What JARVIS reads aloud are memories, so they need not leave it."""
import hashlib, importlib.util, io, platform, shutil, sys, threading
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
