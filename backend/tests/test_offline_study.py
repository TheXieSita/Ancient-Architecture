from copy import deepcopy
import json

import pytest

from backend import lingling_knowledge as kb
from scripts import audit_crop_reader, render_local_study as study


@pytest.mark.parametrize("query,card,requires", [
    ("在哪里用本机局部盲读，会保留全图吗", "manual.crop_read", "不会写入正式报告"),
    ("之前拍的照片很模糊，怎么检查拍摄质量", "manual.capture_quality", "对照两次拍摄"),
    ("现场复拍记录怎么交接给别人", "manual.field_sheet", "无图 JSON"),
    ("无图 JSON 怎么放回案卷", "manual.field_sheet", "原片需另行核查"),
])
def test_actions_have_manual_citations(query,card,requires):
    first = kb.retrieve(query)[0]
    assert first.id == card and requires in first.text


def test_image_binding_and_unfiltered_votes():
    records, stats = study.audit()
    assert len(records)==8
    assert [stats[k]["calls"] for k in study.ARMS]==[8,16,8]
    assert [stats[k]["issued"] for k in study.ARMS]==[8,5,8]
    assert [stats[k]["yes"] for k in study.ARMS]==[3,1,11]
    assert sum(s["claims"] for s in stats.values())==59
    assert sum(s["split"] for s in stats.values())==5
    assert records[0]["runs"]["review"]["assertions"] and records[0]["screen"]["flagged"]
    assert all(not r["screen"] for r in records[1:])


def test_annotated_claim_must_match_record(monkeypatch):
    original = study.read
    altered = deepcopy(original("vision-panel.json"))
    altered["rows"][0]["statements"][0] = "different"
    monkeypatch.setattr(study,"read", lambda name: altered if name=="vision-panel.json" else original(name))
    with pytest.raises(ValueError, match="盲核陈述"):
        study.audit()


def test_current_profile_fixture():
    report = study.read("crop-reader-eval.json")
    result = audit_crop_reader.verify(report)
    assert sorted(result["skipped"]) == ["flat", "wide-mask"]
    assert result["succeeded"] + len(result["failed"]) == 6
