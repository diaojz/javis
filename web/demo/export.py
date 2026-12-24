"""Write web/demo/data.json: the built-in fictional persona, for the public showcase. Real vaults are never opened.

Run from the repository root: .venv/bin/python web/demo/export.py
"""
import json, os, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

with tempfile.TemporaryDirectory(prefix="javis-demo-") as tmp:
    os.environ["JARVIS_DATA"] = tmp                 # must be set before the server modules load
    from server import app, demo
    p = demo.create()
    pid = p["id"]
    v = app.V(pid)
    ids = [r[0] for r in v.db.execute("SELECT id FROM chunks ORDER BY id")]
    got = v.get(ids)
    out = {
        "system": {
            "personas": [p], "active": pid,
            "llm": {"ok": True, "models": [], "relay_models": [], "model": "体验版", "local": True, "fallback": False},
            "speech": {"relay": False, "gemini": False, "voices": [], "people": {}},
            "settings": {"provider": "openai", "base_url": "https://api.openai.com/v1", "model": "", "api_key": False,
                         "local_url": "http://127.0.0.1:11434", "local_model": "", "speech": "local", "speech_url": "", "speech_key": False,
                         "speech_voice": "", "speaker": "", "voice": "", "speech_rate": 210, "caption_media": False, "active": pid}},
        "stats": app.stats(pid) | {"inbox": "安装后可用"},
        "people": app.people(pid), "atlas": app.get_atlas(pid), "interview": app.interview(pid),
        "memories": [got[i] for i in ids],
    }
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"), default=float)
    if tmp in text or str(Path.home()) in text:
        sys.exit("导出内容里有本机路径，已中止")
    (Path(__file__).parent / "data.json").write_text(text, encoding="utf-8")
    print(f"{len(ids)} 段记忆，{len(text) // 1024} KB")
