"""本地回答层。只返回原文，历史问句、候选和分数均限制在当前调用中。"""
from __future__ import annotations

from functools import lru_cache
import re

from . import answer_basis as basis, handbook, handbook_support as support
from . import lingling_knowledge as kb, lingling_phrase as phrases


# 这些分支由权限和安全判断独占，文字相似度不能授予访问权、切换同意方向或覆盖固定说明。
_KEEP = {"manual.stop", "manual.revoke", "desk.scope", "policy.page_control", "policy.project_scope"}
_ACCESS = re.compile(r"授权|令牌|权限|配对|接管|访问权|只读|撤权|凭据|审批|(?:read|photos|token)(?![a-z])")
_REFERENCE = re.compile(
    r"^(?:那|它|这个|这些|这样|其[中余]|接着|接下来|还要|上面|下面|如果|要是|除了|"
    r"第二|之前|原来|刚刚|这[项次条一步块张份]|只算|有一|我来)|(?:它[们能会]|那[一两次条项张份块个]|这一[步项]|刚才)")
_CHANGE = re.compile(r"另外|换个话题|再问|改问|先不说|不谈|回到|顺便问")
_ARTICLE = re.compile(r"(?:第|宪章)([零一二三四五六七八九十\d]{1,3})条")
_ASK_ARTICLE = re.compile(r"(?:第几|哪一?|第多少)条")
_GENERAL = re.compile(r"古建修缮局|威尼斯宪章|听雨书院|听雨轩|工作台|目前|其中|宋式|一[个步份条张次项]|能看清|看不清|不到|当成")
_GOAL = re.compile(r"能否|需要|要求|条件|前提|必须|才[能可]|可不可以|可以|基础|费用|几天|多久|多少|工期|预算")
_TOTAL = re.compile(r"开局|全局|整局|初始|一共|总[共额价数]|剩余|余额|额外|验收|预留|应急|涨价|下雨|降雨")
_DETAIL = re.compile(
    r"上限|下限|限制|最多|至少|支持|兼容|多大|大小|几[兆张件幅]|体积|格式|分辨率|像素|后缀|"
    r"几天|多久|多少钱|要钱|收费|长边|字节|[kmgt]i?b|贴图|纹理|扩展名")
_SUBJECT = re.compile(
    r"照片|原图|相片|图片|选区|模型|建模|glb|导[入出]|截图|会勘|报告|案例|任务|工单|季节|背景|"
    r"展厅|书院|厅堂|古建|桌面|客户端|服务|版本|视频|投影|相机|电脑|设备|程序|调查|防护|屋[顶面]|墙体|修补|替换")
_PHYSICAL = re.compile(r"房屋|真实工程|工程报价|造价|我[家村]|现实|实际修缮|工程量|市场|现场施工")
_LIVE = re.compile(r"(?:剩下?|余下?|已[经用花]|实际|当前|现在|目前).{0,8}(?:多少|几天|几元|几块)")
_LOOKUP = re.compile(r"怎么[看查]|如何[看查]|哪里|在哪|入口|找[到出]|核对|从哪")
_UNRELATED = re.compile(r"(?:写|创作|作).{0,12}(?:首诗|的诗|文案|故事|小说|歌词)|"
                        r"(?:做|拟|写|生成).{0,10}(?:模板|申请书)|人脸|认[出识].{0,6}人|"
                        r"社交媒体|游客隐私|肖像权|升级.{0,8}(?:系统|安卓|硬件)")
_STOP_PAGE = re.compile(r"(?:结束|停止|关闭|取消|退出|中止|叫停|不要再|不想让).{0,8}(?:接管|控制|[本这]页|页面)")
_KEEP_PROJECT = re.compile(r"(?:保留|不撤销|不影响).{0,8}(?:权限|授权)|(?:权限|授权).{0,5}(?:保留|有效|还在|不变)")
_DROP_PROJECT = re.compile(r"(?:撤销|收回|不保留|不留|废除|删除).{0,6}(?:授权|权限)|(?:授权|权限).{0,6}(?:撤销|收回|不保留|不留|废除|删除)")
_READ_ONLY = re.compile(r"(?:只|仅|单独).{0,8}(?:查阅|查看|看|读|查)(?:项目)?(?:档案|资料).{0,8}(?:不[能许给想要]|禁止).{0,4}(?:写|修改|编辑)")
_RELAY = re.compile(r"转给|转发|外发|交给|发给|传给|转交")
_CONFIRM = re.compile(r"同意|确认|批准|审批|许可|点头")


