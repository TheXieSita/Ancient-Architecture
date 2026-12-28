"""仅在已有非策略引文上重排，再核实明确要求的操作及宾语。"""
from __future__ import annotations

from collections import Counter, defaultdict
from functools import lru_cache
import re

from . import answer_basis as basis, answer_support as support, grounded_answer as ground
from . import handbook, handbook_support, lingling_knowledge as kb, lingling_phrase as phrases

_PROTECTED = phrases._PROTECTED | support._KEEP | kb._PERMISSION_CARDS
_REFERENCE = re.compile(
    r"(?:[这那][个份项张条样次步块]|该|此|前面|上[次轮]|原来|刚才|先前|之前|刚刚|接着|后来|它|其中|另一|剩下|其余|别的|以后|这次)")
_CHANGE = re.compile(r"另问|换个|另外问|无关|重新问|回到|别提|不谈|先不说|再问")
_COMMON = re.compile(
    r"什么|多少|有啥|怎么|怎样|如何|能否|是不是|是否|还是|有无|有没有|请问|可以|"
    r"需要|老师|同学|时候|听雨书院|古建修缮局|工作台|东西|地方|建议|具体|各自|原来|之前|以前|"
    r"一[张个份条块点下种次]|那个|这个|这些|那些|先前|另外|已经|原先|然后|告诉|"
    r"直接|自己|一共|一起|只有|里面|部分|个人|几个|哪[个种项]|宋式|大概|"
    r"[的了么吗呢我你它他她还里和但又都让或再把给要想来去到跟怎样为着就会能个这那哪最上时是先前后在也说中得一两次条]")
_TOKENS = re.compile(r'[a-z]+[0-9]*|[\u3400-\u9fff]+')
# 两端均做口语归一。只用于排序，不能单独证明某项功能存在。
_GROUPS = (
    ("复拍", r"补拍|复拍|补图|重拍|重照|重新拍|再拍|又拍"),
    ("选区", r"选区|圈选|圈[出过的住上好]|框[选住好出上]|画框|拉框|矩形框|裁剪"),
    ("查找", r"回查|查找|找回|查回|检索"),
    ("没有", r"没[装有给配]|不需要|无需|没有|暂时不|不跑"),
    ("合并", r"合并|合[在进到]|并[到入进]"),
    ("存疑", r"不确定|拿不准|无法确认|不能确认|分不准|分不清|看不清"),
    ("分期", r"定期|[今明后往每历]年|不同(?:时期|时段|年份)|每[月季]|长期|持续"),
    ("支承", r"支承|承托|支撑|托住|托着|托起|承接"),
    ("对比", r"比[较对]|对比|对照|比(?=[？。?])"),
    ("保存", r"保存|另存|存[到下着好个一]|留存|存放"),
    ("导出", r"导出|下载"),
    ("实测", r"实际测量|测量|实测"),
    ("修改", r"修改|编辑|改动|更改"),
    ("核对", r"核对|核实|复核|查证"),
    ("推测", r"猜测|推测|假设|想象"),
    ("修复", r"修缮|修复|修好|修完"),
    ("预览", r"效果图|生成图|模拟图|修复图|预览"),
    ("配置", r"配置|设置|配(?=哪|什么|了)"),
    ("文字", r"文字|文本"),
    ("路径", r"依次|顺序|依序|最后|流程|路线"),
    ("校注", r"人工注明|校注|批注"),
    ("拍照", r"拍照|拍摄|照相"),
    ("影子", r"阴影|投影|影子"),
    ("缝隙", r"接缝|缝隙|开缝"),
    ("端部", r"端部|末端|端头"),
    ("梁端", r"梁头|梁端"),
    ("柱头", r"柱顶|柱头"),
    ("大斗", r"大斗|大木斗|大木座|斗形木座"),
    ("意见", r"结论|判断|意见"),
    ("剩余", r"其余|剩下|剩余|另外|未[再重]?[核查]|没[再重][查核看]"),
    ("同处", r"同一[处块]|同一部位|同一位置|同一个地方|对得?上"),
    ("图片", r"照片|图片|相片"),
    ("原图", r"原图|原片|原始照片"),
    ("教学", r"教学|课堂|演示|讲解"),
    ("服务", r"服务|接口"),
    ("外挑", r"外挑|挑出|往外伸|向外伸"),
    ("三维", r"3d|三维"),
)
_RULE = tuple((re.compile(src), word) for word, src in _GROUPS)
_ACTIONS = frozenset("保存 导出 修改 合并 查找 配置 选区".split())

