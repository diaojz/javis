"""发给云端之前隐去人名和号码，回来再换回；本机模型看到的是原文。"""
import inspect, re, time
import pytest
from server import alias, brain, config, future, grow


def test_names_and_numbers_leave_as_marks_and_come_back():
    a = alias.Alias(["林小满", "周屿", "Tom"])
    text = "林小满：小满的手机 13812345678，周屿 zhou@a.com，身份证 11010119900307123X，Tomorrow 见 Tom，花了 12800 元，2026-12-26 13:50"
    out = a.hide(text)
    assert not re.search(r"小满|周屿|138|@|1101", out)
    assert "Tomorrow" in out and "12800 元" in out and "2026-12-26 13:50" in out
    assert a.show(out) == text


@pytest.mark.parametrize("x", ["138 1234 5678", "+86 13812345678", "0755-12345678", "6222 0212 3456 7890 123", "sk-abcdefghijklmnop1234"])
def test_kinds_of_numbers(x):
    a = alias.Alias()
    assert x not in (out := a.hide(f"记一下 {x}。")) and a.show(out) == f"记一下 {x}。"


def test_an_answer_in_pieces_never_shows_half_a_mark():
    names = [f"某某{c}" for c in "甲乙丙丁戊己庚辛壬癸子丑"]
    a, said = alias.Alias(names), "找人物12，不是人物1。人物1乙也在，别人说"
    for n in (1, 2, 3, 5):
        got = list(a.flow(said[i:i + n] for i in range(0, len(said), n)))
        assert "".join(got) == a.show(said) and "某某丑" in "".join(got)
        assert not any(re.search(r"人物\d", x) for x in got)


def test_long_text_is_quick_and_words_before_an_address_stay():
    a, t = alias.Alias(["周屿"]), time.perf_counter()
    a.hide("我们今天" * 10000 + "a" * 20000)
    assert time.perf_counter() - t < 0.5
    assert a.hide("邮箱zhou@a.com") == "邮箱号码1"


def test_a_digit_after_a_name_is_not_part_of_the_mark():
    a = alias.Alias(["周屿", "林小满"])
    assert a.show(a.hide("周屿2026年见小满3次")).replace(" ", "") == "周屿2026年见小满3次"


def test_family_words_stay():
    a = alias.Alias([x for x in ["妈妈", "周屿"] if x not in alias.KIN])
    assert a.hide("妈妈问周屿") == "妈妈问人物1"


def _talk(v):
    v.patch_persona(name="林小满", aliases=["满仔"])


def test_the_cloud_never_reads_a_name(vault, monkeypatch):
    _talk(vault)
    config.save({"api_key": "k", "base_url": "https://cloud.example/v1", "model": "m", "future_model": "deep"})
    sent = []
    monkeypatch.setattr(brain, "_openai", lambda c, m, ms, *a: sent.append((m["model"], ms)) or iter(["人", "物", "1，你好"]))
    ms = [{"role": "system", "content": "你是满仔"}, {"role": "user", "content": "我叫林小满，13812345678"}]
    assert brain.complete(ms, v=vault) == "林小满，你好"
    assert "小满" not in str(sent) and "满仔" not in str(sent) and "138" not in str(sent)
    assert ms[1]["content"].startswith("我叫林小满")               # the caller's own list is left alone
    brain.complete(ms, v=vault, future=True)
    assert [m for m, _ in sent] == ["m", "deep"]


def test_the_local_model_reads_the_words_as_they_are(vault, monkeypatch):
    _talk(vault)
    config.save({"api_key": "k", "base_url": "https://cloud.example/v1"})
    sent = []
    monkeypatch.setattr(brain, "_ollama", lambda c, m, ms, *a: sent.append(ms) or iter(["好"]))
    brain.complete([{"role": "user", "content": "林小满"}], v=vault, private=True, future=True)
    assert sent[0][0]["content"] == "林小满"


def test_every_call_says_whose_memories_it_carries():
    """A new call without `v` would send names out."""
    for mod in (brain, future, grow):
        src = inspect.getsource(mod)
        for m in re.finditer(r"(?<!def )(?:brain\.)?(?:complete|stream)\((?=\[|prompt|msgs)", src):
            depth, i = 1, m.end()
            while depth:
                depth += {"(": 1, ")": -1}.get(src[i], 0)
                i += 1
            assert re.search(r"\bv=v\b|_to\(v|\*\*kw", src[m.start():i]), src[m.start():m.start() + 90]
