"""Replay both building holdouts and a fixed detail-feature ablation, offline.

The default checks the archive. Only --write updates docs/capture-transfer.json.
Both fitted models stay in memory. No product model or training report is written.
"""
import argparse
from hashlib import sha256
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import capture_quality as qc
from scripts import train_capture_quality as train

REPORT = ROOT / "docs/capture-transfer.json"
DETAIL = ("edge", "detail_ratio")
METHODS = ("full", "without_detail", "baseline")
CONDITIONS = {"standard": (train.STANDARD, train.SEED + 1), "mild": (train.MILD, train.SEED + 2)}
BUILDINGS = {
    "qinian": ("qinian/near.jpg", "qinian/wide.jpg"),
    "jintang": ("jintang/original.jpg",),
}


def fit(sources):
    rows = [(qc.measure(image), label)
            for _, _, label, _, image in train.examples(sources, train.STANDARD, train.SEED)]
    full = train.train(rows)
    # Constant zero columns standardize to zero. With zero initialization, their
    # gradients and weights stay exactly zero, so classify can use raw metrics
    # unchanged at inference, including the product's input and refusal checks.
    masked = train.train([(dict(metrics, **dict.fromkeys(DETAIL, 0.)), label) for metrics, label in rows])
    for key in DETAIL:
        index = masked["features"].index(key)
        if masked["mean"][index] != 0 or any(row[index] != 0 for row in masked["weights"]):
            raise ValueError(f"消融未生效 {key}")
    return {"full": full, "without_detail": masked}, len(rows)


def paired(rows):
    """Count paired changes in correct decisions, without treating variants as independent."""
    by_label = {}
    for label in qc.LABELS:
        group = [r for r in rows if r["target"] == label]
        gained = sum(r["full"] == label != r["without_detail"] for r in group)
        lost = sum(r["without_detail"] == label != r["full"] for r in group)
        by_label[label] = dict(total=len(group), gained=gained, lost=lost, net=gained - lost)
    return by_label


def evaluate(models, photo, ranges, seed):
    rows = []
    for _, tile, target, factor, image in train.examples([photo], ranges, seed):
        full = qc.classify(image, models["full"])
        masked = qc.classify(image, models["without_detail"])
        rows.append(dict(tile=tile, target=qc.LABELS[target], factor=factor,
                         full=full["label"], without_detail=masked["label"],
                         baseline=train.baseline(full["metrics"])))
    return dict(summary={key: train.summarize(rows, key) for key in METHODS},
                paired_detail=paired(rows), rows=rows)


def fold(training, testing):
    models, count = fit(BUILDINGS[training])
    digests = {key: sha256(train.serialize(model).encode()).hexdigest() for key, model in models.items()}
    holdout = {photo: {name: evaluate(models, photo, ranges, seed)
                       for name, (ranges, seed) in CONDITIONS.items()} for photo in BUILDINGS[testing]}
    return dict(train_sources=BUILDINGS[training], train_examples=count, model_sha256=digests,
                holdout=holdout)


def build():
    return dict(
        version=qc.VERSION, command="python scripts/audit_capture_transfer.py",
        scope="仅检验已知受控加工的识别。原样不代表拍摄合格，不能据此估计真实拍摄准确率或判定病害。",
        limitations="两座建筑三张公开照片。训练与留出按建筑互换。近远景同建筑，网格同源，"
                    "两档复用原样和网格。各条件、照片及方向均单独计数，不合并为独立样本。",
        credit=["Gary Todd 近景 CC0 1.0，Fong Chen 远景公有领域，见 frontend/public/examples/retake/SOURCE.md。",
                "Sixian Yu 金塘岛老屋 CC BY-SA 4.0，见 frontend/public/examples/jintang/SOURCE.md。仅在内存裁剪和加工。"],
        source_sha256=train.SOURCES, grid=dict(rows=train.ROWS, columns=train.COLS, order="从左上逐行编号，自 0 起"),
        features=qc.FEATURES, labels=qc.LABELS, side=qc.SIDE,
        training=dict(method="standardized multinomial logistic regression, batch gradient descent",
                      ranges=train.STANDARD, seed=train.SEED, epochs=train.EPOCHS,
                      learning_rate=train.LEARNING_RATE, ridge=train.RIDGE),
        ablation=dict(removed=DETAIL, method="仅在训练中将两列固定为零并重训，检查权重全零，推理时等效屏蔽。两模型共用原拒判规则。"),
        decision=dict(min_score=qc.MIN_SCORE, min_margin=qc.MIN_MARGIN),
        baseline="沿用固定阈值。亮度小于 52 判暗，大于 203 判亮，否则 edge 小于 1.8 判模糊，其余判原样。无拒判。",
        conditions={name: dict(ranges=ranges, seed=seed) for name, (ranges, seed) in CONDITIONS.items()},
        factor="逐张重置对应档位种子。按 labels 顺序，原样为 1，模糊为输入尺度的高斯半径，暗和亮为源 RGB 亮度倍率。",
        confusion="行按 labels 为加工目标，列按 labels 为输出，最后一列为拒判。对角线为逐类命中，拒判计入总分母。",
        counts="changed_as_reference 是加工误放，分母 72。reference_as_changed 是原样误报，分母 24。均不含拒判。",
        paired_detail="在同一格同一加工下，gained 为仅完整模型命中，lost 为仅消融模型命中，net 为前者减后者。",
        folds={"qinian_to_jintang": fold("qinian", "jintang"), "jintang_to_qinian": fold("jintang", "qinian")})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args(argv)
    report = build()
    serialized = train.serialize(report)
    if args.write:
        REPORT.write_text(serialized, encoding="utf-8", newline="\n")
    elif not REPORT.exists() or REPORT.read_text("utf-8") != serialized:
        raise SystemExit(f"复算结果与存档不一致 {REPORT.name}")
    print("method=correct/total,changed_as_reference,uncertain")
    for direction, result in report["folds"].items():
        for photo, conditions in result["holdout"].items():
            for name, group in conditions.items():
                print(direction, photo, name, *(
                    f"{key}={m['correct']}/{m['total']},{m['changed_as_reference']},{m['uncertain']}"
                    for key, m in group["summary"].items()), "blur_net", group["paired_detail"]["blur"]["net"])


if __name__ == "__main__":
    main()
