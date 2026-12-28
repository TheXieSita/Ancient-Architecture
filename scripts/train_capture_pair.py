"""Regenerate a two-frame change detector and inspect every held-out decision.

Pillow prepares deterministic, public image pairs. Node loads exactly the same
descriptor, gate and classifier as the standalone browser. Default is read-only.
"""
import argparse
import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import random
import subprocess
import sys

from PIL import Image, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.train_capture_quality import crops, SOURCES

MODEL = ROOT / "frontend/src/features/desk/offline/pairModel.json"
REPORT = ROOT / "docs/capture-pairs.json"
SEED = 17431
SIDE = 96
TRAIN = ("qinian/near.jpg", "qinian/wide.jpg")
HELD = ("jintang/original.jpg",)


def encode(picture):
    return base64.b64encode(picture.tobytes()).decode("ascii")


def plate(original, source, tile):
    rng = random.Random(f"{SEED} {source} {tile}")
    gray = original.convert("L").resize((SIDE, SIDE), Image.Resampling.LANCZOS)
    variants = {"original": encode(gray)}
    factors = {}
    for prefix, limits in [
        ("standard", ((1.6, 3.0), (.32, .54), (1.8, 2.4))),
        ("mild", ((.60, 1.15), (.65, .83), (1.18, 1.42))),
    ]:
        blur, dim, bright = [round(rng.uniform(*bounds), 4) for bounds in limits]
        factors[prefix] = [blur, dim, bright]
        variants[prefix + "_soft"] = encode(gray.filter(ImageFilter.GaussianBlur(blur)))
        for tag, factor in [("dim", dim), ("light", bright)]:
            variants[prefix + "_" + tag] = encode(ImageEnhance.Brightness(gray).enhance(factor))

    jpeg = BytesIO()
    gray.save(jpeg, format="JPEG", quality=88)
    with Image.open(jpeg) as saved:
        variants["jpeg"] = encode(saved.convert("L"))
    # Training-only near-duplicates represent small exposure / codec drift.
    for amount in (.97, 1.03):
        variants["repeat_" + str(amount)] = encode(ImageEnhance.Brightness(gray).enhance(amount))
    alternate = BytesIO()
    gray.save(alternate, format="JPEG", quality=78)
    with Image.open(alternate) as saved:
        variants["repeat_codec"] = encode(saved.convert("L"))
    # Re-encode a shifted view for the extra evaluation. Neither this shift
    # nor the compression level is generated as a training example.
    shifted = gray.copy()
    shifted.paste(gray.crop((0, 0, SIDE - 1, SIDE)), (1, 0))
    variants["shift"] = encode(shifted)
    for key, im in [("ref", shifted), ("soft", shifted.filter(ImageFilter.GaussianBlur(1.2))),
                    ("dim", ImageEnhance.Brightness(shifted).enhance(.78)),
                    ("light", ImageEnhance.Brightness(shifted).enhance(1.3))]:
        buf = BytesIO()
        im.save(buf, format="JPEG", quality=72)
        with Image.open(buf) as file:
            variants["stress_" + key] = encode(file.convert("L"))
    # Noise is added after resampling, not to the full-size source. These
    # controls are never supervision for the directional classes.
    noise = Image.frombytes("L", gray.size, bytes(
        max(0, min(255, round(v + rng.gauss(0, 22)))) for v in gray.tobytes()))
    variants["noise"] = encode(noise)
    return {"id": f"{source}#{tile:02d}", "width": original.width, "height": original.height,
            "values": variants, "factors": factors}


def calculate():
    prepared = {source: [plate(im, source, n) for n, im in crops(source)] for source in TRAIN + HELD}
    payload = dict(data=prepared, train=TRAIN, held=HELD)
    command = ["node", str(ROOT / "scripts/fit_capture_pair.mjs")]
    result = json.loads(subprocess.run(command, cwd=ROOT, check=True, stdout=subprocess.PIPE,
                                       input=json.dumps(payload).encode()).stdout)
    model = result.pop("model")
    serialized = json.dumps(model, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    metadata = dict(
        seed=SEED, side=SIDE, source_sha256=SOURCES,
        model_sha256=sha256(serialized.encode()).hexdigest(),
        split="按建筑分开。正向在祈年殿两张原片上拟合，金塘岛单张原片留出。反向重新拟合并单独报告。",
        method="每片 4×6 格，缩放至 96×96 后加工。标准组含同图，轻度组含 JPEG 88。每组对模糊、压暗和提亮各交换顺序。错误、拒答都不计入命中。",
        revision="初版未充分学习轻微明暗波动。第二版只在训练建筑内增加亮度乘 0.97、1.03 和 JPEG 78 的稳定对，并交换左右次序。旧测试组作回归，另列右移一列后 JPEG 72、模糊半径 1.2、压暗至 0.78 或提亮至 1.3 的压力组。仍使用同样的原片。",
        limits="相邻格和反向对共享原图。只检验合成处理的变化方向，不能解释为独立实地复拍、自动配准、病害检测或成片合格率。",
        controls="每格分别对相邻格、纯灰、纯白、透明、长宽改变、加噪声、右移一格取样做检查。轻微平移允许提示差别不明显或拒判。",
        factors={row["id"]: row["factors"] for rows in prepared.values() for row in rows},
        **result,
    )
    return serialized, json.dumps(metadata, ensure_ascii=False, indent=2, allow_nan=False) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    model, report = calculate()
    for target, data in [(MODEL, model), (REPORT, report)]:
        if args.write:
            target.write_text(data, encoding="utf-8", newline="\n")
        elif target.read_text("utf-8") != data:
            raise ValueError("离线对照未能复算 " + target.name)
    result = json.loads(report)
    for key in ["forward", "reverse"]:
        r = result[key]
        print(key, "training pairs", r["fit"])
        for name in ["standard", "mild"]:
            s = r[name]
            print(name, s["model"], "rule", s["baseline"])
        print("stress", r["stress"]["model"], "rule", r["stress"]["baseline"])
        print("controls", {name: (cell["correct"], cell["total"], cell["deferred"])
                           for name, cell in r["controls"].items()})


if __name__ == "__main__":
    main()
