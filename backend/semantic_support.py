"""用正文中相互独立的概念辨别同题材的不同意图。只缓存随包原文。"""
from collections import Counter, defaultdict
from functools import lru_cache
import re

from backend import answer_support as support, fact_requirements as facts
from backend import grounded_answer as ground, handbook, handbook_focus as focus, handbook_support as guard
from backend import lingling_knowledge as kb


# 两端使用相同的概念。卡号、标签、问题或上轮描述都不能替代正文。
_SENSES = tuple(re.compile(x) for x in (
    r"成因|起因|原因|诱因|缘故|怎么(?:回事|发生|引起|造成|导致|形成|来的)|因何",
    r"受损|破损|损伤|损坏|破裂|裂[纹缝痕]|开裂|坏[没了掉]|有没有坏|病害|腐[朽烂]|烂没烂",
    r"内部|隐蔽|里[面头]|看不[见到]的部位",
    r"照片|相片|图[上里]|[这那看凭张]图|拍[了得下过到]|外观",
    r"会勘报告|会勘结果|鉴定|[下写]结论",
    r"亲眼|实地|现场|所见|当场",
    r"引用|文献|[旧老]资料|书上|查[来得]|抄[到来]",
    r"来源|出处|出自",
    r"写记录|记录|留档|笔记",
    r"俯视|俯瞰|[从由]上(?:面|边|头|往下|向下)|[往向]下看",
    r"柱头|柱顶", r"额枋|阑额",
    r"榫", r"卯", r"凸[出起]|突[出起]", r"孔槽|凹槽|凹[进下]", r"木头|木料|木件|木构",
    r"错框|错位置|(?:圈|框)(?:错|偏|歪)|框.{0,3}不对",
    r"选区|[圈框][选错歪偏住]|画框|原框|旧框|[改挪]框",
    r"纠正|挪正|挪[动一]|改正|修正|更正|重[新画][圈框]",
    r"版本|存.{0,2}版|旧框|原[来先]的[框圈]",
    r"推测|假设|想象|臆想|猜测|靠猜", r"修复|修缮", r"保护", r"资料|文献",
    r"天气|雨丝|飘雨|飘雪|雨滴|飞雪", r"静帧|静止|静态(?:图|画)|不[会再]?动|卡住",
    r"灵灵|角色", r"隐藏|藏[起好]|不显示|藏在", r"重新显示|恢复默认|叫[回出]|找回",
    r"智能问答|问答|聊天|对话", r"文字(?:服务|模型|会商)", r"消息|会话",
    r"取景|摄像头|相机", r"录入|上传|导入|拖入", r"选区预览|裁剪|小图",
    r"曝光|过曝|太亮|太暗", r"分值|分数|评分|打分",
    r"看图员|初审", r"复核员|复审", r"盲读", r"复拍单|交接副本",
    r"机位|拍照位置|站位", r"相邻|周边|旁边", r"同一(?:处|块|位置|部位)|对不上|对得上",
    r"无法确认|分不[出清]|不确定|对不上|没把握", r"合并|并[到入]",
))
_SHIFT = re.compile(r"另问|换个(?:问题|话题)|再问|不谈|说回|回到|换(?:成|到)|改问|转到")
_REFERENCE = re.compile(r"^(?:那|它|这样|这时|如果|这[一份次步个项]|要是|怎么|还能|为什么|只|先|有没有|能不能)")
_DETAIL = re.compile(r"哪一?条|第几条")
_ACTION = re.compile(r"几天|多少钱|多少[天元]|花多久|工期|基础[价费用]|条件|前提|先[做要]|单算|只算|单列")
_EXTRA = re.compile(r"优先|待确认|方案|追加|加价|价格变化|多[花付掏用扣]|涨价|多几天|增加|拖几天|第[八8]天|预留金|结算|剩余|验收|总[额计共]|一共|合计")
_OMIT = re.compile(r"(?:别算|不算|不包括|不计入|不考虑|除去|暂不)[^,。;!?]*")


def _concepts(text):
    return {i for i, pat in enumerate(_SENSES) if pat.search(text)}


@lru_cache(maxsize=1)
def _index():
    counts = defaultdict(list)
    for d in handbook.intent_index().docs.values():
        for term in sorted(_concepts(ground.normal(d.text))):
            counts[term].append(d.id)
    return dict(counts)