def read_only(query):
    text = kb._normalize(query)
    match = _READ_ONLY.search(text)
    return bool(match and kb._ACCESS.search(text) and not re.search(kb._STOP, text)
                and not kb._DENY.search(text[:match.start()]) and kb._policy(text) is None)


def _follow_stop(raw, previous):
    """只处理明确中止的追问，不从上文推断许可。"""
    if not previous or len(raw) > 32 or kb._DO_NOT_STOP.search(raw) or _CHANGE.search(raw):
        return None
    prior = kb._normalize(previous)
    if (not _ACCESS.search(raw) and
            re.search(r"叫停|我(?:现在)?反悔|(?:不想|别)让它.{0,4}(?:再碰|查看|操作|控制|继续)|让它停下", raw)
            and not re.search(r"(?:不|别|勿).{0,6}(?:叫停|停下|停止)|反悔没|反悔不", raw)):
        if "接管" in prior or kb._PAGE.search(prior) and kb._HANDOFF.search(prior):
            return "manual.stop"
        if kb._OPERATOR.search(prior) and kb._ACCESS.search(prior) and kb._READ.search(prior):
            return "manual.revoke"
    return None


def _single(query, previous, card):
    if not card:
        return []
    if card.id.startswith("tingyu.") and (
            _PHYSICAL.search(query) or _LIVE.search(query) and not _LOOKUP.search(query)):
        return []
    if card.id in _KEEP or support.allow(query, previous, card):
        return [card]
    return []


def _detail(query):
    text = kb._normalize(query)
    return len(text) <= 30 and _DETAIL.search(text) and not (_SUBJECT.search(text) or _CHANGE.search(text))


def _subject(query, previous, earlier):
    """“我要上传照片 → 大小呢 → 格式呢”沿纯属性追问回溯。遇到新主题或权限即停止。"""
    if not previous or not _detail(query):
        return None
    for prior in (previous, *reversed(earlier)):
        if _detail(prior):
            continue
        if len(prior) > 200 or _ACCESS.search(prior) or kb._policy(kb._normalize(prior)) is not None:
            break
        choices = basis.select(prior)
        if choices and choices[0].id not in phrases._PROTECTED:
            return choices[0]
        break
    return None


def _context(query, previous):
    """用上一条用户消息消解指代。保留本轮的新对象、计量单位及行为方向。"""
    if not previous or len(previous) > 200 or len(query) > 100 or _CHANGE.search(query):
        return ""
    text = kb._normalize(query)
    if not (phrases._FOLLOW.fullmatch(text) or support._ELLIPSIS.fullmatch(text)
            or _REFERENCE.search(text) or basis._DEICTIC.search(text)):
        return ""
    prior = kb._normalize(previous)
    if _SUBJECT.search(text) and not set(_SUBJECT.findall(text)).intersection(_SUBJECT.findall(prior)):
        return ""
    if basis._outside(prior) or kb._policy(prior) == "" or kb._DENY.search(prior) and _ACCESS.search(prior):
        return ""
    return previous


# 术语仅做双向文本归一。短语来自公开卡片描述的概念，不为题型指定卡号。
_CONCEPTS = (
    (r"机位|拍照位置|拍照点|站位", "机位"),
    (r"拍糊|虚焦|焦点|聚焦|合焦", "对焦"),
    (r"得分|评分|分数|分值", "分值"),
    (r"修复后|修好后|修完后|修好|修缮后", "修复"),
    (r"看图服务|读图服务|视觉模型", "视觉服务"),
    (r"一整张|整张照片|整张图|整图|完整照片", "全图"),
    (r"圈出|圈[一了]|框出|框好|画框", "框选"),
    (r"核实|核对|复核", "核对"),
    (r"扁额|招牌|牌子|横匾", "匾额"),
    (r"门前台阶|踏道|踏步|台阶", "台阶"),
    (r"同类|隔壁|相邻|旁边", "相邻"),
    (r"原来(?:的)?场地|原来的地方|原位置|旧址", "原址"),
    (r"搬走|搬到|迁到|移走|移到|迁建", "迁移"),
    (r"木头|木料|木构件|木件", "木件"),
    (r"换掉|换下|更换|替换", "替换"),
    (r"削细|削薄|削窄|削瘦|收窄", "削收"),
    (r"檐外|外挑|挑出|往外伸|向外伸", "外挑"),
    (r"大木斗|斗形木座", "大斗"),
    (r"底下|最底|底部", "底部"),
    (r"高台|台明|台基", "台基"),
    (r"水印|水痕|水迹", "水迹"),
    (r"不确定|没法确认|无法确认|分不准|拿不准", "不确定"),
    (r"旧照片|旧照|旧图", "旧图"),
    (r"近照|特写|近景", "近景"),
    (r"周围|周边|附近", "周边"),
    (r"远照|远景|全景", "远景"),
    (r"摄像头|镜头", "镜头"),
    (r"破损|缺损", "缺损"),
    (r"档案|立卷|卷宗", "立卷"),
    (r"对上|对得上|同处|同一部位|同一处", "同处"),
    (r"额度|预算|开销|花费|经费", "费用"),
    (r"修屋面|修房顶|修屋顶|屋顶处理|处理屋顶", "屋面处理"),
    (r"没有|还没|没给|没配|没装|无须|不需要|无需", "没有"),
)
_RULES = tuple((re.compile(source), target) for source, target in _CONCEPTS)