_CLAUSE = re.compile(r"[。；;！!？?\n]")
_LEAD = re.compile(r"怎么|怎样|如何|支持|在哪|哪里|能否|能|可以|可不|会不会|是否|想|要把|要将|从哪|从这里|允许|有没有|手动|自动")
_AFTER = re.compile(r"^(?:吗|呢|嘛|不|失败|一下|入口|开关|按钮|选项|功能|可以|能|行吗|有吗|怎么|如何|在哪|从哪|哪种|哪类|$)")
_PAST = re.compile(r"^(?:出来的?|好|过|完|了|之后|以后|前|后|时|的|成功|下来|到手)")
# 问法与正文同义表达。否定说明同样能回答能力问题，方向相反的动词不能互证。
_VERBS = (
    ("删除|删掉|清空|清除|清掉|清理|移除", ""),
    ("重命名|改名|修改名称|更名", "编辑.{0,5}标题"),
    ("修改|编辑|更改", "调整|改写|纠正"),
    ("复制|拷贝", "副本"),
    ("还原|恢复|找回", "检索|重新显示|回看"),
    ("备份", "副本|另存"),
    ("合并|合在一起|合进去|并入", ""),
    ("保存|另存|存下|存起来", "保留|留存|下载|导出"),
    ("导入|导回|读入|导进|导到", "选择json|拖入"),
    ("导出|下载", "另存|保存.{0,6}(?:截图|文件)|提供.{0,6}(?:glb|文件|下载)|无需另下"),
    ("上传|上载", "拖入|发给"),
    ("打印", ""),
    ("裁剪|裁切|框选|圈选", "选区|拖出矩形"),
    ("隐藏|藏起", "移开|揭顶"),
    ("同步|互通", "各自保留"),
    ("签名|签章|盖章|签字", "签认|签署"),
    ("循环播放|自动重播|反复播放", "重复播放|连续播放"),
    ("半透明|透明度|透明叠加", "不透明度|透明显示"),
    ("旋转|转动|转[0-9一二三四五六七八九十百]+度", "调整角度|旋转|转动|自由查看"),
    ("重新下载|重下|重传|断点续传", "续传|按需重试"),
    ("缩放|放大|缩小", "放大|缩小|调整大小|缩放|拉近|近看|远近"),
    ("语音朗读|语音播报|朗读", ""),
)
# 缺少可互换说法的操作，要求在正文中直接出现。
_EXACT = ("语音输入|分享|共享|公开发布|群发|转发|解压|压缩|加密|解密|翻转|排序|筛选|过滤|"
          "锁定|解锁|置顶|收藏|标星|撤回|回放|录屏|回滚")
_VERBS += tuple((word, "") for word in _EXACT.split("|"))
_OBJECTS = (
    "(?:对话|聊天|会话)(?:记录|消息|内容)?", "角色|吉祥物|人物", "复拍单|现场复拍记录|交接副本|无图json",
    "质检报告|质量报告", "日志|调用记录|执行记录", "截图|截屏|视角图",
    "决策档案|分支", "数字档案|档案|会勘报告|会勘记录|报告",
    "工单|任务", "草稿", "校注|批注", "选区|裁剪|框选", "照片|相片|原图|原片",
    "预览图|效果图|生成图|修复图|效果预览", "三维文件|3d文件|模型(?:文件)?|glb",
)
_VERB = re.compile("|".join(f"({v})" for v, _ in _VERBS))
_PROOF = tuple(re.compile(v + ("|" + proof if proof else "")) for v, proof in _VERBS)
_NOUN = re.compile("|".join(f"({obj})" for obj in _OBJECTS))
_LINK = re.compile(r"(?:能否?|也|想|怎么|如何|在哪|可[不以否]|手动|自动|单独|直接|一起|是否|再|从哪|会|批量){0,6}")
_MODE = re.compile(r"(自动|一键|远程|定时|后台|批量|永久|跨设备|多选|实时|静默|增量|离线|强制)(?:直接|同时)?$")
_PREFIX = re.compile(r"^(?:当前|现有|这个|这[个份张次项]|全部|我的|本次|一份){0,3}")


def _requests(query, previous):
    for part in re.split(r"[,，。！？;；!?\n]", ground.normal(query)):
        for hit in _VERB.finditer(part):
            left, right = part[:hit.start()][-12:], part[hit.end():]
            if _PAST.match(right) or not (_LEAD.search(left) or _AFTER.match(right) or right.startswith(("到", "成", "为"))):
                continue
            obj = _NOUN.match(_PREFIX.sub("", right))
            if not obj:
                obj = next((n for n in _NOUN.finditer(left) if _LINK.fullmatch(left[n.end():])), None)
            if (not obj and previous and len(part) < 24 and (ground.FOLLOW.search(part) or re.search(r"刚才|之前|原来|上次|那段", part))
                    and not _NOUN.search(part)):
                old = list(_NOUN.finditer(ground.normal(previous)))
                if len({n.lastindex for n in old}) == 1:
                    obj = old[0]
            if hit[0] in {"还原", "找回", "恢复", "修改", "更改", "编辑"} and not obj:
                continue  # 还原外观、恢复原貌等也会使用这些动词。
            mode = _MODE.search(left)
            yield hit[0], _PROOF[hit.lastindex - 1], obj.lastindex if obj else None, mode[1] if mode else ""


