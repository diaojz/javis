"""Speech, picture and video understanding. Only live speech may use the relay; imported files stay on this machine."""
import base64, io, json, re, subprocess, sys, threading
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import httpx
from . import config, tts
from .parsers import ts

# MLX streams are bound to a thread, so speech recognition owns one.
_asr = ThreadPoolExecutor(1, thread_name_prefix="asr")
_say = threading.Semaphore(3)
MAC = sys.platform == "darwin"                     # speech and OCR come with macOS; elsewhere they are left out
# Subtitle credits that Whisper learned from videos and invents on noise.
LIVE = config.MODELS / "asr" / "Qwen3-ASR-0.6B-8bit"   # Apache-2.0; for the microphone: a tenth of the time Whisper needs, but no timestamps
_live = None
GHOST = re.compile(r"请不吝点赞|打赏支持明镜|字幕由.{0,12}(?:提供|制作)|^以下是普通话的句子")


def run(*cmd, timeout=1800):
    try:
        r = subprocess.run([str(c) for c in cmd], capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        raise RuntimeError(f"这台电脑上没有 {cmd[0]}，请先安装") from None
    if r.returncode:
        raise RuntimeError(f"{Path(str(cmd[0])).name} 失败：{r.stderr.decode(errors='replace').strip()[-240:]}")
    return r.stdout


def probe(p: Path) -> dict:
    d = json.loads(run("ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", "-i", f"file:{p}"))
    f = d.get("format", {})
    return {"duration": float(f.get("duration") or 0), "ts": ts((f.get("tags") or {}).get("creation_time")),
            "audio": any(s["codec_type"] == "audio" for s in d.get("streams", []))}


def _transcribe(pcm, repo, prompt):
    import mlx_whisper
    config.ahead(False)                            # a file that is being imported can wait
    return mlx_whisper.transcribe(pcm, path_or_hf_repo=repo, initial_prompt=prompt,
                                  condition_on_previous_text=False, no_speech_threshold=0.5)


def quick_ear() -> bool:
    return tts.ready() and LIVE.exists()


def _listen(pcm, names) -> str:
    global _live
    config.ahead()
    if _live is None:
        from mlx_audio.stt.utils import load_model
        _live = load_model(LIVE)
    # The language is left open on purpose: told that it is Chinese, the model reads the names out when there is only noise.
    text = _live.generate(pcm, max_tokens=60 + 12 * len(pcm) // 16000, hotwords=list(names) or None).text.strip()
    heard = [w for w in re.split(r"[,，、。\s]+", text) if w]
    return "" if len(heard) > 2 and heard == list(names)[:len(heard)] else text


def warm():
    """Load speech recognition before anybody talks: the first sentence took three seconds."""
    if quick_ear():
        import numpy as np
        try:
            return _asr.submit(_listen, np.zeros(16000, np.float32), ()).result()
        except Exception as e:
            print("快速语音识别没有启动，改用 Whisper：", type(e).__name__, e)
    if MAC:
        import numpy as np
        _asr.submit(_transcribe, np.zeros(16000, np.float32), config.load()["whisper"], None).result()


def _pcm(p: Path):
    """16 kHz mono samples, or None when there is nothing to hear: recognisers invent sentences on silence."""
    import wave
    import numpy as np
    raw = None
    try:                                           # a phone call sends just this format: no need to start ffmpeg
        with wave.open(str(p), "rb") as w:
            if (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2):
                raw = w.readframes(w.getnframes())
    except (wave.Error, EOFError):
        pass
    if raw is None:
        raw = run("ffmpeg", "-v", "error", "-nostdin", "-i", f"file:{p}", "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-")
    pcm = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    if len(pcm) < 1600 or float(np.sqrt((pcm ** 2).mean())) < 5e-4:
        return None
    return pcm


def transcribe(p: Path, names=()) -> list[dict]:
    """On-device: [{start, end, text}]. Names given as context are spelled the way the vault spells them."""
    pcm = _pcm(p)
    if pcm is None:
        return []
    if not MAC:
        raise SpeechError("本机语音识别只支持 macOS，请在设置里改用云端语音")
    prompt = "以下是普通话的句子，使用简体中文和标点。" + (f"提到的人和词：{'、'.join(names)}。" if names else "")
    r = _asr.submit(_transcribe, pcm, config.load()["whisper"], prompt).result()
    return [{"start": s["start"], "end": s["end"], "text": s["text"].replace("\ufffd", "").strip()} for s in r["segments"]
            if s["text"].strip() and not GHOST.search(s["text"].strip()) and not (len(s["text"]) > 7 and s["text"].strip("。， ") in prompt) and s.get("no_speech_prob", 0) < 0.8 and s.get("compression_ratio", 1) < 2.6]


def speech_chunks(segs, kind, base_ts, size=320):
    cur, start = "", 0.0
    for s in segs:
        if cur and len(cur) + len(s["text"]) > size:
            yield {"kind": kind, "text": cur, "offset": start, "ts": base_ts and base_ts + start}
            cur = ""
        if not cur:
            start = s["start"]
        cur += s["text"] if not cur or cur[-1] in "，。！？,.!?" else "，" + s["text"]
    if cur:
        yield {"kind": kind, "text": cur, "offset": start, "ts": base_ts and base_ts + start}


def open_image(src):
    from PIL import Image, ImageOps
    import pillow_heif
    pillow_heif.register_heif_opener()
    im = Image.open(src)
    exif = im.getexif()
    taken = exif.get_ifd(0x8769).get(36867) or exif.get(306)
    when = ts(str(taken).replace(":", "-", 2)) if taken else None
    return ImageOps.exif_transpose(im).convert("RGB"), when


def ocr(im) -> str:
    if not MAC:
        return ""
    from ocrmac import ocrmac
    return " ".join(t for t, conf, _ in ocrmac.OCR(im, language_preference=["zh-Hans", "en-US"]).recognize() if conf >= 0.3)


def caption(im) -> str:
    """Describe a picture with the local vision model. Pictures are never sent to a cloud provider."""
    s = config.load()
    if not s["caption_media"] or not config.is_local(s["local_url"]):
        return ""
    im = im.copy(); im.thumbnail((896, 896))
    b = io.BytesIO(); im.save(b, "JPEG", quality=85)
    r = httpx.post(s["local_url"] + "/api/chat", timeout=180, json={
        "model": s["local_model"], "stream": False, "think": False, "options": {"temperature": 0.2, "num_predict": 160},
        "messages": [{"role": "user", "content": "用一两句中文客观描述这张图：场景、人物动作、物品、氛围。不要猜测身份，不要开场白。",
                      "images": [base64.b64encode(b.getvalue()).decode()]}]})
    r.raise_for_status()
    return r.json()["message"]["content"].strip()


def thumb(im, dest: Path):
    im = im.copy(); im.thumbnail((640, 640)); im.save(dest, "JPEG", quality=80)


def describe(im) -> tuple[str, str]:
    """Returns (text, warning)."""
    text, warn = [], ""
    try:
        if c := caption(im):
            text.append("画面：" + c)
    except httpx.HTTPError as e:
        warn = f"画面描述跳过（本地模型不可用：{type(e).__name__}）"
    if t := ocr(im).strip():
        text.append("画面文字：" + t)
    return "\n".join(text), warn


def frames(p: Path, duration: float, n=8):
    n = max(1, min(n, int(duration // 4) + 1))
    for i in range(n):
        at = duration * (i + 0.5) / n
        raw = run("ffmpeg", "-v", "error", "-nostdin", "-ss", f"{at:.2f}", "-i", f"file:{p}", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-")
        if raw:
            yield at, open_image(io.BytesIO(raw))[0]


def voices() -> list[str]:
    if not MAC:
        return []
    out = run("say", "-v", "?").decode()
    return [m[1].strip() for l in out.splitlines() if (m := re.match(r"(.+?)\s+(zh_\w+|en_GB|en_US)\s+#", l))]


def speak(text: str, voice: str, rate: int) -> bytes:
    if not MAC:
        raise SpeechError("本机朗读只支持 macOS，请在设置里改用云端语音")
    import tempfile
    with _say, tempfile.TemporaryDirectory() as d:
        src, out = Path(d) / "t.txt", Path(d) / "o.wav"
        src.write_text(text)                       # via file: text can never be read as an option
        run("say", "-v", voice, "-r", int(rate), "-f", src, "-o", out, "--data-format=LEI16@22050", timeout=60)
        return out.read_bytes()


# ---- live speech through the relay
RELAY_VOICES = ["rex", "leo", "sal", "eve", "ara", "una"]


class SpeechError(RuntimeError):
    pass


def _relay(s, path, **kw):
    try:
        r = config.net().post(config.v1(s["speech_url"]) + path, headers={"Authorization": f"Bearer {s['speech_key']}"},
                              timeout=httpx.Timeout(60, connect=8), **kw)
    except httpx.HTTPError as e:
        raise SpeechError(f"连不上语音服务：{type(e).__name__}") from e
    if r.status_code != 200:
        raise SpeechError(f"语音服务返回 {r.status_code}：{r.text[:160]}")
    return r


_here: deque[list[str]] = deque(maxlen=12)               # recent answers that must not be sent to a voice service


def keep_here() -> list[str]:
    _here.append(x := [""])
    return x


def _stays(text: str) -> bool:
    bare = lambda t: re.sub(r"\W", "", re.sub(r"\[W?\d+\]", "", t))
    t = bare(text)
    return bool(t) and any(t in bare(x[0]) for x in list(_here))


def say(text: str, gone: threading.Event | None = None, emit=None) -> tuple[bytes, str]:
    """The whole sentence, or, with `emit(rate, pcm)` and a voice of this machine, pieces of it as they are made and then b""."""
    s = config.load()
    if _stays(text):
        s = s | {"speech": "local"}
    if config.relay_speech(s):
        r = _relay(s, "/tts", json={"text": text, "voice_id": s["speech_voice"], "language": "zh"})
        return r.content, "audio/mpeg"
    if config.gemini_speech(s):
        try:
            return tts.gemini(text, s["speech_key"], s["speech_voice"] if s["speech_voice"] in tts.GEMINI_VOICES else "Charon"), "audio/wav"
        except RuntimeError as e:                  # another voice would pass for Charon: stay silent and say why
            raise SpeechError(str(e)) from e
    if s["speaker"] and tts.ready():
        made = []

        def out(rate, pcm):
            made.append((rate, b"" if emit else pcm))
            if emit:
                emit(rate, pcm)
        try:
            tts.submit(text, s["speaker"], gone, out).result()
            return (b"" if emit or not made else tts.as_wav(made[0][0], b"".join(p for _, p in made))), "audio/wav"
        except Exception as e:                     # a plain voice is better than none
            if emit and made:                      # but not a second voice in the middle of a sentence
                raise SpeechError(f"朗读中断：{type(e).__name__}") from e
            print("真人声朗读失败，改用系统声音：", type(e).__name__, e)
    return speak(text, s["voice"], s["speech_rate"]), "audio/wav"


def hear(p: Path, names=()) -> str:
    """What was just said into the microphone."""
    s = config.load()
    if not config.relay_speech(s):
        if quick_ear():
            pcm = _pcm(p)
            if pcm is None:
                return ""
            try:
                return _asr.submit(_listen, pcm, names).result()
            except Exception as e:                 # slower is better than deaf
                print("快速语音识别失败，改用 Whisper：", type(e).__name__, e)
        return "".join(x["text"] for x in transcribe(p, names))
    import wave
    pcm = _pcm(p)
    if pcm is None:
        return ""
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        w.writeframes((pcm * 32767).astype("<i2").tobytes())
    return (_relay(s, "/stt", files={"file": ("voice.wav", b.getvalue(), "audio/wav")}, data={"language": "zh"}).json().get("text") or "").strip()