def _words(text):
    text = _GENERAL.sub(" ", phrases._normalize(text))
    for source, target in _RULES:
        text = source.sub(target, text)
    return frozenset(t for t in phrases._terms(text)
                     if (len(t) == 2 or t.startswith("@")) and t not in phrases._GENERIC
                     and not re.search("[能会让那还这吗就着都也几的给条时]", t))


@lru_cache(maxsize=1)
def _bodies():
    # 词越少见，权重越高。标题和别名参与召回，不计作正文中的命中。
    docs = handbook.intent_index().docs
    terms = {key: _words(d.text) for key, d in docs.items()}
    freq = {}
    for words in terms.values():
        for word in words:
            freq[word] = freq.get(word, 0) + 1
    return terms, freq


def _rank(question, original, current=""):
    """综合口语索引、已获首卡与正文信号。分数只用于同一问句内比较。"""
    index = handbook.intent_index()
    choices, negative = index._candidates(question)
    bodies, frequency = _bodies()
    words = _words(question)
    focus = _words(current) if current else words
    action = _GOAL.search(question) and not _TOTAL.search(question)
    ranked = []
    for c in choices:
        if c.id in phrases._PROTECTED:
            continue
        hits = words & bodies[c.id]
        specific = min(3.0, sum((1 if t in focus else .45) / frequency[t] ** .5 for t in sorted(hits)))
        score = c.score + .22 * c.nearest + .09 * specific + .045 * (c.id == original)
        card = index.docs[c.id]
        # 询问某个行动的费用时，行动本身的基础值比总预算、其他行动的前提更具体。
        if action and "基础费用" in card.text:
            if any(kw in question for kw in card.tags.split() if len(kw) >= 3):
                score += .19
            elif len(_words(card.title) & words) >= 2:
                score += .13
        ranked.append((score, c, specific))
    ranked.sort(key=lambda x: -x[0])
    return ranked, negative


def _choose(query, previous, first):
    context = _context(query, previous)
    original = first.id if first else ""
    combined = context + "。" + query if context else query
    ranked, rival = _rank(combined, original, query)
    if not ranked:
        return first
    value, lead, evidence = ranked[0]
    if rival >= max(.36, lead.nearest + .06, .80 * lead.features[3]):
        return None
    nearest = max((c for _, c, _ in ranked), key=lambda c: c.nearest)
    if nearest.nearest > .72 and nearest.nearest >= lead.nearest + .15:
        return handbook.intent_index().docs[nearest.id]
    if lead.id == original:
        return first
    gap = value - ranked[1][0] if len(ranked) > 1 else value
    # 低覆盖、只含“页面/版本/文件”等宽泛词，或近似并列时，保留原检索判断。
    if lead.nearest < .65 and (lead.score < .20 and evidence < 1.4 or gap < .035 or
                               (evidence < .56 and lead.nearest < .35 and gap < .10)
                               or not first and len(lead.evidence) <= 1 and evidence <= 1):
        return first
    return handbook.intent_index().docs[lead.id]


