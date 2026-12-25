from datetime import datetime
import pytest
from server import ingest, store


def fill(v):
    d1, d2 = datetime(2023, 5, 10).timestamp(), datetime(2024, 8, 1).timestamp()
    ingest.add_note(v.id, "在洱海骑车摔伤膝盖", when=d1)
    ingest.add_note(v.id, "养了一只橘猫叫混响", when=d2)


def test_search_filters(vault):
    fill(vault)
    hits, info = vault.search("橘猫叫什么")
    assert info["total"] == 2 and "混响" in hits[0]["text"]
    assert [h["text"] for h in vault.search("2023年发生了什么")[0]] == ["在洱海骑车摔伤膝盖"]
    assert vault.search("橘猫", kind="chat")[0] == []
    assert "橘猫" in vault.search("橘猫", rerank=True)[0][0]["text"]
    assert vault.search("  ")[0] == []


def test_duplicate_note(vault):
    assert ingest.add_note(vault.id, "同一条")["chunks"] == 1
    assert ingest.add_note(vault.id, "同一条") == {"chunks": 0, "duplicate": True}


def test_delete_doc_removes_everything(vault):
    doc = ingest.add_note(vault.id, "要删除的秘密")["doc"]
    vault.add_messages(doc, [("会话", "甲", 1.0, "要删除的消息")])
    assert vault.delete_doc(doc) is True
    assert len(vault.index) == 0 and vault.search("秘密")[0] == []
    for t in ("docs", "chunks", "messages"):
        assert vault.db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] == 0
    assert vault.delete_doc(doc) is False


def test_index_rebuilds_when_lost(vault):
    fill(vault)
    vault.close()
    store._open.clear()
    (vault.dir / "vectors.usearch").write_bytes(b"broken")
    again = store.vault(vault.id)
    assert len(again.index) == 2 and "混响" in again.search("橘猫")[0][0]["text"]


def test_vaults_are_isolated(vault):
    ingest.add_note(vault.id, "只属于第一个人")
    other = store.vault(store.create("另一个人")["id"])
    assert other.search("只属于第一个人")[0] == []


@pytest.mark.parametrize("pid", ["../etc", "ABCDEF", "abc", "notexist00"])
def test_bad_id(pid):
    with pytest.raises(KeyError):
        store.vault(pid)


def test_time_hint():
    y = datetime.now().year
    assert store.time_hint("2023年12月做了什么") == (datetime(2023, 12, 1).timestamp(), datetime(2024, 1, 1).timestamp())
    assert store.time_hint("去年") == (datetime(y - 1, 1, 1).timestamp(), datetime(y, 1, 1).timestamp())
    assert store.time_hint("随便聊聊") == (None, None)


def test_time_near():
    now = datetime(2026, 12, 25, 15, 0)                               # 星期五
    day = lambda *a: datetime(*a).timestamp()
    near = lambda q: store.time_near(q, now)
    assert near("12月3日新增多少人") == near("十二月三号新增多少人") == (day(2026, 12, 3), day(2026, 12, 4))
    assert near("12月30日那天") == (day(2025, 12, 30), day(2025, 12, 31))     # 还没到，指去年
    assert near("2024年2月29日") == (day(2024, 2, 29), day(2024, 3, 1))
    assert near("昨天") == (day(2026, 12, 24), day(2026, 12, 25))
    assert near("上周") == (day(2026, 12, 14), day(2026, 12, 21)) and near("这周") == (day(2026, 12, 21), day(2026, 12, 28))
    assert near("12月的转化率") == (day(2026, 12, 1), day(2027, 1, 1)) and near("二十一号") is None
    assert near("2月31日") is None and near("2023年5月") is None and near("过了3个月") is None and near("随便聊聊") is None


def test_a_day_without_a_year_is_preferred_not_required(vault):
    y = datetime.now().year - 1
    for m in (3, 4, 5):
        ingest.add_note(vault.id, f"销售日报 新增咨询 {m} 人", when=datetime(y, m, 3, 12).timestamp())
    hits = vault.search("4月3日新增咨询多少人" if datetime.now() < datetime(y + 1, 4, 3) else f"{y}年4月3日新增咨询多少人")[0]
    assert "4 人" in hits[0]["text"]
    ingest.add_note(vault.id, "钥匙放在鞋柜")
    assert "鞋柜" in vault.search("昨天钥匙放在哪")[0][0]["text"]


def test_recent_brings_in_the_latest(vault):
    for i in range(1, 41):
        ingest.add_note(vault.id, f"在忙第 {i} 件事", when=datetime(2024, 1, 1 + i % 28).timestamp())
    ingest.add_note(vault.id, "写完第七首曲子", when=datetime(2025, 11, 23).timestamp())
    assert any("第七首" in h["text"] for h in vault.search("最近在忙什么", k=10)[0])


def test_the_question_before_helps_without_taking_over(vault):
    for i in range(12):
        ingest.add_note(vault.id, f"潮汐 上线 下载 第 {i} 周")
    ingest.add_note(vault.id, "橘猫 混响")
    ingest.add_note(vault.id, "潮汐 庆祝 火锅")
    assert "混响" in vault.search("橘猫呢", k=10, after="潮汐上线首周多少下载")[0][0]["text"]
    assert any("潮汐" in h["text"] for h in vault.search("然后呢", k=10, after="潮汐上线首周多少下载")[0])
