"""对照同一条观察的文字依据和结论。只把疑点送人工复核，不从文字推断像素事实。"""
import re
import unicodedata
from dataclasses import dataclass


def compact(text: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text))


# 「图4与图2相比」「图4比原图」后面的描述仍属于新裁剪。
SOURCE = re.compile(r"(?<![比较])(?:图[一二三四1-4]|第[二2]张|补图|新照片|新图|原图|旧图|初图|旧框)(?!相比)")
NEW = {"图4", "图四", "补图", "新照片", "新图"}
ORIGINAL_CROP = {"图2", "图二", "第2张", "第二张"}


def image_parts(text: str, sources=NEW) -> list[str]:
    """按图号隔开新旧陈述，防止把原图的细节拼到补图上。"""
    parts = re.split(f"({SOURCE.pattern})", compact(text))
    return [part for ref, part in zip(parts[1::2], parts[2::2]) if ref in sources]


READING = re.compile(
    r"释读为|(?:题|刻|书|写)(?:写)?[有着为]|(?:字样|文字|汉字|匾文|题字|字迹|字形)(?:是|为|内容)|"
    r"(?:读[成作出为]|辨认为)|[“「『\"][^”」』\"]+[”」』\"]"
)
# No trusted physical calibration is attached to a crop. Match the last digit
# (including a decimal or range endpoint) next to a unit, never a bare number.
# NFKC also converts ５㎜, ㎡, ㎏ and superscript exponents to ordinary text.
PHYSICAL_QUANTITY = re.compile(
    r"[\d零〇一二三四五六七八九十百千万亿两半壹贰叁肆伍陆柒捌玖拾佰仟数几]"
    r"(?:多|余|来|个)?(?:"
    r"(?:平方|立方)?(?:纳米|微米|毫米|厘米|分米|千米|公分|公厘|公尺|公里|英尺|英寸|市尺|市寸|米(?!色)|尺(?!子|规)|寸)"
    r"|平方(?!像素|px)|公顷|亩|毫克|千克|公斤|斤|克|吨|磅"
    r"|(?:nm|[uμ]m|mm|cm|dm|km|m|ft|in|mg|kg|g|t|lbs?)(?![a-z]))"
    r"|(?:毫米|厘米|公分|微米|米|公斤|千克|吨)级"
    r"|(?:长度?|宽度?|厚度?|深度?|高度?|直径|面积|体积|重量|质量)"
    r"\((?:[cmμukn]?m|[km]?g|[毫厘微千]?米|公分|公斤|千克|吨)(?:\^?[23])?\)"
    r"[:=为约达]*[\d零〇一二三四五六七八九十两半]", re.IGNORECASE
)
# A surface pattern or colour is observable even when the substrate is hidden.
MATERIAL_CLAIM = re.compile(
    r"(?:木|铁|铜|钢|石|砖|陶|瓷|金|银|金属|塑料|玻璃|水泥|铝合金)(?:制|质(?!感)|材质)"
    r"|(?:由|采用|选用|为|用|是|系|材质[:为]?)(?:木材|木头|木料|石料|石材|铁|铜|钢|玻璃|红砖|青砖|金属|铝合金|金|银)"
    r"(?=制|做|建|构|雕|砌|而成|所制|的|[,.。;]|$)"
    r"|(?:实木|木材|木料|石材|钢材|花岗岩|大理石|楠木|杉木|松木|青石板|纯金|纯银|黄金|金箔|混凝土|琉璃瓦|木结构)"
    r"(?!色|般|一样|似的|纹|质感)|金属(?:把手|门环|构件)"
)
CAUSE_CLAIM = re.compile(
    r"侵蚀|腐蚀|老化|风化|腐朽|渗漏|渗水|冻融|虫蛀|白蚁啃食|地基(?:不均匀)?沉降"
    r"|(?:病因|成因|原因)(?:是|为|系|在于|来自)|所致|导致|造成|而形成|引起"
)


def photo_issue(text: str, *, defer_material=False) -> str | None:
    """Do not turn a model's own unit, material name or diagnosis into evidence."""
    text = compact(text)
    if PHYSICAL_QUANTITY.search(text):
        return "照片没有核定尺度或称量记录，实物尺寸、面积或质量待核实。"
    if not defer_material and MATERIAL_CLAIM.search(text):
        return "表面外观不能证实材质，待核实。"
    if CAUSE_CLAIM.search(text):
        return "照片只能记录可见现象，病因待核实。"
    return None