def missing(query, previous, body):
    """返回正文缺失的第一个动作或宾语。沿相邻句继承对象，遇到新对象就切换。"""
    text = ground.normal(body)
    for verb, proof, obj, mode in _requests(query, previous):
        if not proof.search(text):
            return verb
        if obj or mode:
            active = set()
            for sentence in _CLAUSE.split(text):
                active = {n.lastindex for n in _NOUN.finditer(sentence)} or active
                if (not obj or obj in active) and mode in sentence and proof.search(sentence):
                    break
            else:
                return mode + verb + "的条件或对象"
    return ""


def _terms(text):
    text = ground.normal(text)
    for _, pattern in ground.SUBJECTS:
        text = pattern.sub(" ", text)
    for pattern, word in _RULE:
        text = pattern.sub(" " + word + " ", text)
    for token in _TOKENS.findall(_COMMON.sub(" ", text)):
        if token.isascii():
            if len(token) > 1:
                yield (token,)
        else:
            yield tuple(token[i:i+2] for i in range(len(token)-1))


@lru_cache(maxsize=1)
def _corpus():
    # 只缓存随包正文的词位，不存用户问题、历史或判断结果。
    hits = defaultdict(set)
    for key, doc in handbook.intent_index().docs.items():
        for grams in _terms(doc.text):
            for term in grams:
                hits[term].add(key)
    return {t: (keys, len(keys) ** -.5) for t, keys in hits.items()}


def _anchors(query):
    """优先保留只在少量正文中出现的词，避免把同一个长词重复计分。"""
    index = _corpus()
    taken = set()
    for group in _terms(query):
        seen = set()
        ranked = ((index[t][1], i) for i, t in enumerate(group) if t in index)
        for _, i in sorted(ranked, reverse=True):
            term = group[i]
            if i in seen or term in taken:
                continue
            seen.update((i-1, i, i+1))
            taken.add(term)
            yield term


def _rank(query, prior):
    index = _corpus()
    scores = Counter()
    matched = defaultdict(set)
    current = tuple(_anchors(query))
    for text, scale in ((current, 1), (_anchors(prior), .6)):
        for term in text:
            if scale < 1 and term in current:
                continue
            keys, weight = index[term]
            for key in keys:
                scores[key] += (weight + .4) * scale * (1.5 if term in _ACTIONS else 1)
                matched[key].add(term)
    return scores, matched, set(current)


def _risk(text):
    raw = kb._normalize(text)
    return bool(ground.RISK.search(raw) or kb._policy(raw) is not None
                or kb._restrict_access(raw) is not None or basis._outside(raw)
                or basis._SENSITIVE.search(raw) or support._ACCESS.search(raw)
                or phrases._RIGHTS.search(raw) or phrases._RISK.search(raw)
                or set(kb._OPERATOR.findall(raw)) - {"ai"})


def _prior(query, previous):
    if not previous or len(previous) > 200 or _CHANGE.search(query) or _risk(previous):
        return ""
    if ground.owners(query) - ground.owners(previous):
        return ""
    return previous if support._context(query, previous) or _REFERENCE.search(query) else ""


def _alternative(query, previous, prior, first):
    """新首卡应有三处独立正文依据，且至少一处由本轮提供。"""
    if first.id.startswith("tingyu."):
        return None  # 保留原有教学预算、实时状态和行动前置条件处理。
    scores, matched, current = _rank(query, prior)
    if not scores:
        return None
    key, score = scores.most_common(1)[0]
    if key == first.id or key in _PROTECTED or key.startswith(("tingyu.", "policy.")):
        return None
    added = matched[key] - matched[first.id]
    runner = max((s for k, s in scores.items() if k != key), default=0)
    if (not current.intersection(added) or len(matched[key]) < max(3, len(matched[first.id])+1)
            or score < 1.6 or score - scores[first.id] < .65 or score - runner < .2):
        return None

    index = handbook.intent_index()
    challenger = index.docs[key]
    if (ground.owners(query) & ground.owners(first.text)) - ground.owners(challenger.text):
        return None
    if not (handbook_support.allow(query, previous, challenger)
            and ground.investigate(query, previous, challenger.text).allowed):
        return None
    # 口语索引只提供歧义保护。已能明确识别原意时，零散字面重叠不能改写它。
    candidates = {c.id: c for c in index._candidates(query + "。" + prior)[0]}
    old, new = candidates.get(first.id), candidates.get(key)
    if not new or new.score < .10 or (old and (old.nearest >= .55 or old.score > new.score + .12)):
        return None
    return challenger


def select(query, previous, cards):
    if (not cards or not query.strip() or len(query) > 200 or cards[0].id in _PROTECTED
            or cards[0].id.startswith("policy.") or _risk(query)):
        return cards
    prior = _prior(query, previous)
    other = _alternative(query, previous, prior, cards[0])
    if other and not missing(query, prior, other.text):
        return [other]
    return [] if missing(query, prior, cards[0].text) else cards