def _charter(query, previous):
    """按正文中的条号解引用，未收录的条号不回落到《宪章》的其他章节。"""
    text = kb._normalize(query)
    numbers = _ARTICLE.findall(text)
    docs = handbook.intent_index().docs.values()
    articles = [d for d in docs if "第" in d.text and re.search(r"第[\d、 ]+条", d.text)]
    if numbers:
        def decimal(n):
            if n.isdecimal():
                return str(int(n))
            parts = n.translate(str.maketrans("零一二三四五六七八九", "0123456789")).partition("十")
            if parts[1]:
                return (parts[0] or "1") + (parts[2] or "0")
            return parts[0]
        wanted = {decimal(a) for a in numbers}
        for card in articles:
            actual = re.search(r"第([\d、 ]+)条", card.text)[1].replace(" ", "").split("、")
            if wanted.issubset(actual):
                return _single(query, previous, card)
        return []
    if _ASK_ARTICLE.search(text):
        words = _words(query)
        hits = [d for d in articles if words & _bodies()[0][d.id]]
        if len(hits) == 1:
            return _single(query, previous, hits[0])
        return []
    return None


def select(query, previous, passages, *, earlier=()):
    """接收 V1 的策略结果。先固定安全方向，最后才核实具体条件。"""
    first = passages[0] if passages else None
    raw = kb._normalize(query)
    if (first and first.id == "manual.revoke" and _STOP_PAGE.search(raw) and _KEEP_PROJECT.search(raw)
            and not kb._DO_NOT_STOP.search(raw) and not _DROP_PROJECT.search(raw) and "全部停止" not in raw):
        return basis._lookup("manual.stop")
    if first and first.id in _KEEP:
        return [first]
    if not query.strip() or len(query) > 512:
        return []
    policy = kb._policy(raw)
    if (len(query) > 200 or policy is not None or handbook._UNRELATED.search(raw)
            or first and first.id in kb._PERMISSION_CARDS):
        return _single(query, previous, first)
    docs = handbook.intent_index().docs
    if _UNRELATED.search(raw):
        return []
    if not first and (stop := _follow_stop(raw, previous)):
        return basis._lookup(stop)
    # 直接询问施工、隐蔽损伤或结构鉴定时保留能力边界。只继承明确的建筑对象。
    if (not _ACCESS.search(raw) and
            (kb._SITE.search(raw) or "模型" in raw or kb._SITE.search(_context(query, previous))) and
            (kb._DANGER.search(raw) or re.search(r"工人|施工图|专业鉴定|隐蔽损伤|开裂原因|加固材料|批准施工|下料", raw))):
        return _single(query, previous, docs.get("desk.scope"))
    # 全图观察未立卷是档案问题。提到助手、读取权限时仍交由原策略处理。
    if (not _ACCESS.search(raw) and not kb._OPERATOR.search(raw)
            and re.search(r"整[张幅图]|全图", raw) and re.search(r"档案|立卷|卷宗", raw)
            and re.search(r"没有|没[找看]|不到|空|不见|查不|搜不", raw)):
        return _single(query, previous, docs.get("archive.report"))
    if first and first.id in phrases._PROTECTED:
        return _single(query, previous, first)
    if not kb._DENY.search(raw) and not kb._NO_CONSENT.search(raw):
        if kb._OPERATOR.search(raw) and _RELAY.search(raw) and _CONFIRM.search(raw):
            return _single(query, previous, docs.get("manual.approve"))
        if (re.search(r"照片|选区|原图|图片", raw) and re.search(r"档案|read", raw)
                and (kb._OPERATOR.search(raw) or _ACCESS.search(raw)) and kb._READ.search(raw)):
            return _single(query, previous, docs.get("manual.scope"))
    if _ACCESS.search(raw) or kb._restrict_access(raw) is not None:
        return _single(query, previous, first)
    if (basis._outside(raw) or first and (
            first.id == "manual.blender" and kb._MISSING.search(raw)
            or first.id == "lingling.rag" and "手册" in raw)):
        return _single(query, previous, first)
    if "宪章" in raw or ("宪章" in previous and _ARTICLE.search(raw)):
        if re.search(r"原文|逐字|全文|原句|原版", raw):
            return []
        if (matches := _charter(query, previous)) is not None:
            return matches
    if (not first and re.search(r"原图|照片|图片|相片|图像", raw)
            and re.search(r"上传|能传|拖入|导入|格式|支持", raw) and _DETAIL.search(raw)):
        return _single(query, previous, docs.get("desk.upload"))
    subject = _subject(query, previous, earlier)
    return _single(query, previous, subject or _choose(query, previous, first))
