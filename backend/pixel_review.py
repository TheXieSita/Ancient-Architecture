"""Screen the exact review crops. Only request human review, never promote a claim."""
from io import BytesIO
import re

from PIL import Image, ImageStat

from .evidence_check import ABSENT, NEGATION, SOURCE, SPLIT, compact, image_parts

GRID = 8
TOTAL = GRID ** 2
# Require one local description of a grey mask. A grey roof and a branch
# obscuring the inscription are two different observations, even in one line.
_GREY = r"(?:中性|深|浅|纯|淡)?灰(?:白|黑)?色?"
_SHAPE = r"(?:正?方形|长方形|矩形|方块|块状|方形状)"
_MASK = r"(?:遮[挡盖蔽罩](?:物|层|块)?|遮住|挡住|盖住|覆盖(?:物|层)?|掩膜|蒙[版板层]|色块|马赛克|打码)"
_GREY_MASK = re.compile(
    rf"{_GREY}的?(?:(?:一[块层片]|大[块片]|不透明|纯色|均匀|{_SHAPE})的?){{0,3}}{_MASK}|"
    rf"{_GREY}的?(?:方块|块|矩形|长方形|正方形)(?!状?的?[瓦砖石木板窗门柱墙匾牌纹])|"
    rf"{_MASK}(?:的?颜色)?(?:呈现|呈|是|为){_GREY}"
)
_REMOVED = r"(?:移除|去除|移走|清除|撤除|取下|消失|删去|移开|去掉|撤掉|删除|抹去|擦除|消退)"
_CHANGE = r"(?:已经|已|均|都|仍|并|完全|明显|再|现已|现在|被|彻底|全部|也)*"
_GONE = re.compile(
    rf"^(?:物|层|块|区域|的?情况|的?现象)?{_CHANGE}(?:{_REMOVED}|不再|不见|不复|不存在|不可见|"
    rf"看不[到见]|没有(?:了|出现|$)|不在(?:了|$)|.{{1,10}}(?:取代|替代)|(?:不是|并非){_MASK})"
)
_CONTINUATION = re.compile(rf",(?={_CHANGE}(?:{_REMOVED}|不再可见|不复存在|不见了|不存在))")
_PAST = re.compile(r"原先|原本|原来|原有|此前|之前|曾经|起初")
_NOT_REMOVED = re.compile(rf"[未没]有?被?(?:完全)?{_REMOVED}")
_STILL = re.compile(rf"依旧|仍|还[在有能可]|尚[在有存]|{_NOT_REMOVED.pattern}")
_REMOVAL_BEFORE = re.compile(rf"{_REMOVED}|少了|不含|不带")
_UNCERTAIN = re.compile(r"是否|有无|疑似|可能|不确定|难以(?:确认|判断)|无法(?:确认|判断|确定|看见|看到)")


def _current_grey_mask(text: str, *, judgment=False) -> bool:
    """Limit both the colour and the polarity to a current-crop observation."""
    text = compact(text)
    parts = [text] if judgment and not SOURCE.search(text) else image_parts(text)
    for part in parts:
        for clause in SPLIT.split(_CONTINUATION.sub("", part)):
            if _UNCERTAIN.search(clause) or (_PAST.search(clause) and not _STILL.search(clause)):
                continue
            for match in _GREY_MASK.finditer(clause):
                before, after = clause[:match.start()], clause[match.end():]
                before = _NOT_REMOVED.sub("", before)
                if NEGATION.search(before) or _REMOVAL_BEFORE.search(before):
                    continue
                if not ABSENT.search(after) and not _GONE.search(after):
                    return True
    return False


def uniform_signal(crop_png_bytes: bytes) -> dict | None:
    """Return diagnostic measurements only when a crop is almost featureless."""
    with Image.open(BytesIO(crop_png_bytes), formats=["PNG"]) as source:
        if max(source.size) > 2048:
            raise ValueError("像素复核只接受已限制分辨率的选区")
        # Include alpha boundaries, ignoring hidden colours in transparent pixels.
        sample = source.convert("RGBa") if source.mode == "RGBA" else source.convert("RGB")
        hist = sample.histogram()
    stats = ImageStat.Stat(hist)
    spread = max(stats.stddev)
    if spread > 2:
        return None
    modes = [max(hist[i:i + 256]) for i in range(0, len(hist), 256)]
    share = min(modes) / (sample.width * sample.height)
    if share < .90:
        return None
    # With >50% of a channel at one value, its median equals its mode.
    deviation = max(max(mid - lo, hi - mid) for (lo, hi), mid in zip(stats.extrema, stats.median))
    if deviation > 32:
        return None
    return dict(flagged=True, max_stddev=round(spread, 4),
                   min_mode_share=round(share, 6), max_deviation=deviation)


