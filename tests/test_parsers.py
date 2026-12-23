import json
from datetime import datetime
import pytest
from server import parsers
from server.parsers import Unsupported, chat_chunks, parse, split, ts


def at(*a): return datetime(*a).timestamp()


@pytest.mark.parametrize("raw,want", [
    ("2024-05-01 20:30:00", at(2024, 5, 1, 20, 30)),
    ("2024年5月1日 下午8:30", at(2024, 5, 1, 20, 30)),
    ("2024/5/1 上午12:05", at(2024, 5, 1, 0, 5)),
    ("2024-05-01T00:00:00Z", 1714521600),
    (1714521600, 1714521600),
    (1714521600000, 1714521600),
    ("1714521600000", 1714521600),
])
def test_ts(raw, want):
    assert ts(raw) == want


@pytest.mark.parametrize("raw", [None, "", True, "不是时间", 42])
def test_ts_unknown_is_none(raw):
    assert ts(raw) is None


@pytest.mark.parametrize("text", [
    "2024-05-01 20:30:00 小周\n吃了吗\n2024-05-01 20:31:00 阿测\n吃了",
    "[2024/5/1, 20:30:00] 小周: 吃了吗\n[2024/5/1, 20:31:00] 阿测: 吃了",
    "2024-05-01 20:30 小周: 吃了吗\n2024-05-01 20:31 阿测: 吃了",
])
def test_chat_formats(tmp_path, text):
    f = tmp_path / "与小周的聊天记录.txt"
    f.write_text(text)
    assert [(m[0], m[1], m[3]) for m in parse(f).messages] == [("小周", "小周", "吃了吗"), ("小周", "阿测", "吃了")]


def test_plain_note_takes_date_from_name(tmp_path):
    f = tmp_path / "2024-05-01.md"
    f.write_text("今天去了江边。")
    out = parse(f)
    assert not out.messages and out.items == [{"kind": "note", "ts": at(2024, 5, 1), "text": "今天去了江边。"}]


def test_gb18030(tmp_path):
    f = tmp_path / "旧笔记.txt"
    f.write_bytes("中文编码也要能读".encode("gb18030"))
    assert parse(f).items[0]["text"] == "中文编码也要能读"


def test_csv_messages_and_calls(tmp_path):
    f = tmp_path / "a.csv"
    f.write_text("时间,昵称,内容,是否本人\n2024-05-01 10:00,小周,你好,0\n2024-05-01 10:01,某人,在的,1\n")
    assert [m[1] for m in parse(f).messages] == ["小周", "我"]
    f.write_text("时间,姓名,通话时长\n2024-05-01 10:00,小周,60\n")
    assert parse(f).items[0]["kind"] == "call"


def test_chatgpt_export(tmp_path):
    node = lambda role, text: {"message": {"author": {"role": role}, "content": {"parts": [text]}, "create_time": 1714521600}}
    f = tmp_path / "c.json"
    f.write_text(json.dumps([{"title": "旅行", "mapping": {"a": node("user", "去哪"), "b": node("assistant", "大理"), "c": node("system", "忽略")}}]))
    assert [(m[0], m[1], m[3]) for m in parse(f).messages] == [("旅行", "我", "去哪"), ("旅行", "ChatGPT", "大理")]


def test_html_drops_script(tmp_path):
    f = tmp_path / "a.html"
    f.write_text("<p>正文</p><script>alert(1)</script>")
    assert parse(f).items[0]["text"] == "正文"


def test_ics(tmp_path):
    f = tmp_path / "a.ics"
    f.write_text("BEGIN:VEVENT\nDTSTART:20240501T000000Z\nSUMMARY:体检\nLOCATION:医院\nEND:VEVENT")
    it = parse(f).items[0]
    assert it["kind"] == "event" and it["ts"] == 1714521600 and "地点：医院" in it["text"]


@pytest.mark.parametrize("name,body", [("a.exe", "x"), ("a.txt", "   "), ("a.js", "alert(1)")])
def test_unsupported(tmp_path, name, body):
    f = tmp_path / name
    f.write_text(body)
    with pytest.raises(Unsupported):
        parse(f)


def test_split():
    assert split("  ") == [] and split("短句") == ["短句"]
    parts = split("这是一句话。" * 300)
    assert len(parts) > 1 and all(len(p) <= 480 + 60 for p in parts)
    assert "".join(split("字" * 1000, overlap=0)) == "字" * 1000


def test_chat_chunks_break_on_gap():
    ms = [("群", "甲", 1e9, "早"), ("群", "乙", 1e9 + 60, "早啊"), ("群", "甲", 1e9 + 7200, "晚上见")]
    a, b = chat_chunks(ms)
    assert a["people"] == ["甲", "乙", "群"] and "乙：早啊" in a["text"]
    assert b["ts"] == 1e9 + 7200 and b["text"] == "【群】\n甲：晚上见"
