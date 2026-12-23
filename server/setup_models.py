"""Download every model once, so that JARVIS later runs offline."""
import shutil, sys, urllib.request
from . import config, embed

HAND = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"


def main():
    print("· 向量模型 bge-small-zh…", flush=True); embed.query("你好")
    print("· 重排模型 bge-reranker-base（约 1 GB）…", flush=True); embed.rerank("你好", ["你好", "再见"])
    if sys.platform == "darwin":
        from huggingface_hub import snapshot_download
        print("· 语音识别 whisper-large-v3-turbo（约 1.6 GB）…", flush=True); snapshot_download(config.load()["whisper"])
    mp = config.ROOT / "web/public/mp"; mp.mkdir(parents=True, exist_ok=True)
    if not (mp / "hand_landmarker.task").exists():
        print("· 手势模型…", flush=True)
        tmp = mp / "hand.tmp"; urllib.request.urlretrieve(HAND, tmp); tmp.rename(mp / "hand_landmarker.task")
    wasm = config.ROOT / "web/node_modules/@mediapipe/tasks-vision/wasm"
    for f in [*wasm.glob("vision_wasm_internal.*"), *wasm.glob("vision_wasm_module_internal.*")]:   # page thread, worker
        shutil.copy(f, mp / f.name)
    print("模型就绪")


if __name__ == "__main__":
    main()
