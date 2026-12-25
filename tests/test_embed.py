"""大批量向量交给 GPU：没准备好、失败时都由 CPU 接着算，顺序和结果不变。"""
import importlib.util
import numpy as np
import pytest
from server import embed

# conftest 把 embed.passages 换成了假的，这里要测真的那个
spec = importlib.util.spec_from_file_location("server._embed_real", embed.__file__, submodule_search_locations=None)


class Fake:
    def __init__(self, broken=False):
        self.calls, self.broken = 0, broken

    def embed(self, texts, batch_size):
        self.calls += 1
        if self.broken:
            raise RuntimeError("GPU 不见了")
        return [np.eye(embed.DIM, dtype=np.float32)[len(t)] for t in texts]


@pytest.fixture
def e(monkeypatch):
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.cpu, m.started = Fake(), []
    m._model = m.cpu
    monkeypatch.setattr(m, "bulk", lambda: m.started.append(1))
    return m


TEXTS = ["字" * (1 + i * 7 % 90) for i in range(80)]


def right(e, texts=TEXTS):
    return [int(v.argmax()) for v in e.passages(texts)] == [len(t) for t in texts]


def test_a_small_batch_never_wakes_the_gpu(e):
    assert right(e, TEXTS[:20]) and e.started == [] and e.cpu.calls == 1


def test_a_big_import_asks_once_and_does_not_wait(e):
    assert right(e) and right(e)
    assert e.started == [1] and e.cpu.calls == 2


def test_the_gpu_takes_over_when_it_is_ready(e):
    e._fast = Fake()
    assert right(e) and e._fast.calls == 1 and e.cpu.calls == 0
    assert right(e, TEXTS[:20]) and e.cpu.calls == 1


def test_a_broken_gpu_costs_nothing_but_time(e):
    e._fast = Fake(broken=True)
    assert right(e) and e._fast is None and e.cpu.calls == 1
