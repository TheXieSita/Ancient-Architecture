"""Offline capture triage. Never modifies the crop, its evidence or the user's decision."""
from functools import lru_cache
import json
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageStat

VERSION = "capture-v1"
SIDE = 160
LABELS = ("reference", "blur", "dark", "bright")
FEATURES = ("brightness", "contrast", "dark_ratio", "bright_ratio", "edge", "detail_ratio")
MODEL_PATH = Path(__file__).with_name("capture_model.json")
MIN_SCORE = .60
MIN_MARGIN = .20
HINTS = {
    "reference": ("接近原样参考", "放大核查目标边缘和细节。原样参考也可能存在模糊、遮挡或取景偏差。"),
    "blur": ("细节可能模糊", "对准同一处边缘重新对焦，稳定机身后再拍。平整表面也可能缺少纹理。"),
    "dark": ("画面可能偏暗", "对准暗部测光，适当增加曝光。请保留原片，核对阴影里的细节。"),
    "bright": ("亮部可能过曝", "对准亮部测光，降低曝光或避开反光，再核对明亮区域的纹理。"),
}
DISPLAY = {
    "brightness": "平均亮度", "contrast": "明暗起伏", "dark_ratio": "深暗像素占比",
    "bright_ratio": "高亮像素占比", "edge": "细节强度", "detail_ratio": "细节保留比",
}


def measure(image: Image.Image) -> dict:
    """Use the same bounded luminance image and units at training and inference."""
    sample = image
    if max(image.size) > SIDE:
        scale = SIDE / max(image.size)
        sample = image.resize(tuple(max(1, round(x * scale)) for x in image.size), Image.Resampling.LANCZOS)
    gray = sample.convert("L")
    hist = gray.histogram()
    count = gray.width * gray.height
    stats = ImageStat.Stat(gray)

    def residual(radius):
        filtered = gray.filter(ImageFilter.GaussianBlur(radius))
        return ImageStat.Stat(ImageChops.difference(filtered, gray)).mean[0]

    fine, coarse = residual(1), residual(3)
    return dict(width=image.width, height=image.height,
                brightness=round(stats.mean[0], 4), contrast=round(stats.stddev[0], 4),
                dark_ratio=round(sum(hist[:16]) / count, 6), bright_ratio=round(sum(hist[240:]) / count, 6),
                edge=round(fine, 4), detail_ratio=round(fine / (coarse + .25), 6))


def standardized(metrics, model):
    return [(metrics[name] - center) / scale
            for name, center, scale in zip(model["features"], model["mean"], model["std"], strict=True)] + [1.]


def scores(x, weights):
    logits = [sum(v * w for v, w in zip(x, row, strict=True)) for row in weights]
    peak = max(logits)
    exps = [math.exp(v - peak) for v in logits]
    total = sum(exps)
    return [value / total for value in exps]


@lru_cache(maxsize=1)
def _model():
    data = json.loads(MODEL_PATH.read_text(encoding="utf-8"))
    if (data["version"] != VERSION or tuple(data["features"]) != FEATURES
            or tuple(data["labels"]) != LABELS or len(data["weights"]) != len(LABELS)
            or any(len(row) != len(FEATURES) + 1 for row in data["weights"])
            or any(x <= 0 or not math.isfinite(x) for x in data["std"])
            or not all(math.isfinite(x) for row in [data["mean"], *data["weights"]] for x in row)):
        raise ValueError("补拍质量模型版本或参数不匹配")
    return data


def _explain(model, x, values, metrics):
    # Decompose the winning logit minus its closest rival, relative to mean inputs.
    winner, second = sorted(range(len(values)), key=values.__getitem__, reverse=True)[:2]
    weights = model["weights"]
    contributions = [(weights[winner][j] - weights[second][j]) * x[j] for j in range(len(FEATURES))]
    if max(contributions) <= 0:
        return "", "没有单项图像特征支持首选，请对照原片。"
    name = FEATURES[contributions.index(max(contributions))]
    value = metrics[name]
    display = f"{value:.1%}" if name in ("dark_ratio", "bright_ratio") else f"{value:.2f}"
    return name, f"区分前两项时，{DISPLAY[name]}（{display}）对首选的贡献最大。"


def classify(image: Image.Image, model=None) -> dict:
    """Use the same rejection policy for training audits and deployed predictions."""
    if min(image.size) < 1:
        raise ValueError("选区为空")
    metrics = measure(image)

    def uncertain(reason):
        return dict(label="uncertain", title="请人工核图", advice=reason, confidence=0.,
                    model=VERSION, metrics=metrics, driver="", explanation="")

    if min(image.size) < 48 or max(image.size) > 5 * min(image.size):
        return uncertain("选区过小或过窄。请稍微扩大选区，带上周边可辨认的边缘。")
    if ("transparency" in image.info or
            "A" in image.getbands() and image.getchannel("A").getextrema()[0] < 255):
        return uncertain("选区含透明像素。请用原片复查可见部分。")
    if metrics["contrast"] < 2:
        return uncertain("色调过于均匀。请检查遮挡、曝光或取景，并保留周边纹理。")
    try:
        if model is None:
            model = _model()
        x = standardized(metrics, model)
        values = scores(x, model["weights"])
    except (OSError, ValueError, TypeError, KeyError, OverflowError):
        return uncertain("本地质量模型不可用。请手动检查对焦、曝光与取景。")
    first, second = sorted(values, reverse=True)[:2]
    if not math.isfinite(first) or first < MIN_SCORE or first - second < MIN_MARGIN:
        return uncertain("几类拍摄状况难以区分。请放大核查目标边缘、暗部与反光。")
    label = LABELS[values.index(first)]
    title, advice = HINTS[label]
    driver, explanation = _explain(model, x, values, metrics)
    return dict(label=label, title=title, advice=advice, confidence=round(first, 6),
                model=VERSION, metrics=metrics, driver=driver, explanation=explanation)


def assess_capture(image: Image.Image) -> dict:
    """Accept a decoded, oriented crop. Confidence is a model score, not a calibrated success rate."""
    return classify(image)
