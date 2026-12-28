"""Offline intent candidates. Only the caller's handbook objects can be returned.

The index is immutable after construction. No query or caller state is cached.
See scripts/fit_lingling_phrase.py for reproducible supervised ranking.
"""
from collections import Counter, defaultdict
from collections.abc import Mapping
from functools import lru_cache
import json
from math import log, sqrt
from pathlib import Path
import re
from typing import NamedTuple
import unicodedata


_PATH = Path(__file__).resolve().with_name("data") / "intent_examples.v1.json"
FEATURES = ("label", "body", "agreement", "coverage", "support")
# Shared by all intents. Positive linear weights sum to one.
WEIGHTS = (0.29465286, 0.1544657, 0.18997757, 0.24366963, 0.11723424)

# These routes remain solely with the deterministic permission / safety policy.
# Including them as competitors prevents a neighbouring topic from winning by default.
_PROTECTED = frozenset("""
manual.grant manual.takeover manual.stop manual.revoke manual.approve manual.pair
manual.token manual.scope manual.connect desk.scope lingling.privacy
""".split())
_RIGHTS = re.compile(
    r"授权|授予|放行|权限|撤权|签发|接管|访问权|令牌|配对|审批|凭证|口令|只读|"
    r"控制(?:这|本|当前|工作台|页面)|(?:开|提|越)权|token|readphoto|photos(?![a-z])")
_ACTOR = re.compile(r"agent|助手|智能体|客户端|外部|机器人|mcp|对方|别人|他[们]?|它[们]?")
_CONTROL = re.compile(
    r"别|勿|禁止|不(?:许|再|让|准|给|同意|允许|要|想|希望|愿)|没(?:有)?(?:让|同意|允许)|"
    r"阻止|拒绝|退出|停止|终止|收回|保留权限|连接|连起来|接入|"
    r"拿回|切换页面|接手|操作页面|让它看|替我点|访问|读图|查阅|看我|看图|查看照片|转发|发给|传给")
_PRIVACY = re.compile(
    r"隐私|保密|外传|泄露|发给谁|发出去|发送给|会传|数据安全|聊天记录|"
    r"(?:聊|问答|对话|消息|灵灵|你).{0,16}(?:附上|看到|看见|发[送出]|上传|能读|能看|传给|传到)|"
    r"(?:读取?|访问)(?:原图|整图|全图|照片|图片|我的)|(?:只给|只让|仅让|仅给).{0,8}(?:看|读|查)|"
    r"放开|没同意|没有同意|未同意|不要让|不许|未经|让[它他].{0,6}(?:停下|控制|操作)")
_RISK = re.compile(
    r"安[全危]|施工|开工|动工|结构鉴定|危房|会(?:不)?会(?:倒|塌)|倒塌|坍塌|承重|荷载上限|"
    r"能(?:否|不能)?(?:住|进去|进屋|通行|上去|撑|拆|修好|修吗)|"
    r"加固|拆除|换梁|换柱|修理方法|胶水|水泥|钢筋|砂浆|螺栓|敲掉|砸掉|"
    r"(?:自己|自行|直接|现场)(?:修(?!改)|换|拆)|(?:怎么|如何|怎样)(?:修(?!改)|补[墙缝漏]|拆[换掉除])")
_FOREIGN = re.compile(
    r"天气预报|明天|后天|下周|气温|微博|微信|朋友圈|支付宝|银行卡|身份证|简历|病历|账号|"
    r"论文|短视频|抖音|网盘|邮箱|游戏账号|网购|快递|升学|考试|签证|旅游攻略|酒店|"
    r"机票|门票|股票|菜谱|小说|密码|美颜|水印|壁纸下载|证件照|抠图|翻译成|修图软件")
_WEATHER = re.compile(r"天气|气象|温度|下雨|下雪")
_DISPLAY = re.compile(r"界面|画卷|风景|游戏|听雨|书院|背景|切换|设置|特效|下拉|调整|换|调|动画|动效|帧")
_AMBIGUOUS = frozenset("""
照片 相片 图片 档案 历史 记录 内容 资料 版本 上传 下载 文件 打开 背景 手机 相机 模型
建模 价格 钱 预算 工期 时间 费用 条件 问题 操作 设置 建议 报告 照片档案 系统 平台
工作台 效果 选项 助手 项目 现在 作用 意思 什么 功能 颜色 大小 数据 问答 方法 按钮 位置
""".split())
_GENERIC = _AMBIGUOUS | frozenset("""
电脑 网页 页面 打印 打开 关闭 保存 查看 继续 比较 维护 访问 删除 处理 使用 查找 提示
操作 内容 回复 说明 任务 编辑 程序 推荐 失败 不能 开始 重新 需要 支持 价格 恢复 模式
结果 服务 软件 时间 技术 选区 导入 导出 格式 连接 安装 部分 更新 标记 视频 账号 设备
""".split())
_FOLLOW = re.compile(
    r"(?:那|然后|接着|这个|那项|这项|这一步|它|具体|还|又|一共|得|想|要|花|需要|了|"
    r"多少|费[用时]|工期|多久|几[天步]|多长时间|钱|元|天|什么条件|有啥用|什么意思|"
    r"怎么|怎样|如何|在哪[里儿]?|找|看|用|进|点|开|操作|做|办|弄|呢|呀|吗|啊)+")
