import pytest
from server import ingest, pack, store

PW = "correct-horse"


@pytest.fixture
def packed(vault, tmp_path):
    ingest.add_note(vault.id, "藏在备份里的句子")
    f = tmp_path / "a.jarvis"
    pack.export(vault, PW, f)
    return f


def test_roundtrip(vault, packed):
    assert "藏在备份里的句子".encode() not in packed.read_bytes()
    p = pack.restore(packed, PW)
    assert p["id"] != vault.id and p["name"] == "测试人物"
    assert store.vault(p["id"]).search("备份里的句子")[0][0]["text"] == "藏在备份里的句子"


@pytest.mark.parametrize("spoil", ["password", "magic", "flip", "truncate"])
def test_rejects_bad_pack(packed, spoil):
    b, pw = packed.read_bytes(), PW
    if spoil == "password": pw = "wrong-password"
    if spoil == "magic": b = b"NOTAPACK" + b[8:]
    if spoil == "flip": b = b[:-1] + bytes([b[-1] ^ 1])
    if spoil == "truncate": b = b[:31]
    packed.write_bytes(b)
    before = len(store.personas())
    with pytest.raises(ValueError):
        pack.restore(packed, pw)
    assert len(store.personas()) == before


def test_short_password(vault, tmp_path):
    with pytest.raises(ValueError):
        pack.export(vault, "short", tmp_path / "x")