UNCLEAR = re.compile(
    r"(?:无法|难以|不能)(?:看[到出见]|找到|观察到|说)|(?:并非|不是)(?:没|未|无|找不到|看不到)|"
    r"看不清|辨不[清出]|不(?:可|能)辨认|(?:无法|难以|不能)(?:看清|分辨|辨|确认|确定|判断|证实)|"
    r"非同一|并非同一|不在(?:该|本|同一)选区|(?:错|移)位明显|"
    r"证据不足|没有足够|不确定|不能排除|不排除|不可见区域|(?:大概|模糊的?)轮廓"
)
TOPICS = {
    "遮挡": r"遮[挡住蔽盖罩]|阻挡|挡住|盖住|覆盖|蒙层|蒙版|掩膜|打码|马赛克|灰色?的?(?:方形?|矩形)?色?块|灰色?的?矩形",
    "裂纹": r"裂[纹缝隙痕口]|开裂|龟裂",
    "缺损": r"缺[损口角失]|残[缺损]|破[损口]",
    "脱落": r"剥[落离]|脱落|掉[漆色]",
    "字形": r"文字|字[形迹样]|[大金汉题]字",
    "斑痕": r"[斑污水]渍|[斑污]痕|[红黑白色]斑|斑点",
    "线条": r"[横竖斜直弧黄白红蓝灰金黑色]线|线[条段]|条纹",
    "轮廓": r"轮廓|边[缘界框]|[竖横]边",
}
FEATURES = {k: re.compile(v) for k, v in TOPICS.items()}
# 「找不到裂缝」和「裂缝已经找不到了」只说明图中未见，不能外推实物状态。
NOT_SEEN = r"(?:(?:找|看|观察|检测)不到|看不出|[没未](?:有|能)?(?:找到|发现|看[到出见]|观察到|检测到))"
NEGATION = re.compile(
    rf"{NOT_SEEN}|不再|并非|未(?:见|有|出现|被|受)|没(?:有|见)|无(?!法)|不(?:见|存在|含|是|被|受)"
)
ABSENT = re.compile(
    rf"^物?(?:已经|已|均|都|仍|并|完全|明显|再)*(?:{NOT_SEEN}|不(?:再|复)?存在|不在了|不复可见|不可见|未见|消失|不见|没有了|不再可见|"
    r"(?:被|遭)?(?:完全|全部|彻底)?(?:移除|去除|移走|清除|撤除|取下))"
)
SPLIT = re.compile(r"[,。;、！？!?]|但是?|然而|而是?|却|仅有|只见|(?:并且|且|和|与)(?=[左右上下][侧方边])")
COUNT = re.compile(r"(?<![第数几\d零〇一二三四五六七八九十百千万两])(\d+|[零〇一二三四五六七八九十百千万两]+)([根道块条列排处个段])")
DIGITS = dict(zip("零一二三四五六七八九两〇", "012345678920"))
COLOR = re.compile(r"([红橙黄绿青蓝紫灰白黑金])(?:色|(?=[底字线斑块]))")
PART = re.compile(r"匾额|[门窗]框|屋脊|台基|斗拱|[梁柱][头脚身]|屋檐")
SIDE = re.compile(r"([左右])(?:边(?!缘)|侧|[上下]角|方)")
VERTICAL = re.compile(r"([上下])(?:侧|方|部|端|角|沿|边|缘)|([顶底])(?:部|端|边|缘)")
OBSERVABLE = re.compile(r"[纹斑线条边角孔痕缝字色亮暗形轮廓影弧]|[点面]状|横排|竖排|[把标卷直]尺|尺子|刻度|像素|[Pp][Xx]")


def locations(clause: str) -> tuple[str, str, str]:
    """分轴记录可定位的单一部位，避免把「与右侧檐角齐平」中的参照物当作主体。"""
    subject = re.split(r"[与和](?=.+(?:齐平|平齐|对齐))", clause)[0]
    parts = set(PART.findall(subject.replace("牌匾", "匾额").replace("斗栱", "斗拱")))
    sides = set(SIDE.findall(subject))
    heights = {axis or {"顶": "上", "底": "下"}[end] for axis, end in VERTICAL.findall(subject)}
    return tuple(values.pop() if len(values) == 1 else "" for values in (parts, sides, heights))


def same_area(left: tuple[str, str, str], right: tuple[str, str, str]) -> bool:
    return all(not x or not y or x == y for x, y in zip(left, right))


@dataclass(frozen=True)
class Observation:
    place: tuple[str, str, str]
    present: bool
    counts: frozenset[tuple[str, str]]


def count_value(number: str) -> str:
    """常见两位中文数与数字同值。其他写法保留整串，不能把「十一条」截作「一条」。"""
    if number.isdecimal():
        return number.lstrip("0") or "0"
    if re.fullmatch(r"[一二三四五六七八九两]?十[一二三四五六七八九]?", number):
        tens, _, ones = number.partition("十")
        return DIGITS.get(tens, "1") + DIGITS.get(ones, "0")
    return DIGITS.get(number, number)