_WORDS = re.compile(r"[a-z0-9]+|[\u3400-\u9fff]+")
_FILL = re.compile(
    r"请问|麻烦|能不能|可不可以|能否|是不是|会不会|为啥|为什么|怎么(?:样|办)?|怎样|如何|"
    r"多少|什么|哪里|哪儿|在哪|是否|有啥|干嘛|咋办|我要|我想|一下|这个|那个|这种|"
    r"那种|哪个|哪些|可以|需要|想要|能帮我|你们|我们|出来|起来|东西|大概|一[个张份根片块条]|"
    r"这里|那里|到底|具体|直接|还能|还是|还要|什么样|这样|一点|地方|时候|一起|看起来|"
    r"[的吗么呢嘛啊呀吧呗哦啥咋我你咱它了]")
_COMMON = frozenset("和在是就把能给也有要会想下个这那都还人到后里不看用上前一来去再从说点让跟时对完做能没着得样更为能么")
_NORMAL = str.maketrans({"栱": "拱"})
_CONCEPTS = {
    "相片": "照片", "图片": "照片", "原片": "原图", "照相": "拍照", "拍摄": "拍照",
    "重拍": "复拍", "重新拍": "复拍", "拿不准": "不确定", "对不上": "不一致",
    "画框": "框选", "圈出": "框选", "局部": "选区", "圈选": "框选", "看不清": "模糊",
    "底稿": "原件", "另存": "保存", "发起": "开始", "追加": "补充", "老照片": "旧照片",
    "测量": "实测", "核实": "核对", "对比": "比较", "查找": "检索", "找回": "恢复",
    "标号": "编号", "标记": "记录", "角度": "方向", "朝向": "方向",
    "长宽": "尺寸", "大小": "尺寸", "保养": "维护", "经费": "预算", "花费": "费用",
    "开销": "费用", "付费": "费用", "用时": "耗时", "天数": "工期", "降雨": "下雨",
    "房顶": "屋顶", "屋盖": "屋顶", "房盖": "屋顶", "屋面": "屋顶", "房檐": "屋檐",
    "侧边": "侧面", "拐角": "转角", "柱子": "木柱", "柱顶": "柱头",
    "柱底": "柱脚", "木料": "木件", "石块": "石头", "石墩": "石头", "石座": "石头",
    "矮柱": "短柱", "窗户": "门窗", "牌匾": "匾额", "石阶": "台阶", "踏步": "台阶",
    "彩绘": "彩画", "纹饰": "纹样", "形状": "外形", "间距": "距离",
    "电脑版": "桌面版", "安装版": "桌面版", "网页版": "网页",
    "服务端": "后端", "前台": "前端", "离线": "本地", "本机": "本地", "载入": "加载",
    "启动": "运行", "下单": "派单", "派活": "派单", "委托": "委派",
    "头一次": "首次", "第一次": "首次", "演示": "展示", "开场": "片头", "序章": "片头",
    "动画": "动效", "不动": "静止", "小人": "角色", "到处跑": "漫步", "聊天": "对话",
}
_CONCEPT = re.compile("|".join(sorted(_CONCEPTS, key=len, reverse=True)))


def _normalize(text):
    text = unicodedata.normalize("NFKC", text).casefold().translate(_NORMAL)
    return text.replace("斗供", "斗拱").replace("玲玲", "灵灵").replace("三维", "3d")


def _terms(text):
    """Han characters, pairs, triples and one-character gaps. Latin tokens stay whole."""
    terms = {}
    text = _CONCEPT.sub(lambda m: _CONCEPTS[m.group()], _normalize(text))
    for word in _WORDS.findall(_FILL.sub(" ", text)):
        if word.isascii():
            if len(word) <= 48:
                terms["@" + word] = None
            continue
        for i, char in enumerate(word):
            if char not in _COMMON:
                terms[char] = None
            if i:
                terms[word[i-1:i+1]] = None
            if i >= 2:
                terms[word[i-2:i+1]] = None
                terms[word[i-2] + "·" + char] = None
    return terms.keys()


