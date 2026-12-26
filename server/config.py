"""Paths and user settings. Everything lives under data/ and never leaves this machine by default."""
import json, os, sys, threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("JARVIS_DATA", ROOT / "data"))
VAULTS = DATA / "vaults"
MODELS = ROOT / "models"
WEB = ROOT / "web" / "dist"
PORT = int(os.environ.get("JARVIS_PORT", "8787"))
# Public hosts reachable through a tunnel. Only these need a password; loopback stays open for the desktop app.
PUBLIC_HOSTS = {h.strip().lower() for h in os.environ.get("JARVIS_PUBLIC_HOST", "").split(",") if h.strip()}
PUBLIC_USER = os.environ.get("JARVIS_USER", "jarvis")
PUBLIC_PASSWORD = os.environ.get("JARVIS_PASSWORD", "")
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
os.environ.setdefault("HF_HOME", str(MODELS / "hf"))
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

DEFAULTS = {
    "provider": "openai",                       # openai (compatible endpoint) | ollama
    "base_url": "https://api.openai.com/v1",
    "model": "gpt-4o-mini",
    "voice_model": "",                          # answers when spoken to; "" is the model above
    "future_model": "",                         # speaks as the self of 2030; "" is the model above
    "api_key": "",
    "local_url": "http://127.0.0.1:11434",      # Ollama: optional, and the stand-in until an API key is saved
    "local_model": "qwen2.5:7b",
    "speech": "local",                          # relay | gemini | local
    "speech_url": "",
    "speech_key": "",
    "speech_voice": "alloy",
    "speaker": "uncle_fu",                      # the human voice of tts.py; "" reads with the macOS voice below
    "voice": "Reed (中文（中国大陆）)",
    "speech_rate": 210,
    "whisper": "mlx-community/whisper-large-v3-turbo",
    "caption_media": True,
    "grow": True,                               # what somebody says in a conversation grows into the tree (grow.py)
    "active": "",
}
_lock = threading.Lock()


def load() -> dict:
    f = DATA / "settings.json"
    return DEFAULTS | (json.loads(f.read_text()) if f.exists() else {})


def save(patch: dict) -> dict:
    with _lock:
        s = load() | {k: v for k, v in patch.items() if k in DEFAULTS}
        DATA.mkdir(parents=True, exist_ok=True)
        os.chmod(DATA, 0o700)
        tmp = DATA / "settings.tmp"
        tmp.touch(mode=0o600)
        tmp.write_text(json.dumps(s, ensure_ascii=False, indent=2))
        tmp.replace(DATA / "settings.json")
        return s


def is_local(url: str) -> bool:
    from urllib.parse import urlparse
    return urlparse(url).hostname in ("127.0.0.1", "localhost", "::1")


_net = None


def net():
    """One client for the cloud services: a connection that stays open saves about a quarter of a second per request."""
    global _net
    with _lock:
        if _net is None:
            import httpx
            _net = httpx.Client(timeout=httpx.Timeout(300, connect=8), limits=httpx.Limits(max_keepalive_connections=8, keepalive_expiry=90))
        return _net


def llm(s: dict | None = None, voice=False, future=False) -> dict:
    """The model that will really answer. A remote service without a key falls back to the local one."""
    s = s or load()
    if future and s["future_model"]:
        s = s | {"model": s["future_model"]}
    elif voice and s["voice_model"]:
        s = s | {"model": s["voice_model"]}
    if s["provider"] == "openai" and (s["api_key"] or is_local(s["base_url"])):
        return {"provider": "openai", "url": s["base_url"], "model": s["model"], "key": s["api_key"], "fallback": False}
    return {"provider": "ollama", "url": s["local_url"], "model": s["local_model"], "key": "", "fallback": s["provider"] == "openai"}


def is_cloud(voice=False) -> bool:
    return not is_local(llm(voice=voice)["url"])


def private_llm() -> dict:
    """The only model that may read what must stay here. There is no way from it to a remote one."""
    s = load()
    return {"provider": "ollama", "url": s["local_url"], "model": s["local_model"], "key": "", "fallback": False}


def relay_speech(s: dict) -> bool:
    return s["speech"] == "relay" and bool(s["speech_url"] and s["speech_key"])


def gemini_speech(s: dict) -> bool:
    return s["speech"] == "gemini" and bool(s["speech_key"])


def v1(url: str) -> str:
    url = url.rstrip("/")
    return url if url.endswith("/v1") else url + "/v1"


def ahead(on: bool = True) -> None:
    """Somebody waits for what this thread does (a voice, an ear), or not any more: it goes before, or with, whatever else keeps the machine busy."""
    if sys.platform != "darwin":
        return
    try:
        import ctypes
        ctypes.CDLL(None).pthread_set_qos_class_self_np(0x21 if on else 0x15, 0)   # QOS_CLASS_USER_INTERACTIVE, QOS_CLASS_DEFAULT
    except Exception:
        pass
