"""The archived counters must remain independently checkable without the private QA workspace."""
from hashlib import sha256
import json
from pathlib import Path

from PIL import Image
import pytest

from scripts import audit_quality_holdout as audit


@pytest.fixture()
def report():
    return json.loads(audit.REPORT.read_text("utf-8"))


def test_single_generator_matches_original_in_memory(monkeypatch):
    from scripts import train_capture_quality as single
    from scripts.audit_capture_transfer import CONDITIONS

    # Uneven dimensions catch incorrect rounding and dropped pixels at the grid boundary.
    im = Image.frombytes("RGB", (433, 293), bytes(i % 251 for i in range(433 * 293 * 3)))
    tiles = list(audit.grid(im))
    assert sum(t.width * t.height for _, t in tiles) == im.width * im.height
    monkeypatch.setattr(single, "crops", lambda _: iter(tiles))
    assert CONDITIONS == dict(standard=(single.STANDARD, 9468), mild=(single.MILD, 9469))
    for ranges, seed in CONDITIONS.values():
        reference = single.examples(["synthetic"], ranges, seed)
        observed = audit.single_examples(tiles, ranges, seed)
        for (_, n, label, factor, expected), (index, name, value, tile) in zip(reference, observed, strict=True):
            assert (index, name, value) == (n, single.qc.LABELS[label], factor)
            assert tile.tobytes() == expected.tobytes()


def test_no_inputs_required_for_default_replay(monkeypatch, capsys):
    read = Path.read_text

    def report_only(path, *args, **kwargs):
        assert path == audit.REPORT
        return read(path, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", report_only)
    monkeypatch.setattr(audit, "evaluation", lambda: pytest.fail("default must not invoke inference"))
    audit.main([])
    assert "仅复算封存表" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        audit.main(["--images", "--init"])
    with pytest.raises(SystemExit):
        audit.main(["--init"])


def test_source_split_and_reconciliation(report):
    audit.verify(report)
    assert report["buildings"] == {"A": "sceaux", "B": "sceaux", "courtyard": "courtyard"}
    assert len(set(report["photos"].values())) == 3
    for source, result in report["results"].items():
        for task, levels, count in [("single", ["standard", "mild"], 96),
                                    ("pair", ["standard", "mild", "stress"], 168)]:
            assert set(result[task]) == set(levels)
            for level in levels:
                group = result[task][level]
                rows = report["trials"][source][task][level]
                assert len(rows) == count
                assert group["model_only"] - group["baseline_only"] == (
                    group["model"]["correct"] - group["baseline"]["correct"])
                assert sum(group["reasons"].values()) == group["model"]["deferred"]
                for column, name in [("output", "model"), ("baseline", "baseline")]:
                    summary = group[name]
                    assert summary["total"] == count
                    assert summary["correct"] == sum(r[column] == r["target"] for r in rows)
                    assert summary["deferred"] == sum(r[column] == "uncertain" for r in rows)
                    assert summary["wrong"] == sum(r[column] not in ("uncertain", r["target"]) for r in rows)
                    if task == "pair":
                        assert summary["reversed"] == sum(
                            {r[column], r["target"]} in ({"sharper", "softer"}, {"lighter", "darker"})
                            for r in rows)
        for name, group in result["controls"].items():
            rows = report["trials"][source]["controls"][name]
            assert group["total"] == group["correct"] + group["wrong"] == len(rows) == 24
            assert group["correct"] == sum(r["output"] == "uncertain" or (
                name == "shift" and r["output"] == "stable") for r in rows)


def test_archive_has_only_non_image_values(report):
    assert set(report) == {"version", "buildings", "labels", "models", "photos", "methods",
                           "results", "trials", "trial_sha256"}
    for key in ("methods", "models", "photos"):
        for value in report[key].values():
            assert len(value) == 64 and len(bytes.fromhex(value)) == 32
    assert report["methods"]["audit"] == sha256(Path(audit.__file__).read_text("utf-8").encode()).hexdigest()
    raw = json.dumps(report)
    assert all(s not in raw for s in ("/", "\\", "base64", "values", ".jpg", ".JPG", "data:"))
    for source in report["trials"].values():
        for task in ("single", "pair", "controls"):
            for rows in source[task].values():
                assert all(set(row) <= {"id", "tile", "target", "factor", "baseline", "output",
                                        "reason", "score"} for row in rows)


def test_missing_tile_or_changed_factor_fails_replay(report):
    rows = report["trials"]["B"]["pair"]["mild"]
    first = rows.pop(0)
    with pytest.raises(ValueError, match="双图顺序"):
        audit.verify(report)
    rows.insert(0, first)
    report["trials"]["A"]["factors"]["A#00"]["standard"][0] = .125
    with pytest.raises(ValueError, match="逐项摘要"):
        audit.verify(report)


def test_false_summary_and_failed_rerun_detected(report, monkeypatch):
    report["results"]["A"]["single"]["standard"]["model"]["wrong"] += 1
    with pytest.raises(ValueError, match="逐项统计"):
        audit.verify(report)
    monkeypatch.setattr(audit, "evaluation", lambda: report)
    with pytest.raises(ValueError, match="完整推理"):
        audit.main(["--images"])


def test_published_tables_match_each_group(report):
    document = audit.REPORT.with_suffix(".md").read_text("utf-8")
    names = {"standard": "标准", "mild": "轻度", "stress": "压力"}
    for source, result in report["results"].items():
        for task in ("single", "pair"):
            for level, group in result[task].items():
                values = [source, names[level]]
                for name in ("model", "baseline"):
                    values.append(" / ".join(str(group[name][k]) for k in ("correct", "wrong", "deferred")))
                values.append(f"{group['model_only']} / {group['baseline_only']}")
                values.append(" / ".join(str(group[k]["changed_as_reference"]) for k in ("model", "baseline")))
                assert document.count("| " + " | ".join(values) + " |") == 1
