"""Train and audit a small four-class capture model on public, attributed examples.

Run from the repository root. Default is a read-only reproducibility check.
Use --write only to refresh both tracked outputs. No database, model service or user photos.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import random
from statistics import mean, pstdev
import sys

from PIL import Image, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import capture_quality as qc

EXAMPLES = ROOT / "frontend/public/examples"
REPORT = ROOT / "docs/capture-quality.json"
SEED = 9467
ROWS, COLS = 4, 6
EPOCHS, LEARNING_RATE, RIDGE = 360, .18, .005
SOURCES = {
    "qinian/near.jpg": "cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe",
    "qinian/wide.jpg": "4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38",
    "jintang/original.jpg": "11f42e1a20b41594d8c271d70dca7029214384777a209478c58856e85d431c2c",
}
# Gaussian radius expressed at model input scale. Brightness multipliers applied to the source.
STANDARD = ((1.8, 4.2), (.18, .36), (2.3, 3.3))
MILD = ((.75, 1.4), (.48, .65), (1.4, 1.8))


def crops(source):
    path = EXAMPLES / source
    if sha256(path.read_bytes()).hexdigest() != SOURCES[source]:
        raise ValueError(f"公开原图摘要不匹配 {source}")
    with Image.open(path) as photo:
        for row in range(ROWS):
            y = photo.height * row // ROWS
            for col in range(COLS):
                box = (photo.width * col // COLS, y, photo.width * (col + 1) // COLS,
                       photo.height * (row + 1) // ROWS)
                yield row * COLS + col, photo.crop(box)


def examples(sources, ranges, seed):
    rng = random.Random(seed)
    for source in sources:
        for tile, im in crops(source):
            yield source, tile, 0, 1., im
            radius, dark, bright = (round(rng.uniform(*limits), 5) for limits in ranges)
            yield source, tile, 1, radius, im.filter(ImageFilter.GaussianBlur(radius * max(im.size) / qc.SIDE))
            adjust = ImageEnhance.Brightness(im)
            yield source, tile, 2, dark, adjust.enhance(dark)
            yield source, tile, 3, bright, adjust.enhance(bright)


def train(rows):
    """Fit all parameters on the training fold only. Final coefficient per row is an intercept."""
    columns = [[features[key] for features, _ in rows] for key in qc.FEATURES]
    model = dict(version=qc.VERSION, features=list(qc.FEATURES), labels=list(qc.LABELS),
                 mean=[round(mean(c), 8) for c in columns],
                 std=[max(round(pstdev(c), 8), .00001) for c in columns])
    samples = [(qc.standardized(f, model), label) for f, label in rows]
    width = len(qc.FEATURES) + 1
    weights = [[0.] * width for _ in qc.LABELS]
    for _ in range(EPOCHS):
        gradient = [[0.] * width for _ in qc.LABELS]
        for x, label in samples:
            for i, score in enumerate(qc.scores(x, weights)):
                error = score - (i == label)
                for j, value in enumerate(x):
                    gradient[i][j] += value * error
        for i, row in enumerate(weights):
            for j, weight in enumerate(row):
                penalty = RIDGE * weight if j < width - 1 else 0.
                row[j] -= LEARNING_RATE * (gradient[i][j] / len(samples) + penalty)
    model["weights"] = [[round(x, 8) for x in row] for row in weights]
    return model


def baseline(m):
    """Fixed exposure and edge cutoffs without learning, used only for comparison."""
    if m["brightness"] < 52:
        return "dark"
    if m["brightness"] > 203:
        return "bright"
    return "blur" if m["edge"] < 1.8 else "reference"


def summarize(rows, key):
    labels = [*qc.LABELS, "uncertain"]
    table = [[0 for _ in labels] for _ in qc.LABELS]
    for r in rows:
        table[labels.index(r["target"])][labels.index(r[key])] += 1
    hits = sum(row[i] for i, row in enumerate(table))
    refused = sum(row[-1] for row in table)
    return dict(correct=hits, total=len(rows), uncertain=refused, accuracy=round(hits / len(rows), 5),
                changed_as_reference=sum(row[0] for row in table[1:]),
                reference_as_changed=sum(table[0][1:-1]), confusion=table)


def evaluate(model, ranges, seed):
    rows = []
    for _, tile, label, value, image in examples(["jintang/original.jpg"], ranges, seed):
        result = qc.classify(image, model)
        rows.append(dict(tile=tile, target=qc.LABELS[label], factor=value, baseline=baseline(result["metrics"]),
                         output=result["label"], score=result["confidence"], driver=result["driver"]))
    return dict(ranges=ranges, seed=seed, model=summarize(rows, "output"), baseline=summarize(rows, "baseline"),
                rows=rows)


def serialize(data):
    return json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n"


def mixed_stress(model):
    """Two simultaneous perturbations. Neither single label is treated as ground truth."""
    rows = []
    for tile, image in crops("jintang/original.jpg"):
        dimmed = ImageEnhance.Brightness(image).enhance(.55)
        mixed = dimmed.filter(ImageFilter.GaussianBlur(max(image.size) / qc.SIDE))
        result = qc.classify(mixed, model)
        rows.append(dict(tile=tile, baseline=baseline(result["metrics"]), output=result["label"]))
    labels = [*qc.LABELS, "uncertain"]
    counts = {k: {name: sum(r[k] == name for r in rows) for name in labels} for k in ("baseline", "output")}
    return dict(method="同一批留出区域亮度乘 0.55，再按输入尺度高斯模糊半径 1。多种退化同时存在，仅统计分流。",
                counts=counts, rows=rows)


def build():
    training = [name for name in SOURCES if name.startswith("qinian/")]
    training_rows = [(qc.measure(image), label) for _, _, label, _, image in examples(training, STANDARD, SEED)]
    model = train(training_rows)
    report = dict(
        version=qc.VERSION, method="standardized multinomial logistic regression, batch gradient descent",
        command="python scripts/train_capture_quality.py", model_sha256=sha256(serialize(model).encode()).hexdigest(),
        scope="仅预测相对于原图的受控加工类型。原样不代表拍摄合格。分值未校准，不用于判断病害。",
        limitations="仅两座建筑三张公开照片。裁剪和各退化版本相关，不能当成独立实拍。压力组复用留出原片，不能累加。",
        credit=["Fong Chen 远景，公有领域。Gary Todd 近景，CC0 1.0。见 frontend/public/examples/retake/SOURCE.md。",
                "Sixian Yu 金塘岛老屋，CC BY-SA 4.0。见 frontend/public/examples/jintang/SOURCE.md。仅在内存中裁剪及加工。"],
        source_sha256=SOURCES, grid=dict(rows=ROWS, columns=COLS, order="从左上角逐行编号 0 至 23，无重叠"),
        training=dict(sources=training, examples=len(training_rows), seed=SEED, epochs=EPOCHS,
                      learning_rate=LEARNING_RATE, ridge=RIDGE, ranges=STANDARD),
        holdout_source="jintang/original.jpg",
        labels=list(qc.LABELS), confusion="行是目标，列是输出，两者均按 labels 排序，最后一列为拒判。拒判计入总分母且不算命中。",
        factor="按 labels 顺序，原样为 1，模糊为长边缩至 160 后对应的高斯半径，暗和亮为源 RGB 亮度倍率。",
        threshold_baseline="亮度均值小于 52 为暗，大于 203 为亮，否则平均高频残差小于 1.8 为模糊，其余为原样。",
        driver="首选与次选线性得分之差中，标准化特征对首选贡献最大的正项。它只解释该模型的排序，不能解释拍摄原因。",
        counts="changed_as_reference 表示加工后仍判原样。reference_as_changed 表示原样被判暗、亮或模糊，均不含拒判。",
        decision=dict(min_score=qc.MIN_SCORE, min_margin=qc.MIN_MARGIN, score="softmax 分值，拒判时输出 0"),
        holdout=evaluate(model, STANDARD, SEED + 1), mild_stress=evaluate(model, MILD, SEED + 2),
        mixed_stress=mixed_stress(model))
    return model, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    model, report = build()
    for path, data in ((qc.MODEL_PATH, model), (REPORT, report)):
        if args.write:
            path.write_text(serialize(data), encoding="utf-8", newline="\n")
        elif path.read_text("utf-8") != serialize(data):
            raise SystemExit(f"复算结果与存档不一致 {path.name}")
    for name in ("holdout", "mild_stress"):
        print(name, report[name]["model"], "baseline", report[name]["baseline"])


if __name__ == "__main__":
    main()
