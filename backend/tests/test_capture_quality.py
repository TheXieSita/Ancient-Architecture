"""The capture suggestion must not change or determine photographic evidence."""
from hashlib import sha256
import json
from pathlib import Path

import pytest
from PIL import Image, ImageEnhance
from backend import capture_quality as qc
from scripts import train_capture_quality as training


def example(name):
    manifest = json.loads(Path(training.ROOT / "scripts/vision_samples.json").read_text("utf-8"))
    sample = next(s for s in manifest["samples"] if s["id"] == name)
    with Image.open(training.EXAMPLES / sample["source"]) as photo:
        return photo.crop(sample["pixels"])


@pytest.mark.parametrize("name,expected", [
    ("near", "reference"), ("near-blur", "blur"), ("wide-mask", "uncertain"),
    ("jintang-door", "dark"), ("jintang-eave", "uncertain"),
])
def test_public_replay(name, expected):
    image = example(name)
    original = image.tobytes()
    result = qc.assess_capture(image)
    assert image.tobytes() == original
    assert result["label"] == expected
    assert result["model"] == qc.VERSION
    assert result["advice"] and 0 <= result["confidence"] <= 1
    if expected == "uncertain":
        assert result["confidence"] == 0 and result["driver"] == ""
    else:
        assert result["confidence"] >= qc.MIN_SCORE
        assert qc.DISPLAY[result["driver"]] in result["explanation"]


@pytest.mark.parametrize("amount,expected", [(.23, "dark"), (3, "bright")])
def test_adjust_exposure(amount, expected):
    crop = ImageEnhance.Brightness(example("near")).enhance(amount)
    assert qc.assess_capture(crop)["label"] == expected


@pytest.mark.parametrize("size,color,cue", [
    ((47, 90), "red", "过小"), ((400, 70), "tan", "过窄"),
    ((120, 80), "black", "均匀"), ((150, 80), (50, 50, 50, 0), "透明"),
])
def test_manual_review(size, color, cue):
    image = Image.new("RGBA", size, color)
    result = qc.assess_capture(image)
    assert result["label"] == "uncertain" and cue in result["advice"]


def test_unavailable_model(tmp_path, monkeypatch):
    file = tmp_path / "model.json"
    monkeypatch.setattr(qc, "MODEL_PATH", file)
    qc._model.cache_clear()
    crop = example("near")
    assert "不可用" in qc.assess_capture(crop)["advice"]
    file.write_text("{}", "utf8")
    assert qc.assess_capture(crop)["label"] == "uncertain"


def test_train_and_evaluate_in_separate_buildings():
    model, report = training.build()
    assert training.serialize(model) == qc.MODEL_PATH.read_text("utf-8")
    assert training.serialize(report) == training.REPORT.read_text("utf-8")
    assert report["model_sha256"] == sha256(training.serialize(model).encode()).hexdigest()
    assert report["holdout_source"].split("/")[0] not in {
        s.split("/")[0] for s in report["training"]["sources"]}
    assert report["training"]["examples"] == 192
    for name in ("holdout", "mild_stress"):
        evaluation = report[name]
        assert len({(row["tile"], row["target"]) for row in evaluation["rows"]}) == 96
        for key, output in (("model", "output"), ("baseline", "baseline")):
            counter = evaluation[key]
            assert counter["total"] == sum(map(sum, counter["confusion"])) == 96
            assert counter["correct"] == sum(row["target"] == row[output] for row in evaluation["rows"])
            assert counter["uncertain"] == sum(row[output] == "uncertain" for row in evaluation["rows"])
            assert counter["changed_as_reference"] == sum(
                row[output] == "reference" and row["target"] != "reference" for row in evaluation["rows"])
    assert len(report["mixed_stress"]["rows"]) == 24
