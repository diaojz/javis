"""Download every model once, so that JARVIS later runs offline."""
import platform, shutil, sys, urllib.request
from . import config, embed, media, tts

HAND = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
FACE = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"


def main():
    print("· 向量模型 bge-small-zh…", flush=True); embed.query("你好"); embed.bulk()
    print("· 重排模型 bge-reranker-base（约 1 GB）…", flush=True); embed.rerank("你好", ["你好", "再见"])
    if sys.platform == "darwin":
        from huggingface_hub import snapshot_download
        print("· 语音识别 whisper-large-v3-turbo（约 1.6 GB）…", flush=True); snapshot_download(config.load()["whisper"])
        if platform.machine() == "arm64":
            print("· 实时语音识别 Qwen3-ASR（约 1 GB）…", flush=True); tts.download(media.LIVE)
            print("· 真人声朗读 Qwen3-TTS（约 3 GB）…", flush=True); tts.download()
            if config.load()["speaker"] == "scholar":
                print("· 「知性从容」的声音 VoxCPM2（约 3 GB）…", flush=True); tts.download(tts.VOX)
    mp = config.ROOT / "web/public/mp"; mp.mkdir(parents=True, exist_ok=True)
    for name, url in (("手势", HAND), ("人脸", FACE)):
        file = mp / url.rsplit("/", 1)[1]
        if not file.exists():
            print(f"· {name}模型…", flush=True)
            tmp = file.with_suffix(".tmp"); urllib.request.urlretrieve(url, tmp); tmp.rename(file)
    wasm = config.ROOT / "web/node_modules/@mediapipe/tasks-vision/wasm"
    for f in [*wasm.glob("vision_wasm_internal.*"), *wasm.glob("vision_wasm_module_internal.*")]:   # page thread, worker
        shutil.copy(f, mp / f.name)
    print("模型就绪")


if __name__ == "__main__":
    main()
