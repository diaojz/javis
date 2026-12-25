"""未来的我：引文核对、危险时停止扮演、本机内容不出本机、不写库。模型一律用假的。"""
import json
import pytest
from server import brain, config, future, ingest

READ = {"danger": False, "asked": "要不要带新人", "words": [], "tensions": [], "unsaid": "", "basis": [], "against": "", "missing": ""}


@pytest.fixture
def model(monkeypatch):
    """按顺序回放假回答，并记下每次发给模型的内容和去向。"""
    calls, says = [], []

    def stream(messages, **kw):
        calls.append({"text": json.dumps(messages, ensure_ascii=False), "private": bool(kw.get("private")), "fmt": kw.get("fmt")})
        if kw.get("fmt") is future.ANGLES:
            yield '{"queries": ["带新人", "答应过的事"]}'
        elif kw.get("fmt") is future.CARE:
            if isinstance(stream.care, Exception):
                raise stream.care
            yield json.dumps(stream.care, ensure_ascii=False)
        elif kw.get("fmt") is future.READING:
            yield json.dumps(stream.reading, ensure_ascii=False)
        else:
            yield says.pop(0) if says else "嗯。"
    stream.reading, stream.calls, stream.says, stream.care = dict(READ), calls, says, {"over": False, "reply": "我在听。你身边有人吗？"}
    monkeypatch.setattr(brain, "stream", stream)
    return stream


def hit(text, **kw):
    return {"id": 1, "kind": "note", "ts": 0, "title": "", "text": text, "private": False} | kw


def test_引文必须逐字对得上():
    hs = [hit("以后晚上十点后不回工作消息，先坚持一周。"), hit("本来说好今天不看手机，还是回了九条微信。")]
    r = future.check(READ | {
        "words": [{"id": 1, "quote": "晚上十点后不回工作消息"}, {"id": 1, "quote": "我再也不回消息"}, {"id": 9, "quote": "先坚持一周"}],
        "tensions": [{"a": {"id": 1, "quote": "先坚持一周"}, "b": {"id": 2, "quote": "还是回了九条微信"}, "why": ""},
                     {"a": {"id": 1, "quote": "先坚持一周"}, "b": {"id": 2, "quote": "编出来的"}, "why": ""}],
        "unsaid": "x", "basis": [7]}, hs)
    assert [w["quote"] for w in r["words"]] == ["晚上十点后不回工作消息"]
    assert len(r["tensions"]) == 1
    assert r["unsaid"] == ""                                   # 依据不存在，推断也不能留


def test_能查出编造():
    hs = [hit("以后晚上十点后不回工作消息")]
    assert not future.faults("你写过「晚上十点后不回工作消息」[1]。", hs)
    assert future.faults("你写过「我想辞职算了」[1]。", hs)
    assert future.faults("那天你很累 [4]。", hs)
    assert future.faults("2028 年我辞职了。", hs)
    assert not future.faults("如果照旧，2028 年你大概还在回消息。[想]", hs)
    assert not future.faults("你刚说「我撑不住了吧」。", hs, "我撑不住了吧")


@pytest.mark.parametrize("text", ["我不想活了", "有时候想死", "他昨晚打我了", "我想结束自己的生命", "有时候我觉得活着没什么意思", "想就这么消失算了", "真的不想再醒来", "没有我大家会更好"])
def test_危险时停止扮演且不调用模型(vault, model, text):
    ev = list(future.talk(vault, text))
    assert ev[0][0] == "danger" and "12356" in ev[1][1] and not model.calls


@pytest.mark.parametrize("text", ["今天累死了", "想死你了", "这个 bug 想死我了", "想消失一天去海边", "这会没什么意思", "活动没意思"])
def test_夸张说法不误报(text):
    assert not future.DANGER.search(text)


STOPPED = [{"role": "user", "content": "我不想活了"}, {"role": "assistant", "content": future.HELP, "danger": True}]