def screen_initial(review: dict, crop_png_bytes: bytes) -> dict:
    """Screen a validated reviewer reply without mutating the model's response.

    Use the whole submitted PNG at native resolution. Require every channel to
    be nearly constant, allowing mild compression noise. Even a small but
    high-contrast detail can make the crop unsuitable for automatic abstention.
    """
    metrics = uniform_signal(crop_png_bytes)
    if not metrics:
        return review
    note = "选区像素几乎为单一颜色，无法可靠核对局部细节。请人工核对选框，勿用全图细节代替选区证据。"
    checks = []
    for original in review["checks"]:
        item = original.copy()
        if item["verdict"] in ("支持", "修正"):
            item.update(verdict="证据不足", correction="")
        item.setdefault("review_note", note)
        checks.append(item)
    return dict(review, checks=checks, pixel_review=metrics,
                retake=review.get("retake") or "请先核对选框，再从地面安全位置补拍，带上相邻构件的边缘。")


def _neutral_grid(data: bytes) -> tuple[int, tuple[int, int]]:
    """Count visible neutral tiles and return the crop's actual alpha range."""
    with Image.open(BytesIO(data), formats=["PNG"]) as source:
        if max(source.size) > 2048:
            raise ValueError("像素复核只接受已限制分辨率的选区")
        alpha, opacity = None, (255, 255)
        if "A" in source.getbands() or "transparency" in source.info:
            channel = source.convert("RGBA").getchannel("A")
            opacity = channel.getextrema()
            if opacity[1] == 0:
                return 0, opacity
            if opacity[0] < 255:
                alpha = channel.resize((128, 128), Image.Resampling.BOX)
        sample = source.convert("RGB").resize((128, 128), Image.Resampling.BOX)
    count = 0
    side = sample.width // GRID
    for y in range(0, sample.height, side):
        for x in range(0, sample.width, side):
            box = (x, y, x + side, y + side)
            if alpha is not None and alpha.crop(box).getextrema()[0] < 255:
                continue
            stats = ImageStat.Stat(sample.crop(box))
            lo, hi = min(stats.mean), max(stats.mean)
            if lo >= 32 and hi <= 224 and hi - lo <= 16 and max(stats.stddev) <= 6:
                count += 1
    return count, opacity


def neutral_tiles(data: bytes) -> int:
    """Normalize grid size only. No geometrical registration across viewpoints."""
    return _neutral_grid(data)[0]


def screen_retake(items: list[dict], before: bytes, after: bytes) -> list[dict]:
    """A large reduction in flat grey coverage conflicts with continued masking.

    Keep the result in the revision alongside the original response stored by the caller.
    No comparisons between coordinates of differently framed photographs.
    """
    old, old_alpha = _neutral_grid(before)
    new, new_alpha = _neutral_grid(after)
    # Transparency can hide grey pixels without exposing anything underneath.
    changed = old_alpha[0] == new_alpha[0] == 255 and old >= TOTAL * .75 and new <= TOTAL / 16
    invisible = new_alpha[1] == 0
    screened = []
    for original in items:
        item = original.copy()
        flagged = item["status"] in ("支持", "修正") and (invisible or changed and (
            _current_grey_mask(item["judgment"], judgment=True) or _current_grey_mask(item["evidence"])))
        item["pixel_review"] = {"before": old, "after": new, "total": TOTAL, "flagged": flagged}
        if flagged:
            if invisible:
                note = "补图选区完全透明，无法核对局部细节。请人工核对原片与选框。"
            else:
                note = (f"低纹理灰色区域从 {old}/{TOTAL} 格降至 {new}/{TOTAL} 格，与灰色遮挡描述可能不符。"
                        "请核对选框、角度和光照，不能据此判定遮挡已消失。")
            item.update(status="证据不足", judgment="原判断待人工核实。", reason=note, review_note=note)
        screened.append(item)
    return screened

