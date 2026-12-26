"""Nobody is named to a model in the cloud: people become 人物1, 人物2 …, numbers that point at somebody become 号码1 …, and the answer gets them back here.
What a memory says stays readable for the model; who it is about stays on this machine."""
import re

# How the family is called is needed to understand a sentence and names nobody.
KIN = set("我 本人 自己 爸爸 妈妈 爸 妈 老爸 老妈 父亲 母亲 爷爷 奶奶 外公 外婆 姥姥 姥爷 哥哥 姐姐 弟弟 妹妹 哥 姐 弟 妹 老公 老婆 丈夫 妻子 男友 女友 男朋友 女朋友 "
          "儿子 女儿 孩子 宝宝 宝贝 叔叔 阿姨 舅舅 姑姑 老师 同学 同事 朋友 老板 领导 客户 客服 医生 房东 室友 邻居 系统 未知 群聊 对方 用户 AI JARVIS".split())
NUMBERS = re.compile(r"(?<![A-Za-z0-9._+-])[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+"                                  # mail
                     r"|(?<![\dA-Za-z])\d{17}[\dXx](?![\dA-Za-z])"                      # identity card
                     r"|(?<![\d.])(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)"    # mobile
                     r"|(?<![\d.-])0\d{2,3}-\d{7,8}(?!\d)"                              # telephone
                     r"|(?<![\d.])(?:\d{4}[ -]){3,4}\d{1,7}(?!\d)|(?<![\d.])\d{15,19}(?!\d)"   # bank card
                     r"|(?<![A-Za-z0-9])(?:sk|ghp|gho|xox[bp]|AKIA)[-_A-Za-z0-9]{12,}")        # keys
MARK = re.compile(r"(人物|号码)(\d+)(乙?)")
TAIL = re.compile(r"(?:人|人物\d*|号|号码\d*)$")


def people(v) -> list[str]:
    """Everybody the memories name: the person first, then the others, in an order that stays."""
    n = v.db.execute("SELECT (SELECT max(id) FROM messages),(SELECT max(id) FROM chunks)").fetchone()
    p = v.persona
    key = (*n, p["name"], *p.get("aliases", []))
    if (old := getattr(v, "_people", None)) and old[0] == key:
        return old[1]
    names = [p["name"], *p.get("aliases", [])]
    names += [r[0] for r in v.db.execute("SELECT sender FROM messages WHERE sender<>'' GROUP BY sender ORDER BY min(id)")]
    names += [x for r in v.db.execute("SELECT people FROM chunks WHERE people<>'' GROUP BY people ORDER BY min(id)") for x in r[0].split("\t")]
    out = [x for x in dict.fromkeys(x.strip() for x in names) if len(x) > 1 and x not in KIN and not x.isdigit()]
    v._people = (key, out)
    return out


class Alias:
    """One conversation with the cloud. `hide` on the way out, `show` on the way back."""
    def __init__(self, names=()):
        self.to, self.back = {}, {}
        for i, x in enumerate(names, 1):
            self._put(x, f"人物{i}")
        for i, x in enumerate(names, 1):                        # 林小满 is also called 小满
            if re.fullmatch(r"[\u4e00-\u9fff]{3}", x) and x[1:] not in KIN:
                self._put(x[1:], f"人物{i}乙")
        self.pat = re.compile("|".join(self._edge(x) for x in sorted(self.to, key=len, reverse=True))) if self.to else None
        self.n = 0

    @staticmethod
    def _edge(x):
        """A short Latin name is not part of a longer word."""
        return (r"(?<![A-Za-z0-9])" if x[0].isascii() and x[0].isalnum() else "") + re.escape(x) + (r"(?![A-Za-z0-9])" if x[-1].isascii() and x[-1].isalnum() else "")

    def _put(self, real, mark):
        if real not in self.to:
            self.to[real] = mark
            self.back[mark] = real

    def _number(self, m):
        if m[0] not in self.to:
            self.n += 1
            self._put(m[0], f"号码{self.n}")
        return self.to[m[0]]

    def hide(self, text: str) -> str:
        text = NUMBERS.sub(self._number, text)
        # 周屿2026年 must not become 人物12026年: a digit right after a mark would be read as part of it.
        return self.pat.sub(lambda m: self.to[m[0]] + (" " if text[m.end():m.end() + 1].isdigit() else ""), text) if self.pat else text

    def show(self, text: str) -> str:
        return MARK.sub(lambda m: self.back.get(m[0]) or (self.back[m[1] + m[2]] + m[3] if m[1] + m[2] in self.back else m[0]), text)

    def flow(self, pieces):
        """`show` for an answer that arrives in pieces: a mark that may still go on is held back."""
        rest = ""
        for t in pieces:
            rest += t
            m = TAIL.search(rest)
            cut = m.start() if m else len(rest)
            if cut:
                yield self.show(rest[:cut])
                rest = rest[cut:]
        if rest:
            yield self.show(rest)
