"""Turn exported files into messages (chat) and items (everything else). No network, no execution of input."""
import csv, email, email.policy, io, json, re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

AUDIO = {".mp3", ".m4a", ".wav", ".aac", ".ogg", ".opus", ".flac", ".amr", ".aiff", ".aif", ".caf", ".wma"}
VIDEO = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".3gp", ".flv"}
IMAGE = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".bmp", ".tiff"}
TEXT = {".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".js", ".html", ".htm", ".pdf", ".docx", ".xlsx",
        ".eml", ".mbox", ".vcf", ".ics", ".srt", ".vtt", ".rtf", ".log"}
SUPPORTED = AUDIO | VIDEO | IMAGE | TEXT | {".zip"}


class Unsupported(ValueError):
    pass


@dataclass
class Parsed:
    messages: list = field(default_factory=list)   # (conv, sender, ts, text)
    items: list = field(default_factory=list)      # {kind, ts, people, text}


# ---------------------------------------------------------------- time
FORMATS = ["%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d %I:%M:%S %p", "%Y-%m-%d %I:%M %p", "%Y-%m-%d",
           "%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M", "%m-%d-%y %H:%M", "%m-%d-%y %I:%M %p", "%m-%d-%y %I:%M:%S %p",
           "%m-%d-%Y %I:%M %p", "%m-%d-%Y %I:%M:%S %p", "%d-%m-%y %H:%M:%S", "%d-%m-%y %H:%M"]


def ts(v):
    """Best-effort timestamp → epoch seconds. Naive values are local time. Unknown → None, never 'now'."""
    if v is None or v == "" or isinstance(v, bool):
        return None
    if isinstance(v, datetime):
        return v.timestamp()
    if isinstance(v, (int, float)) or re.fullmatch(r"\d{9,19}(\.\d+)?", str(v).strip()):
        n = float(v)
        while n > 4e10:
            n /= 1000
        return n if 1e8 < n < 4e9 else None
    s = str(v).strip().replace("\u202f", " ").replace("\u200e", "")
    try:
        if re.match(r"\d{4}-\d\d-\d\dT", s):
            return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
        if re.match(r"[A-Z][a-z]{2}[ ,]", s):
            try:
                return datetime.strptime(s, "%a %b %d %H:%M:%S %z %Y").timestamp()
            except ValueError:
                return parsedate_to_datetime(s).timestamp()
    except (ValueError, TypeError):
        pass
    pm = "下午" in s or "晚上" in s
    noon = "中午" in s
    am = "上午" in s or "凌晨" in s or "早上" in s
    s = re.sub(r"(上午|下午|晚上|凌晨|早上|中午|星期.|周.)", " ", s)
    s = re.sub(r"[年月/.](?=\s*\d)", "-", s).replace("日", " ").replace(",", " ")
    s = re.sub(r"\s+", " ", s).strip()
    for f in FORMATS:
        try:
            d = datetime.strptime(s, f)
            if (pm and d.hour < 12) or (noon and d.hour < 5):      # 中午1:30 is 13:30, 中午11:30 stays
                d = d.replace(hour=d.hour + 12)
            if am and d.hour == 12:
                d = d.replace(hour=0)
            return d.timestamp()
        except ValueError:
            continue
    return None


