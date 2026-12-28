"""逐项验证有无、部位和释读。所有回复均为公开存档或人工构造，禁止真实调用。"""
import base64
import hashlib
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import followup, store, vision_review
from backend.server import app
from backend.tests.test_detail_regions import register, select
from backend.tests.test_followup import make_case, new


def review(detail, claim, *, reason="图4补充了局部细节。", status="支持", prior=None, retake=True):
    previous = [{"id": "F1", "kind": "事实", "status": "支持",
                 "judgment": prior or claim, "evidence": "旧图中的局部纹理。"}]
    change = dict(clarity="可辨认", status=status, evidence=detail, judgment=claim, reason=reason)
    raw = {"evidence_ref": "test", "changes": {"F1": change}, "questions": []}
    return followup.validate_reply(raw, "test", previous, retake=retake)[0][0]


@pytest.mark.parametrize("detail,claim", [
    ("图4匾额中央可见蓝底金字。", "灰块仍完全覆盖匾额。"),
    ("图4匾额中央可见蓝底金字。", "匾额上没有灰块。"),
    ("图4匾额中央难以辨认字形。", "匾额上有金字。"),
    ("图4匾额中央可见两个金色大字“新年”。", "匾额写着“新年”。"),
    ("图4匾额中央可见三个金色大字“祈年殿”。", "匾额写着“新年”。"),
    ("图4匾额上缘的灰块已经消失。", "匾额被灰块遮挡。"),
    ("图4上沿未见裂痕。", "上沿出现裂纹。"),
    ("图４柱身并未出现裂纹。", "柱身有裂缝。"),
    ("图4左侧可见一道裂缝。", "左侧没有裂纹。"),
    ("图4梁头左侧有一道裂纹。", "梁头右侧有一道裂纹。"),
    ("图4柱脚左侧有一道裂纹。", "匾额左侧有一道裂缝。"),
    ("图4左侧有两条竖线。", "左侧仅有一条竖线。"),
    ("图4左侧有蓝色条纹。", "左侧是黄色条纹。"),
    ("图4左侧有一道竖线。图2中部可见裂纹。", "中部可见裂纹。"),
])
def test_unanchored_or_contradictory_findings(detail, claim):
    item = review(detail, claim)
    assert item["status"] == "证据不足"
    assert item["evidence"] == detail
    assert item["review_note"] == item["reason"]


@pytest.mark.parametrize("detail,claim", [
    ("图4右上角有一处红斑。", "右上角有红斑。"),
    ("图4左侧有蓝色纹理，右侧还有另一处红斑。", "右侧可见红斑。"),
    ("图4左侧比原图多一条黄线。", "左侧可见一条黄线。"),
    ("图4与图2相比，左侧多一条黄线。", "左侧可见一条黄线。"),
    ("图4匾额中央有灰色遮挡，边缘平直。", "灰块仍覆盖匾额。"),
    ("图4匾额中央未见灰块，金色字形可辨。", "匾额中央没有灰色遮挡。"),
    ("图4左侧有两条竖线。", "左侧可见2条竖线。"),
    ("图4左侧未见裂缝，但右侧有一条黄线。", "右侧黄线可辨。"),
])
def test_claim_with_consistent_visible_detail(detail, claim):
    assert review(detail, claim)["status"] == "支持"


@pytest.mark.parametrize("detail,claim,expected", [
    ("图4匾额中央灰块已被移除。", "匾额中央有灰色遮挡。", "证据不足"),
    ("图4匾额中央遮挡物已被完全移走。", "匾额中央仍被遮挡。", "证据不足"),
    ("图4匾额中央灰块未被移除。", "匾额中央仍有灰色遮挡。", "支持"),
    ("图4左侧为蓝色。", "左侧为红色。", "证据不足"),
    ("图4左侧为蓝色，右侧为红色。", "左侧为红色，右侧为蓝色。", "证据不足"),
    ("图4左侧为蓝色，右侧为红色。", "右侧为红色，左侧为蓝色。", "支持"),
    ("图4匾额为蓝色，柱身为红色。", "匾额为红色。", "证据不足"),
    ("图4匾额为蓝色，柱身为红色。", "柱身为红色。", "支持"),
])
def test_removed_objects_and_local_colors(detail, claim, expected):
    assert review(detail, claim, reason="图4局部边缘清晰。")["status"] == expected


def test_correction_can_reverse_previous_observation_but_must_match_current_crop():
    args = ("图4匾额中央可见蓝底金字，未见灰块。", "匾额中央未见灰块。")
    old = "匾额中央有灰色遮挡。"
    assert review(*args, prior=old)["status"] == "证据不足"
    assert review(*args, prior=old, status="修正", reason="原图含有灰色遮挡。")["status"] == "修正"
    assert review(*args, status="修正", reason="图4仍有灰色遮挡。")["status"] == "证据不足"
    assert review(args[0], old, status="修正", retake=False)["status"] == "证据不足"
    assert review("图2左侧未见裂纹。", "左侧有裂纹。", retake=False)["status"] == "证据不足"


