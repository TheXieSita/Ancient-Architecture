"""Offline cross-building replay, with no changes to the deployed model."""
from hashlib import sha256
import json

import pytest

from backend import capture_quality as qc
from scripts import audit_capture_transfer as audit
from scripts import train_capture_quality as train


@pytest.fixture(scope="module")
def report():
    return audit.build()


def test_recompute_and_match_original_direction(report):
    assert train.serialize(report) == audit.REPORT.read_text("utf-8")
    original = json.loads(train.REPORT.read_text("utf-8"))
    forward = report["folds"]["qinian_to_jintang"]
    deployed = sha256(qc.MODEL_PATH.read_text("utf-8").encode()).hexdigest()
    assert forward["model_sha256"]["full"] == original["model_sha256"] == deployed
    for name, old in (("standard", "holdout"), ("mild", "mild_stress")):
        group = forward["holdout"][original["holdout_source"]][name]
        assert group["summary"]["full"] == original[old]["model"]
        assert group["summary"]["baseline"] == original[old]["baseline"]
        for row, previous in zip(group["rows"], original[old]["rows"], strict=True):
            assert row["full"] == previous["output"]
            assert all(row[key] == previous[key] for key in ("tile", "target", "factor", "baseline"))


def test_frozen_protocol_and_building_isolation(report):
    assert report["features"] == ("brightness", "contrast", "dark_ratio", "bright_ratio", "edge", "detail_ratio")
    assert report["ablation"]["removed"] == ("edge", "detail_ratio")
    assert report["decision"] == dict(min_score=.60, min_margin=.20)
    training = report["training"]
    assert (training["seed"], training["epochs"], training["learning_rate"], training["ridge"]) == (9467, 360, .18, .005)
    assert training["ranges"] == ((1.8, 4.2), (.18, .36), (2.3, 3.3))
    assert report["conditions"] == dict(standard=dict(seed=9468, ranges=training["ranges"]),
                                        mild=dict(seed=9469, ranges=((.75, 1.4), (.48, .65), (1.4, 1.8))))
    qinian = ("qinian/near.jpg", "qinian/wide.jpg")
    jintang = ("jintang/original.jpg",)
    assert set(report["folds"]) == {"qinian_to_jintang", "jintang_to_qinian"}
    for name, sources, photos in (("qinian_to_jintang", qinian, jintang), ("jintang_to_qinian", jintang, qinian)):
        fold = report["folds"][name]
        assert fold["train_sources"] == sources
        assert fold["train_examples"] == len(sources) * 96
        assert tuple(fold["holdout"]) == photos
        assert fold["model_sha256"]["full"] != fold["model_sha256"]["without_detail"]


def test_same_inputs_and_per_photo_counts(report):
    labels = qc.LABELS
    outputs = (*labels, "uncertain")
    for fold in report["folds"].values():
        for groups in fold["holdout"].values():
            assert set(groups) == {"standard", "mild"}
            assert [r for r in groups["standard"]["rows"] if r["target"] == "reference"] == [
                r for r in groups["mild"]["rows"] if r["target"] == "reference"]
            for group in groups.values():
                rows = group["rows"]
                assert {(r["tile"], r["target"]) for r in rows} == {
                    (tile, label) for tile in range(24) for label in labels}
                for method in ("full", "without_detail", "baseline"):
                    summary = group["summary"][method]
                    assert summary["total"] == len(rows) == 96
                    assert summary["confusion"] == [
                        [sum(r["target"] == label and r[method] == pred for r in rows)
                         for pred in outputs] for label in labels]
                    assert summary["uncertain"] == sum(r[method] == "uncertain" for r in rows)
                    assert summary["correct"] == sum(r[method] == r["target"] for r in rows)
                    assert summary["accuracy"] == round(summary["correct"] / 96, 5)
                    assert summary["changed_as_reference"] == sum(
                        r["target"] != "reference" and r[method] == "reference" for r in rows)
                    assert summary["reference_as_changed"] == sum(
                        r["target"] == "reference" and r[method] in labels[1:] for r in rows)
                assert group["summary"]["baseline"]["uncertain"] == 0
                for label in labels:
                    hits = {key: {r["tile"] for r in rows if r["target"] == label and r[key] == label}
                            for key in ("full", "without_detail")}
                    full, masked = hits["full"], hits["without_detail"]
                    assert group["paired_detail"][label] == dict(
                        total=24, gained=len(full - masked), lost=len(masked - full), net=len(full) - len(masked))


def test_only_detail_columns_are_masked(monkeypatch):
    # Inspect the actual inputs to both fits using one public tile and its variants.
    sources = ("jintang/original.jpg",)
    stream = train.examples(sources, train.STANDARD, train.SEED)
    samples = [next(stream) for _ in range(4)]
    stream.close()
    monkeypatch.setattr(train, "examples", lambda *args: iter(samples))
    calls, original = [], train.train

    def record(rows):
        calls.append(rows)
        return original(rows)

    monkeypatch.setattr(train, "train", record)
    models, count = audit.fit(sources)
    assert count == 4
    full, masked = calls
    for (metrics, label), (reduced, truth), sample in zip(full, masked, samples, strict=True):
        assert metrics == qc.measure(sample[-1])
        assert label == truth == sample[2]
        assert reduced == dict(metrics, edge=0., detail_ratio=0.)
    assert all(row[4:6] == [0., 0.] for row in models["without_detail"]["weights"])


def test_cli_requires_explicit_write(tmp_path, monkeypatch):
    path = tmp_path / "transfer.json"
    monkeypatch.setattr(audit, "REPORT", path)
    monkeypatch.setattr(audit, "build", lambda: {"folds": {}})
    with pytest.raises(SystemExit, match="复算结果"):
        audit.main([])
    assert not path.exists()
    path.write_text("stale", encoding="utf-8")
    with pytest.raises(SystemExit, match="复算结果"):
        audit.main([])
    assert path.read_text("utf-8") == "stale"
    audit.main(["--write"])
    assert path.read_text("utf-8") == train.serialize({"folds": {}})
    audit.main([])
