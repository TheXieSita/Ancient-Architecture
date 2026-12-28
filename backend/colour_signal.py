"""Conservative colour counter-check on the exact PNG submitted to a reader."""
from io import BytesIO
import re

from PIL import Image, ImageChops

from .evidence_check import compact


# Overlapping hue arcs in degrees, deliberately wider than the colour names.
# Red crosses 0°. Neutral, earth and ambiguous names such as 青 are excluded.
_ARCS = {
    "红": (310, 45), "橙": (4, 59), "黄": (20, 95),
    "绿": (55, 190), "蓝": (168, 290), "紫": (230, 340),
}
_MIN_CHROMA = 12  # max(R,G,B) - min(R,G,B), on the 8-bit input, under 5% of full scale.

# The caller supplies one current-crop assertion per item. Never join separate
# clauses to infer that an attributed, former or hypothetical colour is present.
_OTHER_VIEW = re.compile(
    r"图(?![4四](?!\d))[\d一二三四五六七八九十]|第(?![4四][张幅])[\d一二三四五六七八九十]+[张幅]|"
    r"原|旧|[初上下左右底大前后]图|全[图景貌]|整[图幅张]|[框区画]外|画面外|"
    r"之前|此前|上[次张一]|曾|过去|当时|起初|从前|以往|本[是该来]|历史|对[照比]|比较|相比|参考|另"
)
_RESERVATION = re.compile(
    r"[?吗呢吧么问未无没不非否缺疑猜或似假难需待拟应请]|若(?!干)|可能|看[起上][去来]|像是|仿佛|推[测断想]|"
    r"依稀|模糊|隐约|大概|好像|也许|估计|建议|判断|核[对实]|确认|将|计划|预[期计]|希望|想看|"
    r"消[失退]|褪|退[色去]|移[开走除出]|除|掉|裁[剪去]|取下|挡|遮|盖住|(?<!植)被.{0,6}覆盖|"
    r"替[代换]|[换变改][为成]|取代|脱落|剥落|丢失|[\"'“”‘’《》「」『』据说述写称]|名[为叫字]|叫[作做]|"
    r"提[到及]|记录|报告|指出|标[注记]|字样|二字|读[作为]|认为|提示"
)
_MUTED = re.compile(
    r"[灰白黑棕褐青粉暗淡浅深偏略泛微黯]|[锈砖]红|土黄|墨绿|橘[红黄]|接近|有点|发[红橙黄绿蓝紫]|低饱和"
)
_VISIBLE = re.compile(
    r"可见|[看见]到|看得?见|出现|显[示现]|露出|有|带着|呈|为|是|清晰|明显|"
    r"分布|位于|覆盖|布满|补图|图[4四]|新[图照]|选区|画面|[上下左右中边][方侧角部央间缘端]"
)
_COLOUR = re.compile(r"[红橙黄绿蓝紫]")
_SHORT = re.compile(r"底|字|漆|灯笼|斑点|柱[子身头]?$")
# Restrict attributive uses to visible features. In particular 红木、黄铜、
# 绿色建筑、红色文化 and names in inscriptions are not colour observations.
_FEATURE = re.compile(
    r"的?(?:[大细小长短粗弯直横竖斜宽窄垂立木石色]|[条块点带]状|一[块片条道]){0,4}"
    r"(?:[块面条线纹斑点带痕边框底字叶布板柱梁墙砖瓦门窗牌匾漆]|片(?!子)|区域|图案|文字|"
    r"[矩梯图]形|圆[点圈斑形]|正?方[形框块]|三角|装饰|灯笼|物体|部分|构件|物件|背景|前景|轮廓|[油喷]漆|涂层|"
    r"标识|招牌|印章|旗帜|横幅|栏杆|帷幔|圆柱|天空|植[被物]|树[叶枝冠]|草地|藤蔓|花朵)"
)


def _claimed_hue(text: str) -> str | None:
    line = compact(text).rstrip("。.!！")
    hues = _COLOUR.findall(line)
    if len(hues) != 1 or any(rule.search(line) for rule in (_OTHER_VIEW, _RESERVATION, _MUTED)):
        return None
    hue = hues[0]
    clause = next(part for part in re.split(r"[,;。!]", line) if hue in part)
    if not _VISIBLE.search(clause):
        return None
    before, _, after = clause.partition(hue)
    if after.startswith("色"):
        after = after[1:]
    elif not (before.endswith(("亮", "鲜", "艳")) or before[-1:] + hue in ("朱红", "翠绿", "碧绿")
              or _SHORT.match(after)):
        return None
    if after not in ("", "的") and not _FEATURE.match(after):
        return None
    return hue


def _chromatic_mask(rgb: Image.Image) -> Image.Image:
    # Absolute channel spread avoids treating dark near-grey noise as vivid
    # simply because saturation divides by a very small maximum channel.
    r, g, b = rgb.split()
    hi = ImageChops.lighter(r, ImageChops.lighter(g, b))
    lo = ImageChops.darker(r, ImageChops.darker(g, b))
    return ImageChops.subtract(hi, lo).point(lambda c: 255 if c >= _MIN_CHROMA else 0)


def _histogram(png: bytes) -> tuple[tuple[int, int], list[int]] | None:
    """One native-resolution histogram per batch. Never sample away thin edges."""
    with Image.open(BytesIO(png), formats=["PNG"]) as source:
        if max(source.size) > 2048:
            raise ValueError("选区长边不能超过 2048 像素")
        if min(source.size) < 32 or source.is_animated:
            return None
        if "A" in source.getbands() or "transparency" in source.info:
            if source.convert("RGBA").getchannel("A").getextrema()[0] < 255:
                return None
        rgb = source.convert("RGB")
    mask = _chromatic_mask(rgb)
    hue = rgb.convert("HSV").getchannel("H")
    return rgb.size, hue.histogram(mask=mask)


def inspect(png: bytes, texts: list[str]) -> list[dict | None]:
    """Only flag complete absence of even a single nearby pixel, never prove presence."""
    claims = [_claimed_hue(text) for text in texts]
    sample = _histogram(png) if any(claims) else None
    if sample is None:
        return [None] * len(texts)
    (width, height), histogram = sample
    chromatic = sum(histogram)
    result: list[dict | None] = [None] * len(claims)
    for index, hue in enumerate(claims):
        if hue is None:
            continue
        start, end = _ARCS[hue]
        # Pillow truncates H to a byte. Include both boundary bins in full.
        lo, hi = start * 255 // 360, end * 255 // 360
        bins = histogram[lo:hi + 1] if lo <= hi else histogram[lo:] + histogram[:hi + 1]
        matching = sum(bins)
        if matching:
            continue
        colour = hue + "色"
        result[index] = dict(
            colour=colour, width=width, height=height, total_pixels=width * height,
            chromatic_pixels=chromatic, matching_pixels=matching,
            thresholds=dict(min_chroma_8bit=_MIN_CHROMA, hue_start_deg=start, hue_end_deg=end,
                            max_matching_pixels=0),
            note=f"当前选区未检出达到阈值的{colour}或相近色像素。请人工核对选框、光照与原片，"
                 "不能据此判断物体有无或材质。",
        )
    return result


def conflicts(png: bytes, texts: list[str]) -> list[str]:
    return [item["note"] if item else "" for item in inspect(png, texts)]