@pytest.mark.parametrize("basis", ["图二左缘没有任何裂纹。", "图一左缘有一道裂纹。", "图二能看清。"])
def test_first_survey_also_abstains_without_support(basis):
    observer = {"claims": [{"id": "F1", "text": "左侧有裂痕。"}], "limitations": []}
    check = dict(claim_id="F1", verdict="支持", basis=basis, correction="")
    raw = dict(evidence_ref="ref", checks=[check], retake="无需")
    result = vision_review.validate(raw, "复核员", "ref", observer)
    assert result["checks"][0]["verdict"] == "证据不足"
    assert result["checks"][0]["review_note"] and result["retake"]
    assert check["verdict"] == "支持"


@pytest.mark.parametrize("detail,expected", [
    ("图4匾额中央没有任何灰块。", "证据不足"),
    ("图4匾额中央为蓝底金字，未见原来覆盖顶端的灰块。", "证据不足"),
    ("图4匾额中央仍有明显灰块。", "像素预警"),
])
def test_public_retake_through_api_and_report(tmp_path, monkeypatch, detail, expected):
    """只替换公开 F1 的依据。核对请求图像、原始回执、版本、汇总、决策入口。"""
    monkeypatch.setattr(store, "DB", tmp_path / "retake.db")
    public = Path(__file__).resolve().parents[2] / "frontend/public"
    fixture = json.loads((public / "examples/retake/retake-clear.json").read_text("utf-8"))
    call = fixture["retake_calls"][0][1]
    sources = call["request"]["input"]["images"]
    raw = call["response"]
    raw["changes"]["F1"]["evidence"] = detail
    responses = [c["response"] for c in fixture["survey"]["calls"]] + [raw]

    class Replay:
        name, style = "fixture", "chat"

        def __init__(self, **kwargs):
            pass

        async def describe_image(self, image, prompt, *, label, crop_url, extra_images=(), **kwargs):
            ctx = json.loads(label)
            images = (image, crop_url, *extra_images)
            hashes = [hashlib.sha256(base64.b64decode(u.split(",")[1])).hexdigest() for u in images]
            assert hashes == ctx.get("sha256", ctx.get("image_sha256"))
            reply = responses.pop(0)
            assert ctx["evidence_ref"] == reply["evidence_ref"]
            return json.dumps(reply)

    for module in (vision_review, followup):
        monkeypatch.setattr(module, "HTTPModel", Replay)
    with TestClient(app) as client:
        roots = [register(client, (public / src["original"].lstrip("/")).read_bytes())[0] for src in sources]
        root = roots[0]
        assert select(client, root, sources[0]["box"], name="匾额").is_success
        region = root + "/regions/1"
        assert client.post(region + "/survey").json()["state"] == "已完成"
        url = region + "/followups"
        request = dict(mode="补图", base_version=1, reason="核对遮挡", target_claim_id="F1")
        record = client.post(url, json=request).json()
        action = url + "/" + record["requests"][-1]["id"]
        body = dict(second_photo=sources[1]["photo_id"], second_box=sources[1]["box"], match="同一处")
        result = client.post(action + "/submit", json=body).json()
        assert not responses and result["requests"][-1]["state"] == "已完成"
        old, latest = result["versions"]
        assert old == record["versions"][0] and latest["items"][0]["status"] == "证据不足"
        assert latest["items"][0]["pixel_review"] == {
            "before": 64, "after": 0, "total": 64, "flagged": expected == "像素预警",
        }
        assert latest["image_sha256"] == call["request"]["input"]["sha256"]
        assert client.get(action + "/calls").json()[0]["response"] == raw
        report = client.get(root + "/report").json()["parts"][0]
        assert not report["supported"]
        expected_note = "64/64 格降至 0/64 格" if expected == "像素预警" else "有无说法不一致"
        assert any(expected_note in line for line in report["open"])
        project = client.post("/api/photo-projects/" + fixture["photo"], json={}).json()
        assert project["evidence"][0]["status"] == "证据不足"


def test_preexisting_record_is_screened_without_changing_history(tmp_path, monkeypatch):
    case = make_case(tmp_path / "old.db", monkeypatch)
    client, root, url, *_ = case
    new(case)
    photo = root.rsplit("/", 1)[1]
    with followup.database() as db:
        prior = followup.history(db, photo, 1)["versions"][0]
        prior["items"][0].update(evidence="左侧未见裂缝。", judgment="左侧有裂纹。")
        db.execute("UPDATE followup_versions SET data=?", (json.dumps(prior),))
    report = client.get(root + "/report").json()["parts"][0]
    assert not report["supported"] and "有无说法不一致" in report["open"][0]
    assert not followup.archive_summary(photo)["parts"][0]["supported"]
    from backend.collab.evidence import review as pending_review
    pending = pending_review(photo, 1)["parts"][0]["pending"]
    assert pending[0]["id"] == "F1" and pending[0]["status"] == "证据不足"
    assert report["evidence_history"][0]["items"] == prior["items"]
    assert "有无说法不一致" in report["evidence_history"][0]["review_notes"]["F1"]
    project = client.post("/api/photo-projects/" + photo, json={}).json()
    assert project["evidence"][0]["status"] == "证据不足"
    assert client.get(url).json()["versions"] == [prior]
