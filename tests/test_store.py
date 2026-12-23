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
