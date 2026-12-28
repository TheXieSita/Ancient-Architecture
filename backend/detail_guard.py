"""Companion for the browser scorer. All inputs must already have passed capture checks."""
from functools import lru_cache
import json
import math
from pathlib import Path

from PIL import Image

from . import capture_quality


def detail_moments(gray):
    """Use the same bounded grayscale sample as the product. No NumPy needed."""
    if gray.mode != "L" or max(gray.size) > 160:
        raise ValueError("Expected bounded 8-bit luminance")
    width, height = gray.size
    if min(width, height) < 4:
        return None
    p = gray.tobytes()
    count = e1 = e2 = e3 = 0
    for stride, nx, ny in ((1, width - 3, height), (width, width, height - 3)):
        for y in range(ny):
            for i in range(y * width, y * width + nx):
                a = p[i + stride] - p[i]
                b = p[i + 2*stride] - p[i + stride]
                c = p[i + 3*stride] - p[i + 2*stride]
                if -8 < a < 8 and -8 < b < 8 and -8 < c < 8:
                    continue
                d, e = b - a, c - b
                e1 += a*a + b*b + c*c
                e2 += d*d + e*e
                e3 += (e-d)*(e-d)
                count += 1
    if count < 80 or not e2 or not e3:
        return None
    return dict(support=count, bend=1.5 * e2 / e1, turn=2. * e3 / e2)


def sampled_gray(image):
    if max(image.size) > 160:
        scale = 160 / max(image.size)
        image = image.resize(tuple(max(1, round(x * scale)) for x in image.size), Image.Resampling.LANCZOS)
    return image.convert("L")


def detail_score(m, model):
    """Independent binary classifier. The floor avoids extrapolating to flat ramps."""
    if not m or m["support"] < 80 or m["bend"] < model["minBend"] or m["turn"] < model["minTurn"]:
        return None
    u, v, bias = model["weights"]
    z = u*m["bend"] + v*m["turn"] + bias
    return 1. / (1 + math.exp(-z)) if math.isfinite(z) else None


def detail_decision(label, score, model):
    """Only recheck confident reference predictions. All original deferrals stand."""
    if label != "reference" or score is None or not math.isfinite(score) or score < model["review"]:
        return label
    return "blur" if score >= model["strong"] else "uncertain"


MODEL_PATH = Path(__file__).with_name("data") / "detail_guard.v1.json"


@lru_cache(maxsize=1)
def load_model():
    model = json.loads(MODEL_PATH.read_text("utf8"))
    if (model["version"] != "detail-v1" or len(model["weights"]) != 3
            or not all(math.isfinite(value) for value in model["weights"])
            or not 0 < model["review"] < model["strong"] <= 1
            or not 0 < model["minBend"] <= 1 or not 0 < model["minTurn"] <= 1):
        raise ValueError("细节复核模型参数异常")
    return model


def check_reference(image, initial):
    if initial["label"] != "reference":
        return initial
    try:
        model = load_model()
        m = detail_moments(sampled_gray(image))
        score = detail_score(m, model)
    except (OSError, ValueError, TypeError, KeyError, OverflowError):
        return dict(initial, label="uncertain", confidence=0., driver="", explanation="",
                    title="请人工核图", advice="细节复核模型不可用，请放大检查边缘。")
    label = detail_decision(initial["label"], score, model)
    if label == initial["label"]:
        return initial
    strong = label == "blur"
    note = (f"首轮接近原样。复查 {m['support']} 组相邻像素，边缘变化比为 {m['bend']:.2f}、"
            f"{m['turn']:.2f}，模糊得分 {score:.3f}。")
    return dict(initial, label=label, title="细节可能模糊" if strong else "请人工核图",
                confidence=round(score, 6) if strong else 0., driver="detail_guard" if strong else "",
                model=initial["model"] + "+" + model["version"], explanation=note,
                advice=("请放大细节，必要时对准同一处重新对焦。平滑表面也可能缺少纹理。"
                        if strong else "两次判断有分歧，请放大核对边缘后再决定是否补拍。"),
                detail_check=dict(version=model["version"], initial=initial["label"],
                                  initial_score=initial["confidence"], score=round(score, 6), **m))


def assess_capture(image: Image.Image) -> dict:
    """Product path. Preserve the V1 four-class model and its independent audit."""
    return check_reference(image, capture_quality.assess_capture(image))