def read_text(p: Path) -> str:
    b = p.read_bytes()
    for enc in ("utf-8-sig", "gb18030"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass
    if b[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return b.decode("utf-16", "replace")
    from charset_normalizer import from_bytes
    best = from_bytes(b[:200000]).best()
    return b.decode(best.encoding if best else "utf-8", "replace")


# ---------------------------------------------------------------- plain-text chats
D = r"\d{2,4}[-/.年]\d{1,2}[-/.月]\d{1,4}日?"
T = r"(?:上午|下午|晚上|凌晨|早上|中午)?\s?\d{1,2}:\d{2}(?::\d{2})?(?:[\s\u202f]?[AaPp][Mm])?"
HEADS = [
    re.compile(rf"^\u200e?\[(?P<t>{D},?\s+{T})\]\s(?P<n>[^:：]{{1,60}})[:：]\s?(?P<x>.*)$"),       # WhatsApp iOS
    re.compile(rf"^(?P<t>{D},?\s+{T})\s[-–]\s(?P<n>[^:：]{{1,60}})[:：]\s?(?P<x>.*)$"),             # WhatsApp Android
    re.compile(rf"^(?P<t>{D}\s+{T})\s+['‘“\"]?(?P<n>[^:：'’”\"]{{1,60}}?)['’”\"]?(?:\(\d+\)|<[^>]+>)?\s*$"),  # QQ / 留痕
    re.compile(rf"^(?P<n>\S[^:：]{{0,58}}?)(?:\(\d+\)|<[^>]+>)?\s+(?P<t>{D}\s+{T})\s*$"),           # 昵称 时间
    re.compile(rf"^\[?(?P<t>{D}\s+{T})\]?\s+(?P<n>[^:：\s][^:：]{{0,40}})[:：]\s?(?P<x>.*)$"),       # 时间 昵称: 内容
]


def chat_text(s: str, conv: str) -> list:
    lines = s.splitlines()
    probe = [l for l in lines if l.strip()][:400]
    if len(probe) < 2:
        return []
    hits = [sum(1 for l in probe if (m := h.match(l)) and ts(m["t"])) for h in HEADS]
    if max(hits) < 2 or max(hits) < len(probe) * 0.12:
        return []
    head, out = HEADS[hits.index(max(hits))], []
    for l in lines:
        m = head.match(l)
        t = ts(m["t"]) if m else None
        if t:
            out.append([conv, m["n"].strip(), t, m.groupdict().get("x") or ""])
        elif out and not re.match(r"^[=\-─]{6,}$", l):
            out[-1][3] += ("\n" if out[-1][3] else "") + l
    return [(c, n, t, x.strip()) for c, n, t, x in out if x.strip()]


# ---------------------------------------------------------------- tables & JSON
K_TIME = ["strtime", "createtime", "create_time", "created_at", "timestamp", "datetime", "date_unixtime", "sent_at", "published_at",
          "publish_time", "time", "date", "ts", "时间", "日期", "发送时间", "发布时间", "通话时间", "开始时间", "创建时间"]
K_WHO = ["sendername", "sender_name", "senderdisplayname", "accountname", "remark", "nickname", "sender", "from", "author", "speaker", "username", "name",
         "发送者", "发送人", "昵称", "备注", "姓名", "作者", "发言人", "说话人"]
K_TEXT = ["strcontent", "full_text", "content", "text", "message", "msg", "body", "note", "caption", "内容", "消息", "消息内容", "正文", "文本", "备注内容"]
K_CONV = ["conversation", "conv", "chat", "room", "talker", "session", "group", "会话", "群聊", "聊天对象", "群名"]
K_SELF = ["issender", "is_sender", "isself", "issend", "is_self", "from_me", "是否本人"]
K_TITLE = ["title", "subject", "标题", "主题"]
K_CALL = ["duration", "通话时长", "时长"]
K_PHONE = ["phone", "number", "对方号码", "号码", "电话号码", "手机号", "address"]


def pick(row: dict, keys):
    for k in keys:
        if (v := row.get(k)) not in (None, "", [], {}):
            return v
    return None


def flat(v) -> str:
    """Telegram & friends store rich text as nested lists."""
    if isinstance(v, str):
        return v
    if isinstance(v, list):
        return "".join(flat(x) for x in v)
    if isinstance(v, dict):
        return flat(v.get("text") or v.get("content") or v.get("parts") or "")
    return "" if v is None else str(v)


def rows(data: list[dict], conv: str, out: Parsed):
    for raw in data:
        r = {str(k).strip().lower(): v for k, v in raw.items() if k is not None}
        t = next((x for k in K_TIME if (x := ts(r.get(k)))), None)
        dur, phone = pick(r, K_CALL), pick(r, K_PHONE)
        who = pick(r, K_WHO)
        who = who if isinstance(who, str) else flat(who)
        text = flat(pick(r, K_TEXT)).strip()
        if dur is not None and (phone or who) and not text:
            typ = pick(r, ["type", "通话类型", "呼叫类型", "类型", "direction"]) or "通话"
            who = who or str(phone)
            out.items.append({"kind": "call", "ts": t, "people": [who], "text": f"通话记录：{typ}，对方 {who}，时长 {dur}"
                              + (f"，号码 {phone}" if phone and str(phone) != who else "")})
            continue
        if not text or text.startswith("<?xml") or text.startswith("<msg"):
            continue
        me = pick(r, K_SELF)
        if me is not None and str(me).lower() in ("1", "true", "是"):
            who = "我"
        if who:
            out.messages.append((str(pick(r, K_CONV) or conv), who.strip()[:60], t, text))
        else:
            title = pick(r, K_TITLE)
            out.items.append({"kind": "post", "ts": t, "text": f"{title}\n{text}" if title else text})


def table(p: Path, out: Parsed):
    s = read_text(p)
    try:
        dialect = csv.Sniffer().sniff(s[:8000], ",\t;|")
    except csv.Error:
        dialect = csv.excel_tab if p.suffix.lower() == ".tsv" else csv.excel
    csv.field_size_limit(10**8)
    grid(list(csv.reader(io.StringIO(s), dialect)), p.stem, out)


def grid(g: list[list], stem: str, out: Parsed):
    known = set(K_TIME + K_WHO + K_TEXT + K_CALL + K_PHONE)
    head = next((i for i, r in enumerate(g[:15]) if sum(str(c).strip().lower() in known for c in r) >= 2), None)
    if head is None:                        # unknown columns: keep every row readable instead of guessing
        names = [str(c or "") for c in (g[0] if g else [])]
        for r in g[1:]:
            line = "；".join(f"{n}：{c}" for n, c in zip(names, r) if c not in (None, ""))
            if line:
                out.items.append({"kind": "note", "text": line, "ts": next((x for c in r if isinstance(c, (str, datetime)) and (x := ts(c))), None)})
        return
    names = [str(c or "").strip() for c in g[head]]
    rows([dict(zip(names, r)) for r in g[head + 1:]], stem, out)


def jsonish(p: Path, out: Parsed):
    s = read_text(p).strip()
    if p.suffix.lower() == ".jsonl":
        return rows([json.loads(l) for l in s.splitlines() if l.strip()], p.stem, out)
    if p.suffix.lower() == ".js":                   # X/Twitter archive: window.YTD.tweets.part0 = [...]
        m = re.match(r"^window\.[\w.]+\s*=\s*", s)
        if not m:
            raise Unsupported("这个 .js 不是 X/Twitter 归档数据")
        s = s[m.end():].rstrip(";")
    walk(json.loads(s), p.stem, out)


def walk(d, conv: str, out: Parsed, depth=0):
    if depth > 8:
        return
    if isinstance(d, dict):
        if isinstance(d.get("mapping"), dict):                      # ChatGPT export
            for n in d["mapping"].values():
                m = (n or {}).get("message") or {}
                role, text = (m.get("author") or {}).get("role"), flat((m.get("content") or {}).get("parts")).strip()
                if role in ("user", "assistant") and text:
                    out.messages.append((d.get("title") or "ChatGPT", "我" if role == "user" else "ChatGPT", ts(m.get("create_time")), text))
            return
        if isinstance(d.get("chat_messages"), list):                # Claude export
            for m in d["chat_messages"]:
                text = (m.get("text") or flat(m.get("content"))).strip()
                if text:
                    out.messages.append((d.get("name") or "Claude", "我" if m.get("sender") == "human" else "Claude", ts(m.get("created_at")), text))
            return
        name = d.get("name") or d.get("title") or d.get("displayName") or conv
        name = name if isinstance(name, str) else conv
        nested = [v for v in d.values() if isinstance(v, (list, dict)) and v]
        if len(d) == 1 and nested:                                  # {"tweet": {...}}
            return walk(nested[0], conv, out, depth + 1)
        low = {str(k).lower(): v for k, v in d.items()}
        if pick(low, K_TEXT) is not None and not any(isinstance(v, list) and v and isinstance(v[0], dict) and len(v) > 1 and k.lower() not in K_TEXT + ["entities", "text_entities"] for k, v in d.items()):
            return rows([d], conv, out)
        for v in nested:
            walk(v, name, out, depth + 1)
    elif isinstance(d, list):
        if d and all(isinstance(x, str) for x in d):
            out.items += [{"kind": "note", "ts": None, "text": x} for x in d if len(x) > 1]
            return
        for x in d:
            walk(x, conv, out, depth + 1)


# ---------------------------------------------------------------- documents
def mail(msg, out: Parsed):
    body = msg.get_body(preferencelist=("plain", "html"))
    text = body.get_content() if body else ""
    if body and body.get_content_type() == "text/html":
        text = html(text)
    who = str(msg["from"] or "")
    out.items.append({"kind": "mail", "ts": ts(str(msg["date"])) if msg["date"] else None,
                      "people": [re.sub(r"\s*<.*?>", "", who).strip('" ')] if who else [],
                      "text": f"邮件《{msg['subject'] or '无主题'}》 发件人 {who} 收件人 {msg['to'] or ''}\n{text.strip()}"})


def html(s: str) -> str:
    from bs4 import BeautifulSoup
    b = BeautifulSoup(s, "html.parser")
    for x in b(["script", "style", "noscript", "svg"]):
        x.decompose()
    return re.sub(r"\n\s*\n+", "\n", b.get_text("\n", strip=True))


def parse(p: Path) -> Parsed:
    out, ext, stem = Parsed(), p.suffix.lower(), p.stem
    note = lambda text, t=None: out.items.append({"kind": "note", "ts": t, "text": text})
    if ext in (".csv", ".tsv"):
        table(p, out)
    elif ext == ".xlsx":
        from openpyxl import load_workbook
        wb = load_workbook(p, read_only=True, data_only=True)
        for sh in wb.worksheets:
            grid([list(r) for r in sh.iter_rows(values_only=True)], stem if len(wb.worksheets) == 1 else sh.title, out)
    elif ext in (".json", ".jsonl", ".js"):
        jsonish(p, out)
    elif ext in (".html", ".htm"):
        text = html(read_text(p))
        out.messages = chat_text(text, stem)
        if not out.messages:
            note(text)
    elif ext == ".pdf":
        from pypdf import PdfReader
        text = "\n".join((pg.extract_text() or "") for pg in PdfReader(p).pages)
        if not text.strip():
            raise Unsupported("PDF 里没有文字层（扫描件），请导出成图片后再导入")
        note(text)
    elif ext == ".docx":
        from docx import Document
        d = Document(str(p))
        note("\n".join([x.text for x in d.paragraphs] + ["；".join(c.text for c in r.cells) for t in d.tables for r in t.rows]))
    elif ext == ".eml":
        mail(email.message_from_bytes(p.read_bytes(), policy=email.policy.default), out)
    elif ext == ".mbox":
        import mailbox
        box = mailbox.mbox(p, factory=lambda f: email.message_from_binary_file(f, policy=email.policy.default))
        for m in box:
            mail(m, out)
    elif ext == ".vcf":
        for card in read_text(p).split("BEGIN:VCARD")[1:]:
            f = {}
            for l in re.sub(r"\r?\n[ \t]", "", card).splitlines():
                if ":" in l:
                    k, v = l.split(":", 1)
                    f.setdefault(k.split(";")[0].split(".")[-1], []).append(v.strip())
            name = (f.get("FN") or [""])[0]
            if name:
                out.items.append({"kind": "contact", "ts": None, "people": [name], "text": f"联系人 {name}" + "".join(
                    f"；{zh} {'、'.join(f[k])}" for k, zh in [("TEL", "电话"), ("EMAIL", "邮箱"), ("ORG", "单位"), ("TITLE", "职位"), ("BDAY", "生日"), ("NOTE", "备注")] if k in f)})
    elif ext == ".ics":
        for ev in re.sub(r"\r?\n[ \t]", "", read_text(p)).split("BEGIN:VEVENT")[1:]:
            f = {l.split(":", 1)[0].split(";")[0]: l.split(":", 1)[1].strip() for l in ev.splitlines() if ":" in l}
            m = re.match(r"(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?", f.get("DTSTART", ""))
            t = datetime(*[int(x or 0) for x in m.groups()[:6]], tzinfo=timezone.utc if m[7] else None).timestamp() if m else None
            out.items.append({"kind": "event", "ts": t, "text": "日程：" + f.get("SUMMARY", "无标题") + "".join(
                f"\n{zh}：{f[k]}" for k, zh in [("LOCATION", "地点"), ("DESCRIPTION", "说明")] if f.get(k))})
    elif ext in (".srt", ".vtt"):
        note("\n".join(l for l in read_text(p).splitlines() if l.strip() and "-->" not in l and not l.strip().isdigit() and l.strip() != "WEBVTT"))
    elif ext in (".txt", ".md", ".markdown", ".log", ".rtf"):
        s = read_text(p)
        if ext == ".rtf":
            s = re.sub(r"\\'[0-9a-f]{2}|\\[a-z]+-?\d* ?|[{}]", "", s)
        out.messages = chat_text(s, re.sub(r"^(与|和)?(.+?)(的聊天记录|的WhatsApp聊天)?$", r"\2", stem))
        if not out.messages:
            m = re.search(r"(?:19|20)\d{2}[-_.年]?\d{1,2}[-_.月]?\d{1,2}", stem) or re.search(r"^(?:date|日期)[:：]\s*(.+)$", s[:500], re.M)
            t = None
            if m:
                g = m[m.lastindex or 0]
                t = ts(f"{g[:4]}-{g[4:6]}-{g[6:]}" if re.fullmatch(r"\d{8}", g) else g.replace("_", "-"))
            note(s, t)
    else:
        raise Unsupported(f"暂不支持 {ext or '无后缀'} 文件" + ("（微信 silk 语音请先转成 mp3/wav）" if ext in (".silk", ".slk", ".aud") else ""))
    if not out.messages and not any(i["text"].strip() for i in out.items):
        raise Unsupported("没有从文件里读到可用的文字内容")
    return out


# ---------------------------------------------------------------- chunking
def split(text: str, size=480, overlap=60) -> list[str]:
    text = re.sub(r"[ \t]+", " ", text).strip()
    if len(text) <= size:
        return [text] if text else []
    parts = re.split(r"(?<=[。！？!?\n；;])|(?<=\.\s)", text)
    out, cur = [], ""
    for s in parts:
        while len(s) > size:
            if cur:
                out.append(cur); cur = ""
            out.append(s[:size]); s = s[size - overlap:]
        if len(cur) + len(s) > size and cur:
            out.append(cur)
            cur = cur[-overlap:] if len(cur) > overlap else ""
        cur += s
    if cur.strip():
        out.append(cur)
    return [c.strip() for c in out if c.strip()]


def chat_chunks(messages: list, size=460, gap=1800):
    """Group consecutive messages of one conversation, so every chunk carries its own context."""
    convs = {}
    for m in messages:
        convs.setdefault(m[0], []).append(m)
    for conv, ms in convs.items():
        if all(m[2] for m in ms):
            ms.sort(key=lambda m: m[2])
        cur, n, last = [], 0, None
        def flush():
            who = list(dict.fromkeys(m[1] for m in cur))
            head = "" if len(who) > 1 and conv in who else f"【{conv}】\n"
            return {"kind": "chat", "ts": cur[0][2], "people": list(dict.fromkeys(who + [conv])),
                    "text": head + "\n".join(f"{m[1]}：{m[3]}" for m in cur)}
        for c, who, t, x in ms:
            for piece in split(x, size) or []:
                if cur and (n + len(piece) > size or (t and last and t - last > gap)):
                    yield flush()
                    cur, n = [], 0
                cur.append((c, who, t, piece)); n += len(piece) + len(who) + 1
            last = t or last
        if cur:
            yield flush()