def features(text: str) -> dict[str, list[Observation]]:
    """逐分句保留现象、部位及数量。同一现象可以在左侧出现、右侧未见。"""
    result = {}
    for clause in SPLIT.split(text):
        if not clause:
            continue
        place = locations(clause)
        counts = frozenset((unit, count_value(n)) for n, unit in COUNT.findall(clause))
        for name, pattern in FEATURES.items():
            for match in pattern.finditer(clause):
                before = clause[:match.start()]
                after = clause[match.end():]
                negative = NEGATION.search(before) or ABSENT.search(after)
                result.setdefault(name, []).append(Observation(place, not negative, counts))
    return result


def conflict(asserted: dict, seen: dict, *, require_location=False) -> str | None:
    for name, observations in asserted.items():
        if name not in seen:
            continue
        for claim in observations:
            matches = [obs for obs in seen[name] if same_area(claim.place, obs.place)]
            if not matches and require_location:
                return f"依据与判断中的「{name}」部位不一致。"
            if any(claim.present != obs.present for obs in matches):
                return f"依据与判断对「{name}」的有无说法不一致。"
            for unit, count in claim.counts:
                # 一道裂纹与一条裂纹计数相同。处、段等量词仍须分别核对。
                units = {"道", "条"} if name in {"裂纹", "线条"} and unit in {"道", "条"} else {unit}
                observed = {n for obs in matches for u, n in obs.counts if u in units}
                if observed and count not in observed:
                    return f"依据与判断中的「{name}」数量不一致。"
    return None


def disjoint(pattern: re.Pattern, basis: str, claim: str) -> bool:
    a, b = set(pattern.findall(basis)), set(pattern.findall(claim))
    return bool(a and b and a.isdisjoint(b))


def local_colors(text: str) -> dict[tuple[str, str, str], set[str]]:
    """按构件、左右和上下方位归集颜色。不要把另一侧的颜色当成本侧的依据。"""
    result = {}
    for clause in SPLIT.split(text):
        # 「未见灰块」没有断言该处呈灰色。
        colors = [m[1] for m in COLOR.finditer(clause) if not NEGATION.search(clause[:m.start()])]
        if not colors:
            continue
        result.setdefault(locations(clause), set()).update(colors)
    return result


def support_issue(basis: str, claim: str, *, previous="", reason="", status="支持", retake=False,
                  initial=False) -> str | None:
    """返回具体的转人工原因。只比较本轮结论，允许「修正」推翻旧判断。"""
    basis, claim, reason = map(compact, (basis, claim, reason))
    if retake:
        basis = ",".join(image_parts(basis))
    elif SOURCE.search(basis):
        basis = ",".join(image_parts(basis, ORIGINAL_CROP if initial else ORIGINAL_CROP | NEW))
    issue = photo_issue(claim) or photo_issue(basis)
    if issue:
        return issue
    if status == "支持" and previous and photo_issue(previous):
        return "上一版含照片无法核定的判断，请修正为可见现象或保留待核。"
    if not basis or UNCLEAR.search(basis) or UNCLEAR.search(claim):
        return "画面依据或判断仍有不确定性。"
    if READING.search(claim) or READING.search(basis):
        return "具体字样须人工对照裁剪核读。"
    seen, asserted = features(basis), features(claim)
    if not seen and not (COLOR.search(basis) or COUNT.search(basis) or OBSERVABLE.search(basis)):
        return "依据缺少可逐项对照的现象。"
    opposite = conflict(asserted, seen, require_location=True)
    if opposite:
        return opposite
    if status == "支持" and previous and conflict(asserted, features(compact(previous))):
        return "判断与上一版相反，不能标作支持。"
    # 不把「原图有遮挡」当成本轮理由的肯定陈述。
    if SOURCE.search(reason):
        reason = ",".join(image_parts(reason))
    if PHYSICAL_QUANTITY.search(reason):
        return "变化理由中的实物量值没有核定依据，待核实。"
    if conflict(asserted, features(reason)):
        return "变化理由与判断相互矛盾。"
    basis, claim = (s.replace("牌匾", "匾额").replace("斗栱", "斗拱") for s in (basis, claim))
    if disjoint(PART, basis, claim):
        return "依据与判断指向不同构件或部位。"
    # 轮廓和线条可有多种表述。遮挡、破损等具体断言需在新图中直接找到对应线索。
    for name in asserted:
        if name in {"轮廓", "线条"} or name in seen:
            continue
        return f"依据没有交代判断中的「{name}」。"
    if not SPLIT.search(claim.rstrip("。")) and not SPLIT.search(basis.strip(",。")):
        if any(a and b and a != b for a, b in zip(locations(basis), locations(claim))):
            return "依据与判断所指的部位不同。"
    observed_colors, claimed_colors = local_colors(basis), local_colors(claim)
    for location, colors in claimed_colors.items():
        matches = {c for place, values in observed_colors.items() if same_area(location, place) for c in values}
        if matches and matches.isdisjoint(colors):
            return "依据与判断中同一部位的颜色不一致。"
    return None
