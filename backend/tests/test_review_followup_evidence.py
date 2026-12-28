"""定向补拍只引用意见来源版，文字数量须与同一部位的证据一致。"""
import json

import pytest
from fastapi.testclient import TestClient

from backend import followup, store, vision_review
from backend.server import app
from backend.tests.test_detail_regions import patterned_image, register, select
from backend.tests.test_followup_support import review


@pytest.mark.parametrize("basis,claim,expected", [
    ("一道", "三条", "证据不足"),
    ("十一条", "一条", "证据不足"),
    ("二十一道", "十一道", "证据不足"),
    ("两道", "2条", "支持"),
    ("十一条", "11条", "支持"),
    ("二十道", "２０道", "支持"),
])
def test_crack_counts_keep_whole_numbers_and_equivalent_units(basis, claim, expected):
    item = review(f"图4左侧有{basis}裂缝。", f"左侧可见{claim}裂纹。")
    assert item["status"] == expected
    if expected == "证据不足":
        assert "数量不一致" in item["review_note"]


def test_counts_stay_with_their_location_and_match_the_first_review_too():
    detail = "图4左侧有十一道裂纹，右侧有一条裂纹。"
    assert review(detail, "左侧有一条裂缝。")["status"] == "证据不足"
    assert review(detail, "右侧有一道裂缝。")["status"] == "支持"
    observer = dict(claims=[dict(id="F1", text="左侧有一条裂纹。")], limitations=[])
    check = dict(claim_id="F1", verdict="支持", basis="图二左侧有十一道裂缝。", correction="")
    raw = dict(evidence_ref="test", checks=[check], retake="无需")
    result = vision_review.validate(raw, "复核员", "test", observer)
    assert result["checks"][0]["verdict"] == "证据不足"
    assert check["verdict"] == "支持"


class Replay:
    name, style = "local-fixture", "chat"

    def __init__(self, *, vision):
        assert vision

    async def describe_image(self, *args, label, **kwargs):
        context = json.loads(label)
        if "previous" in context:
            assert [i["id"] for i in context["previous"]] == ["H1"]
            change = dict(clarity="看不清", status="证据不足", evidence="图4右侧模糊。",
                          judgment="右侧轮廓仍待核。", reason="裁剪细节不足。")
            reply = dict(changes={"H1": change}, questions=[])
        elif "observer_opinion" in context:
            reply = dict(checks=[
                dict(claim_id="F1", verdict="支持", basis="图二左侧可见蓝色竖线。", correction=""),
                dict(claim_id="H1", verdict="证据不足", basis="右侧轮廓模糊。", correction=""),
            ], retake="地面变焦")
        else:
            reply = dict(facts=["左侧有蓝色竖线。"], hypotheses=["右侧可能有缺损。"], limitations=[])
        return json.dumps(dict(reply, evidence_ref=context["evidence_ref"]))


@pytest.fixture
def retakes(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB", tmp_path / "retakes.db")
    for module in (vision_review, followup):
        monkeypatch.setattr(module, "HTTPModel", Replay)
    with TestClient(app) as client:
        root, photo = register(client, patterned_image(128, 96))
        _, second = register(client, patterned_image(96, 128))
        box = dict(left=.1, top=.2, right=.8, bottom=.7)
        assert select(client, root, box).is_success
        region = root + "/regions/1"
        assert client.post(region + "/survey").json()["state"] == "已完成"
        url = region + "/followups"

        def submit(base):
            req = dict(mode="补图", reason="核对右侧", target_claim_id="H1", base_version=base)
            request = client.post(url, json=req).json()["requests"][-1]
            body = dict(second_photo=second["photo_id"], second_box=dict(box, left=.1 * base), match="同一处")
            result = client.post(url + "/" + request["id"] + "/submit", json=body).json()
            assert result["requests"][-1]["state"] == "已完成"
            return result["versions"]

        yield client, photo["photo_id"], submit


def save_legacy_version(photo, version):
    # 模拟缺少逐条来源字段的历史数据。仅修改本例 tmp_path 内的模拟库。
    with followup.database() as db:
        db.execute("UPDATE followup_versions SET data=? WHERE photo=? AND seq=1 AND version=?",
                   (followup.pack(version), photo, version["version"]))


def test_repeated_targeted_review_preserves_legacy_origin(retakes):
    client, photo, submit = retakes
    initial, old = submit(1)
    project = "/api/photo-projects/" + photo
    assert client.post(project, json={}).is_success
    inherited = old["items"][0]
    del inherited["evidence_sources"], inherited["source_version"]
    save_legacy_version(photo, old)
    _, _, latest = submit(2)
    synced = client.post(project + "/sync")
    assert synced.is_success, synced.text
    fact, hypothesis = synced.json()["evidence"]
    assert fact["source_version"] == 1 and fact["images"] == initial["images"]
    assert hypothesis["source_version"] == 3 and hypothesis["images"] == latest["images"]
    with followup.database() as db:
        saved = db.execute("SELECT data FROM followup_versions WHERE photo=? AND seq=1 AND version=2",
                           (photo,)).fetchone()[0]
    assert json.loads(saved) == old


@pytest.mark.parametrize("problem", ["missing", "duplicate", "empty", "unknown", "conflicting", "malformed"])
def test_explicit_broken_links_are_not_replaced_by_whole_version(retakes, problem):
    client, photo, submit = retakes
    _, old = submit(1)
    fact, hypothesis = old["items"]
    if problem == "empty":
        fact["evidence_sources"] = []
    elif problem == "unknown":
        fact["id"] = "F9"
        del fact["evidence_sources"], fact["source_version"]
    elif problem == "conflicting":
        fact["source_version"] = 2
    elif problem == "malformed":
        fact["evidence_sources"] = [{}]
    else:
        refs = hypothesis["evidence_sources"]
        hypothesis["evidence_sources"] = [refs[0]] * (2 if problem == "duplicate" else 1)
    save_legacy_version(photo, old)
    if problem in {"empty", "unknown", "conflicting", "malformed"}:
        submit(2)
        part = client.get("/api/detail-photos/" + photo + "/report").json()["parts"][0]
        assert not part["supported"] and fact["id"] in part["open"][0]
        assert "请人工核对" in part["open"][0] and "VNone" not in part["open"][0]
        assert fact["id"] in part["evidence_history"][-1]["review_notes"]
    assert client.post("/api/photo-projects/" + photo, json={}).status_code == 409


def test_reversed_complete_links_retain_source_image_order(retakes):
    client, photo, submit = retakes
    _, old = submit(1)
    old["items"][1]["evidence_sources"].reverse()
    save_legacy_version(photo, old)
    state = client.post("/api/photo-projects/" + photo, json={}).json()
    assert state["evidence"][1]["images"] == old["images"]
