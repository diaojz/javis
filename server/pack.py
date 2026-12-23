"""Password-protected persona packs: tar → 1 MiB frames → AES-256-GCM (scrypt key)."""
import json, os, sqlite3, struct, tarfile, tempfile, time, uuid
from pathlib import Path
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
from . import config

MAGIC, FRAME = b"JARVISP1", 1 << 20


def _key(pw, salt):
    return Scrypt(salt=salt, length=32, n=2**16, r=8, p=1).derive(pw.encode())


def _nonce(base, i, last):
    return base + struct.pack(">I?", i, last)      # the last-frame flag makes truncation detectable


def export(v, password: str, dest: Path):
    if len(password) < 8:
        raise ValueError("密码至少 8 位")
    with tempfile.TemporaryDirectory(dir=config.DATA) as d:
        d = Path(d)
        with v.lock:
            c = sqlite3.connect(d / "memory.db")
            v.db.backup(c)
            c.close()
            with tarfile.open(d / "p.tar", "w") as t:
                t.add(d / "memory.db", "memory.db")
                t.add(v.dir / "persona.json", "persona.json")
                for sub in ("files", "thumbs"):
                    t.add(v.dir / sub, sub)
        salt, base = os.urandom(16), os.urandom(7)
        gcm = AESGCM(_key(password, salt))
        with (d / "p.tar").open("rb") as f, dest.open("wb") as o:
            o.write(MAGIC + salt + base)
            i, cur = 0, f.read(FRAME)
            while cur:
                nxt = f.read(FRAME)
                b = gcm.encrypt(_nonce(base, i, not nxt), cur, MAGIC)
                o.write(struct.pack(">I", len(b)) + b)
                cur, i = nxt, i + 1


def restore(src: Path, password: str) -> dict:
    config.VAULTS.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=config.DATA) as d:
        d = Path(d)
        with src.open("rb") as f, (d / "p.tar").open("wb") as o:
            if f.read(8) != MAGIC:
                raise ValueError("这不是 JARVIS 人物包")
            salt, base = f.read(16), f.read(7)
            gcm, i, last = AESGCM(_key(password, salt)), 0, False
            while h := f.read(4):
                n = struct.unpack(">I", h)[0] if len(h) == 4 else FRAME * 9
                if n > FRAME + 16 or last:
                    raise ValueError("人物包已损坏")
                b = f.read(n)
                try:
                    plain = gcm.decrypt(_nonce(base, i, False), b, MAGIC)
                except InvalidTag:
                    try:
                        plain, last = gcm.decrypt(_nonce(base, i, True), b, MAGIC), True
                    except InvalidTag:
                        raise ValueError("密码不对，或人物包已损坏") from None
                o.write(plain)
                i += 1
            if not last:
                raise ValueError("人物包不完整")
        out = d / "out"
        out.mkdir()
        with tarfile.open(d / "p.tar") as t:
            t.extractall(out, filter="data")
        pid = uuid.uuid4().hex[:12]
        p = json.loads((out / "persona.json").read_text()) | {"id": pid, "created": time.time()}
        (out / "persona.json").write_text(json.dumps(p, ensure_ascii=False, indent=2))
        os.chmod(out, 0o700)
        out.rename(config.VAULTS / pid)
        return p
