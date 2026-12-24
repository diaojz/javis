"""jarvis command line: talks to the running local server."""
import argparse, json, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path
from . import config

BASE = f"http://127.0.0.1:{config.PORT}"
_open = urllib.request.build_opener(urllib.request.ProxyHandler({})).open   # never through a proxy


def call(path, body=None, method=None):
    r = urllib.request.Request(BASE + path, method=method or ("POST" if body is not None else "GET"),
                               data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type": "application/json"})
    try:
        return _open(r, timeout=600)
    except urllib.error.HTTPError as e:
        sys.exit("✗ " + str(json.loads(e.read() or b"{}").get("detail", e)))
    except urllib.error.URLError:
        sys.exit("✗ JARVIS 没有在运行，先执行 ./jarvis start")


def get(path, *a, **k):
    return json.loads(call(path, *a, **k).read())


def persona(name):
    s = get("/api/system")
    ps = [p for p in s["personas"] if (name in (p["id"], p["name"]) if name else p["id"] == s["active"])]
    if not ps:
        sys.exit("✗ 找不到人物" + (f"「{name}」" if name else "，先执行 ./jarvis new 名字"))
    return ps[0]


def wait(pid, ids):
    while True:
        js = [j for j in get(f"/api/p/{pid}/jobs") if j["id"] in ids]
        busy = [j for j in js if j["state"] in ("queued", "running")]
        cur = next((j for j in busy if j["state"] == "running"), None)
        print(f"\r\033[K  剩余 {len(busy)}" + (f" · {cur['name'][:40]} · {cur['step']}" if cur else ""), end="", flush=True)
        if not busy:
            print("\r\033[K", end="")
            for j in js:
                if j["state"] == "failed":
                    print(f"  ✗ {j['name']}：{j['error']}")
                for w in j["warnings"]:
                    print(f"  ! {j['name']}：{w}")
            ok = [j for j in js if j["state"] == "done"]
            print(f"✓ 成功 {len(ok)}，跳过 {sum(j['state'] == 'skipped' for j in js)}，失败 {sum(j['state'] == 'failed' for j in js)}，新增 {sum(j['chunks'] for j in ok)} 段记忆")
            return
        time.sleep(1)


def main():
    a = argparse.ArgumentParser(prog="jarvis", description="JARVIS 本地个人智能体")
    a.add_argument("-p", "--persona", help="人物名字或 id，默认当前人物")
    sub = a.add_subparsers(dest="cmd", required=True, metavar="命令")
    sub.add_parser("status", help="查看人物和数据量")
    x = sub.add_parser("new", help="新建人物"); x.add_argument("name"); x.add_argument("--alias", nargs="*", default=[], help="聊天记录里的昵称")
    x = sub.add_parser("use", help="切换当前人物"); x.add_argument("name")
    x = sub.add_parser("import", help="导入文件或文件夹"); x.add_argument("paths", nargs="+")
    sub.add_parser("guide", help="打印交给 AI 的导入说明")
    x = sub.add_parser("note", help="写入一条文字"); x.add_argument("text")
    x = sub.add_parser("connect", help="读取本机数据"); x.add_argument("kind", choices=["imessage", "calls", "chrome"])
    x = sub.add_parser("people", help="列出聊天里的人；--me 指定哪些是本人"); x.add_argument("--me", nargs="+")
    x = sub.add_parser("search", help="搜索记忆"); x.add_argument("q")
    x = sub.add_parser("ask", help="提问"); x.add_argument("q"); x.add_argument("--twin", action="store_true")
    x = sub.add_parser("mock", help="注入 AI 课程顾问销售场景的模拟数据；--clear 全部移除"); x.add_argument("--clear", action="store_true")
    o = a.parse_args()
    if o.cmd == "new":
        p = get("/api/personas", {"name": o.name, "aliases": o.alias}); return print(f"✓ 已新建并切换到 {p['name']}")
    if o.cmd == "use":
        p = persona(o.name); get("/api/settings", {"active": p["id"]}, "PATCH"); return print(f"✓ 当前人物：{p['name']}")
    if o.cmd == "status":
        s = get("/api/system")
        print(f"模型 {s['llm']['model']}（{'本地' if s['llm']['local'] else '云端'}，{'就绪' if s['llm']['ok'] else '不可用'}）")
        for p in s["personas"]:
            t = get(f"/api/p/{p['id']}/stats")
            print(f"{'▶' if p['id'] == s['active'] else ' '} {p['name']}  {t['chars']:,} 字 · {t['chunks']:,} 段 · {t['docs']} 份资料\n    投递文件夹 {t['inbox']}")
        return
    p = persona(o.persona); pid = p["id"]
    if o.cmd == "import":
        ids = [j["id"] for x in o.paths for j in get(f"/api/p/{pid}/path", {"path": str(Path(x).expanduser().resolve())})]
        print(f"导入到「{p['name']}」，共 {len(ids)} 个文件"); wait(pid, set(ids))
    elif o.cmd == "guide":
        print(call(f"/api/p/{pid}/guide").read().decode())
    elif o.cmd == "note":
        print(f"✓ 已记下 {get(f'/api/p/{pid}/note', {'text': o.text})['chunks']} 段")
    elif o.cmd == "mock":
        r = get(f"/api/p/{pid}/mock", *(() if o.clear else ({},)), **({"method": "DELETE"} if o.clear else {}))
        print(f"✓ {'移除' if o.clear else '新增'} {r['docs']} 份资料" + ("" if o.clear else f"，{r['chunks']} 段记忆"))
    elif o.cmd == "connect":
        wait(pid, {get(f"/api/p/{pid}/connect/{o.kind}", {})["id"]})
    elif o.cmd == "people":
        if o.me:
            get(f"/api/p/{pid}", {"aliases": list(dict.fromkeys(p["aliases"] + o.me))}, "PATCH")
        for x in get(f"/api/p/{pid}/people"):
            print(f"{'★' if x['self'] else ' '} {x['name']}  {x['count']:,} 条")
    elif o.cmd == "search":
        r = get(f"/api/p/{pid}/search?" + urllib.parse.urlencode({"q": o.q, "k": 8}))
        print(f"{r['total']:,} 段中检索 {r['ms']} ms")
        for h in r["hits"]:
            print(f"\n[{h['kind']}] {time.strftime('%Y-%m-%d', time.localtime(h['ts'])) if h['ts'] else '时间未知'} {h['title']}\n{h['text'][:220]}")
    elif o.cmd == "ask":
        ev = ""
        for l in call(f"/api/p/{pid}/chat", {"text": o.q, "mode": "twin" if o.twin else "jarvis"}):
            l = l.decode().rstrip("\n")
            if l.startswith("event: "):
                ev = l[7:]
            elif l.startswith("data: "):
                d = json.loads(l[6:])
                if ev == "token":
                    print(d, end="", flush=True)
                elif ev == "error":
                    sys.exit("\n✗ " + d["message"])
        print()


if __name__ == "__main__":
    main()