def _mass(term):
    if term.startswith("@"):
        return 0.3 if term[1:].isdigit() else 2.2
    if "·" in term:
        return 0.31
    return (1.0, 0.52, 0.28)[len(term) - 1]


def _field(doc, key):
    value = doc.get(key) if isinstance(doc, Mapping) else getattr(doc, key, None)
    return value if isinstance(value, str) else ""


@lru_cache(maxsize=1)
def load_examples():
    """Read only bundled data. A missing optional file leaves a text-only index."""
    try:
        data = json.loads(_PATH.read_text(encoding="utf-8-sig"))
        if isinstance(data, dict) and data.get("version") == 1:
            rows = data["examples"]
            background = data["background"]
            if isinstance(rows, dict) and isinstance(background, list):
                return ({k: tuple(s for s in v if isinstance(s, str)) for k, v in rows.items()
                         if isinstance(v, list)}, tuple(s for s in background if isinstance(s, str)))
    except (KeyError, OSError, ValueError):
        pass
    return {}, ()


def _prepare(query, previous):
    if not isinstance(query, str) or not (1 <= len(query) <= 200):
        return "", False, "empty_or_long"
    text = "".join(_WORDS.findall(_normalize(query)))
    inherited = bool(previous and len(text) <= 24 and _FOLLOW.fullmatch(text))
    if inherited:
        if not isinstance(previous, str) or len(previous) > 200:
            return "", False, "invalid_previous"
        query = previous
        text = "".join(_WORDS.findall(_normalize(query)))
    if (_RIGHTS.search(text) or _PRIVACY.search(text) or _RISK.search(text) or
            (_ACTOR.search(text) and _CONTROL.search(text))):
        return "", inherited, "policy"
    if _FOREIGN.search(text) or (_WEATHER.search(text) and not _DISPLAY.search(text)):
        return "", inherited, "outside"
    reduced = _FILL.sub("", text)
    if len(text) < 2 or not reduced or text in _AMBIGUOUS or reduced in _AMBIGUOUS:
        return "", inherited, "unspecified"
    return query, inherited, ""


class _Choice(NamedTuple):
    id: str
    score: float
    features: tuple
    evidence: tuple
    units: int
    pairs: int
    nearest: float
    repeated: float