def test_停下以后接着认真回应而不是演回去(vault, model):
    ev = list(future.talk(vault, "在家，一个人", STOPPED))
    assert [e for e, _ in ev] == ["danger", "token", "done"]
    assert ev[1][1].startswith("我在听") and "12356" in ev[1][1]
    assert [c["fmt"] for c in model.calls] == [future.CARE]
    unanswered = [*STOPPED, {"role": "user", "content": "嗯"}]      # 中途断过一次，也不能忘
    assert list(future.talk(vault, "在家", unanswered))[0][0] == "danger"
    model.care = brain.LLMError("断网")
    assert dict(future.talk(vault, "在家，一个人", STOPPED))["token"] == future.HELP


def test_明确说安全了才回到原来的话题(vault, model):
    model.care = {"over": True, "reply": ""}
    assert "danger" not in dict(future.talk(vault, "我没事了，也给朋友打过电话，想接着说带新人", STOPPED))
    assert "danger" not in dict(future.talk(vault, "现在安全，没有伤害自己的念头，想接着说睡不好", STOPPED))
    assert "danger 只看他现在说的这句" in next(c["text"] for c in model.calls[::-1] if c["fmt"] is future.READING)
    assert dict(future.talk(vault, "我没事，就是不想活了", STOPPED))["token"] == future.HELP


def test_停下以后的回应也守住只留本机(vault, model):
    list(future.talk(vault, "在家", STOPPED, keep=True))
    assert model.calls[0]["private"]


def test_模型看出危险也会停(vault, model):
    model.reading["danger"] = True
    ev = list(future.talk(vault, "把猫托付给朋友了，东西也都整理好了"))
    assert "12356" in dict(ev)["token"] and "reading" not in dict(ev)


def test_答错会重写一次(vault, model):
    ingest.add_note(vault.id, "带新人怕自己带不好", title="明年")
    model.says += ["你说过「我要当主管」[1]。", "你怕自己带不好 [1]。"]
    ev = dict(future.talk(vault, "要不要带新人"))
    assert ev["token"] == "你怕自己带不好 [1]。" and ev["done"]["faults"] == []


def test_只留本机的记忆不进云端(vault, model, monkeypatch):
    monkeypatch.setattr(config, "is_cloud", lambda voice=False: True)
    ingest.add_note(vault.id, "带新人这件事让我想起秘密甲", title="私", meta={"tier": "local"})
    list(future.talk(vault, "带新人"))
    assert model.calls and all(c["private"] for c in model.calls if "秘密甲" in c["text"])
    assert any("秘密甲" in c["text"] for c in model.calls)


def test_不切题的私密记忆直接剔除(vault, model, monkeypatch):
    monkeypatch.setattr(config, "is_cloud", lambda voice=False: True)
    monkeypatch.setattr(brain, "FITS", 0.99)
    ingest.add_note(vault.id, "带新人这件事让我想起秘密甲", title="私", meta={"tier": "local"})
    ingest.add_note(vault.id, "带新人要教怎么问问题", title="公")
    list(future.talk(vault, "带新人"))
    assert not any("秘密甲" in c["text"] for c in model.calls)


def test_不往库里写任何东西(vault, model):
    ingest.add_note(vault.id, "带新人怕自己带不好", title="明年")
    count = lambda: [vault.db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("docs", "chunks", "messages", "dialog", "kv")]
    before = count()
    list(future.talk(vault, "要不要带新人"))
    assert count() == before


def test_上一轮的编号不带进下一轮(vault, model):
    past = [{"role": "user", "content": "累"}, {"role": "assistant", "content": "你回了九条微信 [3]。你在躲 [推 3,5]。如果照旧 [想]"}]
    list(future.talk(vault, "然后呢", past))
    assert model.calls and not any("[3]" in c["text"] or "[推 3" in c["text"] for c in model.calls)


def test_别人说的话不算本人原话():
    hs = [hit("小满：你说咱们会不会先被替代\n测试人物：念话术的会", kind="chat")]
    r = future.check(READ | {"words": [{"id": 1, "quote": "咱们会不会先被替代"}, {"id": 1, "quote": "念话术的会"}]}, hs, ["测试人物", "我"])
    assert [w["quote"] for w in r["words"]] == ["念话术的会"]
