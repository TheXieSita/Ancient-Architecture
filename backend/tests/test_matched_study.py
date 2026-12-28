"""Archived evidence must replay offline without an inference engine or personal data."""
from copy import deepcopy

import pytest

from scripts import audit_crop_reader, vision_panel as study
from backend.crop_reader import review_material


def test_same_prompt_real_images_and_independent_votes():
    rows, totals, panel, _ = study.audit()
    assert totals["unique"] == 54 and totals["agreement"] == 48
    assert totals["repeated"] == 8
    assert totals["pairs"] == {"equal": 4, "more":4}
    for key, expected in {"frame":(24,2,18,3,1), "patch":(24,7,2,11,4), "reader":(10,6,1,2,1)}.items():
        d = totals["summary"][key]
        assert tuple(d[k] for k in ("claims","yes","no","unclear","split")) == expected
    assert sum(len(item["refs"]) for g in panel["batches"] for item in g["items"]) == 58
    data = study.load("reader-final")
    final = audit_crop_reader.verify(data, require_trace=True)
    assert final["skipped"] == ["wide-mask","flat"] and final["succeeded"] == 6
    moved = 0
    for row in data["results"]:
        before = rows[row["id"],"reader"]["product"]
        if not before["ran"]:
            continue
        post = review_material(before)
        moved += len(before["statements"]) - len(post["statements"])
        for key in ("statements","guesses","limits"):
            assert post[key] == row["result"][key]
    assert moved == 2


def test_raw_input_and_answer_must_match_reader():
    original = study.load("reader-trace")
    for key in ["prompt","input_sha256"]:
        data = deepcopy(original)
        data["results"][1]["trace"][key] += "changed"
        with pytest.raises(ValueError,match="请求不一致"):
            audit_crop_reader.verify(data,require_trace=True)
    data = deepcopy(original)
    data["results"][1]["result"]["statements"][0] = "换掉原话"
    with pytest.raises(ValueError,match="原答"):
        audit_crop_reader.verify(data,require_trace=True)


def test_refuse_apparently_matched_run_with_changed_prompt(monkeypatch):
    load = study.load
    altered = load("vision-matched")
    altered["results"][1]["calls"][0]["local"]["system"] += "改写提示"
    monkeypatch.setattr(study,"load",lambda name: altered if name=="vision-matched" else load(name))
    with pytest.raises(ValueError,match="提示"):
        study.collect()
