"""Regression on public crops only. The second pass must never promote a deferral."""
from io import BytesIO

import pytest
from PIL import Image, ImageFilter

from backend import capture_quality, detail_guard as guard, detail_regions
from scripts.train_capture_quality import crops


def test_moments_cross_language():
    values = bytes((x*x*5 + y*22 + x*y) % 254 for y in range(11) for x in range(17))
    image = Image.frombytes("L", (17, 11), values)
    expected = dict(support=290, bend=2.9218390900350566, turn=3.3840016724305313)
    assert guard.detail_moments(image) == pytest.approx(expected)
    assert guard.detail_moments(image.transpose(Image.Transpose.TRANSPOSE)) == pytest.approx(expected)
    assert guard.detail_moments(Image.new("L", (20, 20), 120)) is None
    assert guard.detail_moments(image.crop((0, 1, 4, 5))) is None
    with pytest.raises(ValueError):
        guard.detail_moments(Image.new("L", (161, 160)))


def test_review_boundaries():
    model = guard.load_model()
    for score, label in [(None, "reference"), (float("nan"), "reference"), (.749, "reference"),
                         (.75, "uncertain"), (.949, "uncertain"), (.95, "blur")]:
        assert guard.detail_decision("reference", score, model) == label
    for label in ("dark", "bright", "blur", "uncertain"):
        assert guard.detail_decision(label, 1., model) == label
        initial = dict(label=label)
        assert guard.check_reference(None, initial) is initial
    assert guard.detail_score(dict(support=79, bend=1, turn=1), model) is None
    assert guard.detail_score(dict(support=200, bend=.12, turn=1), model) is None
    assert guard.detail_score(dict(support=200, bend=1, turn=.49), model) is None


def test_unavailable_detail_model_defers(tmp_path, monkeypatch):
    monkeypatch.setattr(guard, "MODEL_PATH", tmp_path / "weights.json")
    guard.load_model.cache_clear()
    for invalid in (None, "{}", '{"version":"detail-v1","weights":[0,0,"bad"]}'):
        if invalid:
            guard.MODEL_PATH.write_text(invalid, encoding="utf8")
        initial = dict(label="reference", confidence=.71, driver="edge")
        result = guard.check_reference(Image.new("L", (100, 100)), initial)
        assert result["label"] == "uncertain" and result["confidence"] == 0
        assert result["driver"] == "" and "不可用" in result["advice"]
        assert initial["label"] == "reference"


def test_mild_blur_in_public_example_survives_png_entry():
    image = dict(crops("qinian/near.jpg"))[18]
    image = image.filter(ImageFilter.GaussianBlur(.75992 * max(image.size) / 160))
    original = image.tobytes()
    raw = capture_quality.classify(image)
    assert raw["label"] == "reference"
    stream = BytesIO()
    image.save(stream, "PNG")
    result = detail_regions._check_capture(stream.getvalue())
    assert result == guard.assess_capture(image)
    assert result["label"] == "blur" and result["driver"] == "detail_guard"
    assert result["model"] == "capture-v1+detail-v1" and result["confidence"] >= .95
    assert result["detail_check"]["initial_score"] == raw["confidence"]
    assert result["metrics"] == raw["metrics"] and image.tobytes() == original