def _best(q, prior, current):
    votes, hits = Counter(), defaultdict(set)
    index = _index()
    fresh = _concepts(q)
    for term in sorted(fresh | _concepts(prior)):
        docs = index.get(term, ())
        for key in docs:
            votes[key] += (1 if term in fresh else .55) / len(docs) ** .5
            hits[key].add(term)
    if not votes:
        return None
    key, score = votes.most_common(1)[0]
    runner = max((n for name, n in votes.items() if name != key), default=0)
    if (key == current or key in focus._PROTECTED - {"desk.scope", "lingling.privacy"}
            or not (hits[key] - hits[current]) & fresh or len(hits[key]) < 2 or score < 1.20
            or score - runner < .32 or score - votes[current] < .53):
        return None
    if not current and key not in {"desk.scope", "lingling.privacy"} and (score < 1.6 or len(hits[key]) < 3):
        return None
    return handbook.intent_index().docs[key]


def _action(q, prior):
    """按行动本身检索费用与条件。已完成的前置行动不是后续行动的名称。"""
    if not _ACTION.search(q) or _EXTRA.search(q) or support._PHYSICAL.search(q) or support._LIVE.search(q):
        return None
    request = _OMIT.sub("", q)
    request = re.sub(r"临时.{0,4}[挡遮].{0,3}雨|[挡遮].{0,2}雨|防雨|遮护", "临时防护", request)
    request = re.sub(r"查清(?:了|楚)?(?:局部|范围)|查勘|调查", "局部调查", request)
    request = re.sub(r"留[着下].{0,6}修", "保留修补", request)
    if re.search(r"想|打算|要选", request):
        request = re.split(r"想|打算|要选", request)[-1]
    for text in (request, prior):
        acts = [name for name, pat in ground.ACTIONS if pat.search(text)]
        if len(acts) == 1:
            return next((d for d in handbook.intent_index().docs.values()
                         if d.title == acts[0] and f"「{d.title}」的基础费用" in d.text), None)
        if acts and (not re.search(r"条件|前提", request) or re.search(r"想|打算|要选", q)):
            break
    return None


def missing(q, text):
    """检查用户明问的参数或操作是否有直接说明。"""
    for word in re.findall(r"(?:含水|成功|失败|正确|误判|识别|召回|压缩|准确)率|系数|公式|算法|阈值|权重|权值|脚注|统计表|"
                           r"退款|退费|退回额度|赔偿|奖励|转账|返还|累计|通知|邮件|提醒|推送|批改|采购", q):
        if word not in text:
            return word
    for mode in re.finditer(r"(自动|一键|批量|定时|实时)([^,。;?!]{2,15})", q):
        operation = re.sub(r"^(?:替[我你]|给|算[作我]|帮[我你])", "", mode[2])
        if operation[:2] not in text and not ("下单" in operation and "创建任务" in text):
            return mode[0]
    return ""


def select(query, previous, cards):
    q = ground.normal(query)
    current = cards[0].id if cards else ""
    if (not q or len(query) > 200 or facts.protected(query, current) or focus._risk(query)
            or support._UNRELATED.search(q) or handbook._UNRELATED.search(q)):
        return cards
    parts = _SHIFT.split(q)
    prior = "" if len(parts) > 1 or len(previous) > 200 or focus._risk(previous) else ground.normal(previous)
    if not (_REFERENCE.search(q) or focus._REFERENCE.search(q) or focus._prior(q, prior)):
        prior = ""
    active = parts[-1]
    other = (_action(active, prior) if current.startswith("tingyu.") else _best(active, prior, current))
    if _DETAIL.search(q) and "宪章" in q + prior and not cards and not re.search(r"原文|逐字|全文|原句|原版", q):
        words = set(focus._anchors(q)) - {"宪章", "尼斯"}
        matches = [d for d in handbook.intent_index().docs.values()
                   if re.search("第[0-9、 ]+条", d.text) and len(words & set(focus._anchors(d.text))) >= 2]
        if len(matches) == 1:
            other = matches[0]
    if other and (other.id != "desk.scope" or re.search(r"损伤|受损|破损|损坏|破裂|开裂|裂[纹缝痕]|[坏烂]|隐蔽|成因", active)):
        if (guard.allow(query, previous, other) and ground.investigate(query, previous, other.text).allowed
                and not facts.missing(query, other.text) and not focus.missing(query, prior, other.text)):
            cards = [other]
    if cards and cards[0].id not in focus._PROTECTED and missing(q, ground.normal(cards[0].text)):
        return []
    return cards