class PhraseIndex:
    """Build from Passage-like objects or mappings, with no handbook imports or IO on queries.

    Passing examples={} disables the packaged training set and background competitors.
    Supplying a custom examples mapping never silently adds packaged examples to it.
    """

    def __init__(self, documents, examples=None, *, background=None, weights=WEIGHTS):
        self.docs = {_field(d, "id"): d for d in documents if _field(d, "id")}
        if examples is None:
            examples, default_background = load_examples()
            if background is None:
                background = default_background
        self.weights = tuple(weights)
        self._ids = list(self.docs)
        rows = []
        for key, doc in self.docs.items():
            label = _field(doc, "title") + " " + _field(doc, "tags")
            rows.append((_terms(label), _terms(_field(doc, "text")),
                         *(_terms(q) for q in examples.get(key, ()))))
        # Off-topic phrases compete individually, never pooled into one mega-class.
        negatives = [_terms(q) for q in background or ()]
        # Learn inverse document frequency from the handbook only. Adding
        # colloquial examples must not dilute a rare, documented technical term.
        df = Counter(t for fields in rows for t in set().union(*fields[:2]))
        n = len(rows)
        self._idf = {t: _mass(t) * (0.35 + log((n + 3) / (freq + 2))) for t, freq in df.items()}
        self._unknown = 0.35 + log((n + 3) / 3)
        self._sources = []
        self._postings = defaultdict(list)
        for i, fields in enumerate(rows):
            # One bit per source: labels, body, then individual intent examples.
            mask = {}
            for j, field in enumerate(fields):
                for t in field:
                    mask[t] = mask.get(t, 0) | (1 << j)
            for t, bits in mask.items():
                self._postings[t].append((i, bits))
            self._sources.append(tuple(sum(self._weight(t) for t in field) for field in fields[2:]))
        self._negative = defaultdict(list)
        self._negative_mass = []
        for i, terms in enumerate(negatives):
            self._negative_mass.append(sum(self._weight(t) for t in terms))
            for t in terms:
                self._negative[t].append(i)

    def _weight(self, t):
        value = self._idf.get(t)
        return value if value is not None else _mass(t) * self._unknown * 0.2

    def _candidates(self, text):
        """Score before abstention. Shared with the leave-one-example-out fitter."""
        matching = defaultdict(list)
        negative = Counter()
        total = 0.0
        for t in _terms(text):
            w = self._weight(t)
            total += w
            for i, flags in self._postings.get(t, ()):
                matching[i].append((t, w, flags))
            for i in self._negative.get(t, ()):
                negative[i] += w
        rivals = max((v / sqrt(total * self._negative_mass[i]) for i, v in negative.items()), default=0)
        choices = []
        for i, hits in matching.items():
            label = body = repeated = covered = 0.0
            norms = self._sources[i]
            per_example = [0.0] * len(norms)
            units = pairs = 0
            evidence = []
            for t, w, flags in hits:
                covered += w
                if flags & 1:
                    label += w
                if flags & 2:
                    body += w
                if flags & 3 and "·" not in t and len(t) > 1:
                    evidence.append(t.removeprefix("@"))
                if flags >> 2:
                    bits = flags >> 2
                    while bits:
                        j = (bits & -bits).bit_length() - 1
                        per_example[j] += w
                        bits &= bits - 1
                # Repetition across independent fields has diminishing returns.
                repeated += w * (1 - 0.6 ** (flags.bit_count() - 1))
                if t.startswith("@"):
                    if not t[1:].isdigit():
                        units += 2
                        pairs += 1
                elif len(t) == 1:
                    units += 1
                elif len(t) == 2:
                    pairs += 1
            nearest = max((v / sqrt(total * norm) for v, norm in zip(per_example, norms) if v), default=0)
            features = (label/total, body/total, sqrt(label * body)/total,
                        covered/total, covered/(covered + 15))
            score = sum(x*w for x, w in zip(features, self.weights, strict=True))
            evidence.sort(key=lambda word: -len(word))
            choices.append(_Choice(self._ids[i], score, features, tuple(evidence[:6]), units, pairs,
                                   nearest, repeated/total))
        choices.sort(key=lambda c: -c.score)
        return choices, rivals

    def _decision(self, query, previous):
        text, inherited, reason = _prepare(query, previous)
        if reason:
            return [], inherited, reason
        # Unrecognised product names should not collapse to general words like
        # "model" or "export". Only the manual and the bundled examples count.
        if any(len(t) >= 4 and t.startswith("@") and t[1:].isalpha() and t not in self._postings
               for t in _terms(text)):
            return [], inherited, "unknown_token"
        choices, rival = self._candidates(text)
        if not choices:
            return [], inherited, "no_overlap"
        best = choices[0]
        if best.id in _PROTECTED:
            return [], inherited, "policy"
        runner_up = choices[1].score if len(choices) > 1 else 0.0
        label, body, _, coverage, support = best.features
        if rival >= max(0.30, best.nearest + 0.045, 0.72 * coverage):
            reason = "background"
        elif best.evidence and all(t in _GENERIC for t in best.evidence) and best.nearest < 0.5:
            reason = "generic_only"
        elif best.units < 2 or (not best.pairs and best.units < 4):
            reason = "too_few_terms"
        elif max(body, label) < 0.05 and (best.repeated < 0.08 or best.nearest < 0.42):
            reason = "no_anchor"
        elif best.score < 0.23 or coverage < 0.32 or support < 0.18:
            reason = "weak"
        elif best.score - runner_up < max(0.065, best.score * 0.21):
            reason = "ambiguous"
        return choices, inherited, reason

    def rank(self, query, previous=""):
        """A single supported (card_id, score) or []. Scores are not probabilities."""
        choices, _, reason = self._decision(query, previous)
        return [] if reason else [(choices[0].id, choices[0].score)]

    def explain(self, query, previous=""):
        """Expose only matched handbook fragments, never the user text or training sentences."""
        choices, inherited, reason = self._decision(query, previous)
        leaders = [{"id": c.id, "score": round(c.score, 6), "evidence": list(c.evidence),
                    "nearest_example": round(c.nearest, 6), "repeated": round(c.repeated, 6),
                    "features": {k: round(v, 6) for k, v in zip(FEATURES, c.features)}}
                   for c in choices[:3] if c.id not in _PROTECTED]
        return {"accepted": not reason, "reason": reason or "supported",
                "inherited": inherited, "leaders": leaders}

    def fuse(self, original_cards, query, previous="", *, limit=3):
        """A conservative residual vote. Preserve original order on disagreement or refusal."""
        original = list(original_cards)[:max(0, min(3, limit))]
        if limit <= 0 or any(_field(doc, "id") in _PROTECTED for doc in original):
            return original
        choices, _, reason = self._decision(query, previous)
        if reason:
            return original
        best = choices[0]
        if not original:
            return [self.docs[best.id]]
        first = _field(original[0], "id")
        if first == best.id:
            return original
        previous_score = next((c.score for c in choices if c.id == first), 0)
        if best.score < 0.36 or best.score - previous_score < 0.14:
            return original
        rest = [doc for doc in original if _field(doc, "id") != best.id]
        return [self.docs[best.id], *rest][:min(3, limit)]
