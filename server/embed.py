"""Local text embedding (bge-small-zh, 512d, ONNX)."""
import platform, sys, threading
import numpy as np
from . import config

DIM = 512
_model = None
_lock = threading.Lock()


def _get():
    global _model
    with _lock:
        if _model is None:
            from fastembed import TextEmbedding
            _model = TextEmbedding("BAAI/bge-small-zh-v1.5", cache_dir=str(config.MODELS / "embed"))
        return _model


def _norm(v):
    v = np.asarray(v, dtype=np.float32)
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


MANY = 64                                          # fewer texts are done on the CPU before it is worth asking the GPU
_fast, _asked = None, False


def bulk():
    """The same model on the Apple GPU: the same vectors, several times as fast. Loading takes seconds, and once a download."""
    global _fast
    if sys.platform != "darwin" or platform.machine() != "arm64":
        return
    try:
        from fastembed import TextEmbedding
        m = TextEmbedding("BAAI/bge-small-zh-v1.5", cache_dir=str(config.MODELS / "embed"), providers=["CoreMLExecutionProvider"], lazy_load=True)
        m.model.warmup()
        _fast = m
    except Exception as e:
        print("向量计算留在 CPU 上：", type(e).__name__, e)


def _for(n: int):
    """Who computes `n` texts. The first big import gets the GPU ready in the background and goes on without waiting for it."""
    global _asked
    if n < MANY:
        return _get()
    with _lock:
        first, _asked = not _asked, True
    if first and _fast is None:
        threading.Thread(target=bulk, daemon=True).start()
    return _fast or _get()


def _embed(texts: list[str]) -> np.ndarray:
    global _fast
    m = _for(len(texts))
    try:
        return _norm(list(m.embed(texts, batch_size=32)))
    except Exception as e:
        if m is not _fast:
            raise
        print("GPU 算向量失败，改用 CPU：", type(e).__name__, e)
        _fast = None
        return _norm(list(_get().embed(texts, batch_size=32)))


def passages(texts: list[str]) -> np.ndarray:
    if not texts:
        return np.zeros((0, DIM), np.float32)
    # Sort by length so that batches pad little.
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    vecs = _embed([texts[i] for i in order])
    out = np.empty_like(vecs)
    out[order] = vecs
    return out


def query(text: str) -> np.ndarray:
    return _norm(list(_get().embed(["为这个句子生成表示以用于检索相关文章：" + text])))[0]


_rank, _batch = None, 8


def _ranker(**kw):
    from fastembed.rerank.cross_encoder import TextCrossEncoder
    return TextCrossEncoder("BAAI/bge-reranker-base", cache_dir=str(config.MODELS / "embed"), **kw)


def rerank(q: str, texts: list[str]) -> list[float]:
    """Cross-encoder scores: slower than vectors, much better at 'which of these actually answers it'."""
    global _rank
    with _lock:
        if _rank is None:
            _rank = _ranker()
        model, size = _rank, _batch
    return [float(x) for x in model.rerank(q, [t[:420] for t in texts], batch_size=size)]


def on_gpu():
    """Rerank on the Apple GPU: 28 memories take 0.4 s there and 2.5 s on the CPU. Compiling takes minutes the first time,
    so the CPU goes on answering until this is done."""
    global _rank, _batch
    if sys.platform != "darwin" or platform.machine() != "arm64":
        return
    m = _ranker(providers=["CoreMLExecutionProvider"], coreml_lengths=(512,), lazy_load=True)
    m.model.warmup()
    with _lock:
        _rank, _batch = m, 16
