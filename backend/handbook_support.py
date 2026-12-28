"""Check specific information needs against one already selected public passage.

This is a veto, not a ranker or a permission check. There is no index, I/O,
history, model call or fallback. A True result only means no detected gap.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Protocol


class _Card(Protocol):
    id: str
    title: str
    text: str
    tags: str


def _normal(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).casefold()
    # Do not join two product names into an undocumented identifier.
    text = re.sub(r"(?<=[a-z])\s+(?=[a-z])", "、", text)
    return re.sub(r"\s+", "", text).replace("三维", "3d").replace("栱", "拱")


# Only missing subjects can be inherited. Never replace a new question with
# the previous one, in particular when the follow-up asks for a new quantity.
_ELLIPSIS = re.compile(
    r"(?:那|这|它|还|呢|呀|啊|吗|么|具体|到底|又|也|有|能|可[以否]|是|要|得|为|支持|"
    r"上限|下限|限制|最多|最少|最低|最高|最大|最小|一次|多少|多大|多久|几|[?!。,]){1,18}")
_CEILING = re.compile(
    r"上限|下限|限额|限度|阈值|封顶|至多|至少|最多|最少|顶多|最大|最小|最低|最高(?!处|点|那|的|位)|"
    r"(?:输入|可选|数值|取值|设定|允许)范围|默认(?:值|多少)|限制在")
# Bound number runs and avoid rescanning each suffix of a long input.
_ZH = "零〇一二两三四五六七八九十百千万亿"
_FIGURE = rf"(?:(?<!\d)\d{{1,12}}(?:\.\d{{1,8}})?|(?<![{_ZH}])[{_ZH}]{{1,12}})"
_ASK = r"(?:多少|几|多大|多高|多长|上限|下限|限额|限制|最大|最小|最高|最低|最多|最少|要求)"
_MONEY = r"元|块钱|美元|人民币|点数|积分|额度|费用|钱|预算|开销|价格|经费|花费|支出|收费|工价|工钱|造价"
_STORAGE = r"(?:[kmgt]i?b|[兆千吉]字节|字节|兆|个?[mg](?![a-z]))"
_FILE = re.compile(r"相片|照片|图片|原图|图像|截图|文件|附件|上传|导入|下载|导出|体积|glb|贴图|[传存]图|模型")
_SIZE = re.compile(r"文件大小|体积|大小限制|大小上限|多大|尺寸限制|字节数")
_FORMAT = re.compile(r"格式|扩展名|后缀|文件类型|文件种类")
_MEDIA = re.compile(r"截图|截屏|视角图|截.{0,4}图")
_FORMAT_EVIDENCE = re.compile(
    r"格式[是为有]|(?:支持|可选|导[入出]|另存[为成]|打印为|须为|拖入|下载|提供).{0,14}[a-z]{2,}|"
    r"\.[a-z]{2,6}(?![a-z])")
_PRICE = re.compile(
    rf"(?:多少|几[个十百千]?).{{0,4}}(?:{_MONEY})|(?:{_MONEY}).{{0,5}}(?:多少|几块|怎么算|如何算)|"
    rf"{_FIGURE}(?:元|块钱|美元|积分)|多贵|啥价|报价|单价|定价|价目|(?:收|计)费(?:标准|方式)|"
    r"(?:怎么|如何)(?:收|计)费|按.{1,5}(?:收|计)费")
_RATE = re.compile(r"(?:每|按|/)(?:一|个)?(秒|分钟|小时|天|日|周|月|年|平方米|平米|立方米)")
_RESPONSIBILITY = re.compile(r"多少.{0,4}(?:谁|由|是|靠).{0,7}(?:算|决定|负责|确定|控制)")
_TIME_BUDGET = re.compile(r"(?:想|打算|计划|准备|抽)(?:花|用|出)?几(?:个)?(?:分钟|小时|天)(?=.+(?:怎么|哪|路线|步骤|顺序|推荐))")
_COST = re.compile(
    r"(?:收费|付费|计费|免费|花钱)的?(?:[吗么不呀呢?]|还是|$)|要钱|花不花钱|是否收费|"
    r"会.{0,5}(?:扣钱|扣费|扣款|花钱|收费|计费|消耗额度)|需要付费")
_COST_EVIDENCE = re.compile(r"收费|付费|计费|费用|免费|扣费|结算|消耗额度|\d+元")
_TIME = re.compile(
    r"多久|多长时间|多长工期|(?:时长|耗时|工期|有效期|用时|时限|期限).{0,5}(?:多少|多长|上限|下限)|"
    r"(?:多少|几)(?:个)?(?:毫秒|秒钟?|分钟|小时|钟头|天|周|个月|年)(?!前)|(?:有效|超时|过期|保留|保存|等待).{0,4}时长|"
    rf"{_FIGURE}(?:个)?(?:毫秒|秒|分钟|小时|天|周|个月|年)(?:以?内|够|行吗|可以吗|才能|就|到期|过期|超时|失效)")
_PERIOD = re.compile(rf"{_FIGURE}(?:个)?(?:毫秒|秒钟?|分钟|小时|钟头|天|周|个月|年)|永久|无限期|长期有效")
_LENGTH = re.compile(
    r"(?:多少|几)(?:(?:毫|厘|分|千)?米|[宋营造市英]{0,2}[尺寸])|多(?:宽|深|厚|粗|远|陡)|(?:尺寸|距离|厚度|坡度|角度|长度|高度|宽度|"
    r"间距|比例|高差|直径|面积|偏差|公差|误差|承重|荷载).{0,5}(?:多少|上限|最[大小]|规定值|标准值)|"
    r"(?:尺寸|间距|坡度|角度|厚度|宽度|直径|面积|长宽|总宽)(?:标准|要求|限制)|(?:几|多少)度|"
    r"(?:标准|规定|法定|固定).{0,5}(?:比[例值]|宽度|坡度|间距|长度|厚度|尺寸)")
_MEASURED = re.compile(rf"{_FIGURE}(?:[毫厘分千平立]?米|平方米|[cmk]?m(?![a-z])|度|°|%|千克|公斤|吨|[:比]\d)")
_PHYSICAL_LIMIT = re.compile(
    rf"{_FIGURE}(?:[毫厘分千]?米|平方米|[cmk]m(?![a-z])|度|°|千克|公斤|吨)|"
    rf"{_FIGURE}:(?=\d)")
_TEST_VALUE = re.compile(r"超过|低于|达到|足够|够不够|以上|以下|以内|允许|规定|要求|能填|可以填|行不行|可以吗|能否")
_LIMITATION = re.compile(r"不能.{0,12}(?:推|量|换算|确定)|无法.{0,8}(?:确定|测量)|留待实测|不足以")
_INFER = re.compile(r"能否|能不能|可以|能.{0,6}(?:算|测|推|判断|知道|看出)|仅凭|只看|(?:按|根据).{0,4}(?:图|照片)|量.{0,3}靠谱")

# A number with the wrong dimension supplies no evidence. The interrogative
# and the answer cue are kept together to make additional units auditable.
_QUANTITIES = tuple((re.compile(q), re.compile(a)) for q, a in (
    (rf"(?:{_FIGURE}|几|多少)(?:个)?{_STORAGE}", rf"{_FIGURE}{_STORAGE}"),
    (rf"(?:{_ASK}|{_FIGURE})万?像素|像素(?!框).{{0,6}}{_ASK}|分辨率.{{0,5}}{_ASK}|(?<!\d)\d{{1,3}}k(?![a-z])",
     rf"{_FIGURE}(?:万?像素|k(?![a-z])|[x×]\d+)"),
    (rf"(?:宽高|高宽|长边|短边|边长|纵横比|宽高比|长宽比).{{0,6}}{_ASK}|{_ASK}(?:长边|短边|边长)|"
     r"(?:设为|锁|输出|保持|调整|导出|指定|要求).{0,8}\d{2,6}(?:[x×]|乘以?)\d{2,6}",
     rf"{_FIGURE}(?:[×x:比]\d+|px)|(?:长边|短边|宽度|高度).{{0,6}}{_FIGURE}像素"),
    (rf"(?:{_ASK}|{_FIGURE})(?:帧|fps|hz)|(?:帧率|刷新率).{{0,5}}{_ASK}", rf"{_FIGURE}(?:帧|fps|hz)"),
    (rf"(?:{_ASK}|{_FIGURE})(?:个)?(?:字数?|字符|tokens?(?![a-z]))(?!节|怎么|的意思|指什么)", rf"{_FIGURE}(?:个)?(?:字(?!节)|字符|tokens?)"),
    (r"(?:几|多少)分(?:算|为|及格|合格|才|以上|以下|起)|(?:分值|评分|分数|质量分|自检).{0,8}(?:几分|多少|门槛|阈值|满分)",
     rf"{_FIGURE}(?:分(?!钟)|%)"),
    (rf"多少[%]|百分之几|(?:百分比|准确率|正确率|成功率|置信度|精确率|压缩率|误差率).{{0,5}}{_ASK}",
     rf"{_FIGURE}%|百分之{_FIGURE}"),
))
_COUNT = re.compile(
    r"(?<![哪第\d])(?:几|多少|[2-9]|[1-9]\d{1,11}|[二两三四五六七八九十百千]{1,12})"
    r"(张|条|份|轮|次|台|位|组|页|件|幅|个(?!月|字|兆|小时|钟头|[mg]))")
_COUNT_CONTEXT = re.compile(r"上限|下限|最多|最少|顶多|至多|一[次批共]|支持|同时(?!期|代|拍)|限[制额]|能[发传放建存开设]|允许|重试")
_BOUND = re.compile(
    rf"(?<!第){_FIGURE}(?:张|条|份|次|分钟|天|秒|个|帧|元|%|万?像素|{_STORAGE})|"
    r"(?:上限|最多|至少|至多|不超过).{0,5}\d+|\d+(?:\.\d+)?以上|无限制|不限|无上限")

# Count the requested objects, not the number of items mentioned by accident.
_OBJECTS = tuple(map(re.compile, (
    r"照片|原图|图片|图像|相片", r"选区|区域|矩形框|框选", r"消息|会话|聊天|历史对话",
    r"观察点|热点", r"版本", r"任务|工单", r"项目", r"用户|客户端|设备", r"构件",
)))


def _count_supported(q: str, body: str) -> bool:
    if re.search(r"(?:图|照片|图片|画面|相片).{0,10}(?:有几|几|多少)[棵株座面扇栋根]", q):
        return False  # 本地回答不读取用户的照片。
    # “一个有几条脊”询问总数，“剩下几条意见”只是指代，不把后者读成数量上限。
    for match in re.finditer(r"(?:共|各有|算|为|剩|能[建传存开设放]|限|分成)(?:几|多少)(条|次|根|座|种|层|张|件|段|铺作|开间)", q):
        if not re.search(_FIGURE + match.group(1), body):
            return False
    if "多少" in q:
        for target in _OBJECTS:
            if re.search(r"多少(?:" + target.pattern + ")", q) and not re.search(
                    _FIGURE + r".{0,3}(?:" + target.pattern + ")", body):
                return False
    for hit in _COUNT.finditer(q):
        if not _COUNT_CONTEXT.search(q[max(0, hit.start()-12):hit.end()+5]) and not q[hit.start():].startswith("多少"):
            continue
        unit = hit.group(1)
        # “单张不超过 …” states a per-file bound, not a batch size.
        counts = list(re.finditer(_FIGURE + unit, body))
        if not counts:
            return False
        target = next((p for p in _OBJECTS if p.search(q[hit.end():hit.end()+7])), None)
        if target and not any(target.search(body[max(0, c.start()-5):c.end()+8]) for c in counts):
            return False
    return True


# Product and file names are open-ended. Match whole Latin identifiers and
# documented aliases. A tag alone (e.g. a search synonym) is never proof.
_LATIN = re.compile(r"[a-z]+(?:\.[a-z]+)*")
_GENERIC = frozenset("ai api key apikey app agent mcp rgb v os s d k kb mb gb mib gib m g fps hz".split())
_ALIASES = {"jpeg": "jpg", "node.js": "node", "md": "markdown", "android": "安卓", "win": "windows", "token": "令牌"}
_DEVICE = re.compile(r"安卓|苹果|鸿蒙|麒麟")
_PLATFORM = re.compile(r"windows|安卓|macos|ios|linux|操作系统|鸿蒙|android")
_COMPAT = re.compile(
    r"兼容|适配|支持|能否用|可以用|能[不否]?能?(?:[装跑导传读发用下]|打开|安装|运行)|"
    r"导[入出成]|上传|转成|转为|存成|存为|客户端|安装包|系统要求|文件类型|格式|后缀|扩展名")
_RELEASE = re.compile(
    r"(?:最低|最小|至少|什么|哪个|多新|兼容|需要|要求|支持|推荐|用哪|装哪).{0,8}(?:版本|几版)|"
    r"版本(?:有?要求|限制|上限|下限|号是多少|最低|至少|多少|是几|兼容)|几\.?[x版]|装到几|用哪代|多新的?[a-z]+|"
    r"(?:(?<![a-z])[a-z]{2,48}|安卓|鸿蒙|苹果)(?:v)?\d+(?:\.\d+)*(?![\da-z])")
_SOFTWARE = re.compile(r"[a-z]{2,}(?:\.[a-z]+)*|安卓|鸿蒙|苹果")
_DOCUMENTED_VERSION = re.compile(r"(?<![a-z])([a-z]{2,}(?:\.[a-z]+)*|版本|安卓|鸿蒙|苹果)(?:版本|v)?\d+")
_SPECIAL = re.compile(
    r"资质|资格证|许可证|强制性?标准|行业标准|国家标准|国标|条文原文|条款原文|法规|法律效力|"
    r"耐火等级|抗震等级|安全等级|防护等级|评定标准|验收标准|施工规范|定额|配方|配比|色号|色值|"
    r"型号|硬件|配置要求|最低配置|处理器|内存|显存|显卡|(?<!色)带宽(?!度)|硬盘|磁盘空间|"
    r"并发|吞吐量|面数|顶点数|三角面|压缩比|色深|码率|采样率|分片大小|保留期限|"
    r"自定义|自动合并|自动同步|(?:标准|规定)(?:次序|排序|顺序|排列)|编码方式|批量|默认路径|"
    r"著作权|版权|商用|商业用途|授权协议|(?:添加|加上?|去除)水印|专利|隐私条款")


def _names(q: str) -> set[str]:
    return {_ALIASES.get(n, n) for n in _LATIN.findall(q) if n not in _GENERIC}


def _technical(q: str, body: str) -> bool:
    proof = body
    if _MEDIA.search(q) or ("图片" in q and _MEDIA.search(body)):
        proof = "。".join(s for s in re.split(r"[。!?；;]", body) if _MEDIA.search(s))
    if _FORMAT.search(q) and not _FORMAT_EVIDENCE.search(proof):
        return False
    compat = _COMPAT.search(q)
    if compat or _FORMAT.search(q) or re.search(r"\.[a-z]{2,}|(?<![a-z])[a-z]{2,48}(?:行|可以|呢|版|端|系统)", q):
        known = _names(proof)
        if "blender源文件" in proof:
            known.add("blend")
        known.update(n for n in ("安卓", "令牌") if n in proof)
        # 编程语言可能只是导出数据的下游用途，并非请求支持的文件格式。
        names = _names(re.sub(r"[a-z]+(?:脚本|程序)(?=统计|处理|解析|读取|整理|分析)", "", q))
        if names - known:
            return False
    # 导出证据不能证明可以回传、还原或导入，反向同理。复拍单另有“选择 JSON”说明。
    if re.search(r"导入|恢复成|还原为|还原成", q) and not re.search(r"导入|选择json|拖入|读取|还原|恢复", body):
        return False
    if re.search(r"(?:导出|下载)(?!来|的|后|完|过)", q) and not re.search(r"导出|下载|另存|提供|保存", body):
        return False
    if re.search(r"找回|恢复|导出|导入|下载|备份|同步|删除", q):
        # 两个对象都有“记录”或“文件”，不能据此交换操作指引。
        for topic in (r"会话|对话|聊天记录", r"复拍单|交接副本"):
            if re.search(topic, q) and not re.search(topic, body):
                return False
    if re.search(r"聊天记录|对话|会话", q) and re.search(r"找回|恢复|下载", q):
        if not re.search(r"找回|恢复|下载", body):
            return False
    if compat and any(d not in proof for d in _DEVICE.findall(q)):
        return False
    if re.search(r"(?:兼容|支持|适配|什么|哪些|什么样的|要求).{0,4}系统|系统要求", q) and not _PLATFORM.search(proof):
        return False
    if re.search(r"(?:多高|什么|怎么样|推荐)的?(?:电脑)?配置", q) and not re.search(r"内存|显卡|处理器|硬件", proof):
        return False
    release = re.sub(r"sha-?\d+|(?:windows|安卓)(?:系统)?(?:源码|桌面|独立)版", "", q)
    if _RELEASE.search(release):
        names = {_ALIASES.get(n, n) for n in _SOFTWARE.findall(release) if n not in _GENERIC}
        versions = {_ALIASES.get(n, n) for n in _DOCUMENTED_VERSION.findall(proof)}
        if not versions or names - versions:
            return False
    if re.search(r"(?:下一|第二|又一|再次).{0,12}(?:第几天|什么时候|何时|哪天)", q):
        if not re.search(r"下[一次]|第二|再次|每隔|周期", body):
            return False
    return all(term in proof for term in _SPECIAL.findall(q))


def allow(query: str, previous: str, card: _Card) -> bool:
    """Return False if the selected passage lacks a requested concrete detail.

    The caller owns relevance, authorisation and all resulting behaviour.
    Only the selected card's body can substantiate details.
    """
    if not isinstance(query, str) or not query.strip() or not getattr(card, "text", ""):
        return False
    if card.id in {"desk.scope", "manual.stop", "manual.revoke"}:
        return True  # Never displace a safety or withdrawal instruction.
    if len(query) > 512:
        return False
    q = _normal(query)
    if _ELLIPSIS.fullmatch(q) and isinstance(previous, str) and 0 < len(previous) <= 512:
        q = _normal(previous) + "。" + q
    body = _normal(card.text)
    if not _technical(q, body):
        return False
    if any(ask.search(q) and not evidence.search(body) for ask, evidence in _QUANTITIES):
        return False
    if _FILE.search(q) and _SIZE.search(q) and not re.search(rf"{_FIGURE}(?:{_STORAGE}|万?像素|[×x]\d+)", body):
        return False
    if _PRICE.search(q) and not (_RESPONSIBILITY.search(q) and re.search(r"计算|决定|控制", body)):
        if not re.search(rf"{_FIGURE}(?:元|块钱|美元|人民币|积分|点数|额度)", body):
            return False
        if set(_RATE.findall(q)) - set(_RATE.findall(body)):
            return False
        if "应急" in q or "预留金" in q:
            if not re.search(rf"(?:预留|应急)[^。,.，]{{0,8}}{_FIGURE}(?:元|%)", body):
                return False
    if _COST.search(q) and not _COST_EVIDENCE.search(body):
        return False
    if _TIME.search(_TIME_BUDGET.sub("", q)) and not _PERIOD.search(body):
        if not ((re.search(r"限定|设置|控制|指定", q) and "有效期" in body and not _CEILING.search(q))
                or (re.search(r"(?:对比|比较|比比).{0,5}多少天", q) and "对比" in body and "天数" in body)):
            return False
    if (_LENGTH.search(q) or (_PHYSICAL_LIMIT.search(q) and _TEST_VALUE.search(q))) and not _MEASURED.search(body):
        if not (_INFER.search(q) and _LIMITATION.search(body)):
            return False
    if _CEILING.search(q) and not _BOUND.search(body):
        return False
    return _count_supported(q, body)
