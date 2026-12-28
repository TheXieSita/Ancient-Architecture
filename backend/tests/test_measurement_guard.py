"""Visible details are not a calibration, material certificate or diagnosis."""
from copy import deepcopy
import json

import pytest

from backend import crop_reader, followup, photo_project, vision_review
from backend.collab.evidence import review as pending_review
from backend.evidence_check import photo_issue, support_issue
from backend.tests.test_followup import form, make_case, new
from backend.tests.test_followup_support import review


def observe(*facts):
    raw = dict(evidence_ref="test", facts=list(facts), hypotheses=[], limitations=[])
    return vision_review.validate(raw, "看图员", "test", None)


@pytest.mark.parametrize("text", [
    "左侧裂缝宽五厘米。", "裂缝深度为五点六毫米。", "宽零点五公分。", "厚半寸。",
    "左侧裂缝宽 ５ ｍ ｍ。", "裂缝最大宽度 ０．３㎝。", "缝长约２．５ 米。",
    "裂缝宽二点5 MM。", "裂缝宽0.8－1.2mm。", "宽约 50 μm。", "不足一尺。",
    "裂缝宽度（ｍｍ）：５。", "缺损面积（m²）为3。",
    "开口约三尺五寸。", "缝深为毫米级。", "柱高两米多。", "宽度不到 5 cm。",
    "裂缝长约两英尺。", "缺损面积达5平方米。", "缺损共０．５㎡。", "脱落约十平方厘米。",
    "破损面积 2.5 m²。", "掉漆达 12 CM^2。", "体积约 3 立方米。", "构件重五公斤。",
    "构件质量为２．５㎏。", "匾额重 20 kg。", "构件重三十斤。", "该石块重半吨。",
    "左侧未见宽五厘米的裂缝。", "裂缝宽度并非5cm。", "不超过两毫米。",
    "依据图中的尺子测得裂缝宽三厘米。", "裂缝像一条宽５毫米的细线。",
])
def test_physical_values_are_not_photo_facts(text):
    assert "核定尺度" in photo_issue(text)
    current, = observe(text)["claims"]
    assert current["kind"] == "推测" and current["text"] == text
    assert current["boundary_note"] == photo_issue(text)
    item = review("图4左侧有一条裂缝。", text, prior="左侧有裂纹。")
    assert item["status"] == "证据不足" and item["kind"] == "推测"
    assert "核定尺度" in item["review_note"] and text not in item["judgment"]


@pytest.mark.parametrize("text", [
    "左侧有五处裂痕。", "左侧有５条裂缝。", "图4左侧有五条金色细线。",
    "左侧裂缝在裁剪中宽5像素。", "左侧裂缝宽 ５ ＰＸ。", "左侧有 5 个像素的蓝线。",
    "近旁有一把尺。", "左侧能看见标尺的刻度。", "左侧有金色木纹。",
    "左侧有类似木纹的条纹。", "左侧的裂纹细如发丝。", "左侧裂缝像细线。",
    "左侧未见裂缝。", "左侧有金属般的光泽和蓝色条纹。", "左侧有米色斑点。",
])
def test_visual_sizes_counts_colours_and_similes_stay_visible(text):
    assert photo_issue(text) is None
    assert observe(text)["claims"][0]["kind"] == "事实"
    evidence = "图４" + text.removeprefix("图4")
    assert review(evidence, text)["status"] == "支持"


@pytest.mark.parametrize("text,word", [
    ("匾额由纯金制成。", "材质"), ("左侧把手为铜制。", "材质"), ("门板是实木的。", "材质"),
    ("柱脚由花岗岩砌成。", "材质"), ("裂缝由地基沉降造成。", "病因"),
    ("白斑是雨水侵蚀所致。", "病因"), ("裂缝是冻融引起的。", "病因"),
])
def test_surface_does_not_establish_material_or_cause(text, word):
    fact, guess = observe("左侧有一道裂纹。", text)["claims"]
    assert (fact["id"], guess["id"]) == ("F1", "H1")
    assert word in guess["boundary_note"]
    assert word in review("图4左侧有一道新裂纹。", text, status="修正")["review_note"]


@pytest.mark.parametrize("status", ["支持", "修正"])
@pytest.mark.parametrize("retake", [True, False])
def test_repeated_unit_in_basis_never_counts_as_independent_support(status, retake):
    basis = "图4左侧裂缝据尺子测得宽五厘米。"
    item = review(basis, "左侧裂缝宽5cm。", prior="左侧有裂痕。", retake=retake, status=status)
    assert item["status"] == "证据不足" and item["evidence"] == basis
    assert "核定尺度" in item["review_note"]
    assert review(basis, "左侧有裂痕。", retake=retake, status=status)["status"] == "证据不足"


def test_correction_can_remove_the_unverified_quantity_without_rewriting_the_past():
    previous = "左侧裂缝宽五厘米。"
    basis = "图2称裂缝宽五厘米，图4左侧见一条裂缝。"
    assert review(basis, "左侧有裂纹。", prior=previous)["status"] == "证据不足"
    clean = review(basis, "左侧有裂纹。", prior=previous, status="修正", reason="未核定尺度。")
    assert clean["status"] == "修正" and clean["previous"] == previous
    assert review("图4左侧有裂纹。", "左侧有裂纹。", reason="图4显示裂纹宽五厘米。")["status"] == "证据不足"


@pytest.mark.parametrize("status", ["支持", "修正"])
def test_first_review_does_not_accept_physical_claim_or_correction(status):
    physical = "上方裂痕宽５毫米。"
    observer = observe(physical if status == "支持" else "上方可见裂痕。")
    claim, = observer["claims"]
    check = dict(claim_id=claim["id"], verdict=status, basis="图二上部有一道裂痕。",
                 correction=physical if status == "修正" else "")
    raw = dict(evidence_ref="test", checks=[check], retake="无需")
    saved = deepcopy(raw)
    validated = vision_review.validate(raw, "复核员", "test", observer)
    result, = validated["checks"]
    assert result["verdict"] == "证据不足" and result["correction"] == ""
    assert "核定尺度" in result["review_note"] and validated["retake"]
    assert raw == saved


def test_reader_separates_visible_pixels_and_unverified_measurements():
    raw = dict(evidence_ref="test", facts=["左侧可见木纹。", "木纹间距为 ３ mm。"],
               hypotheses=[], limitations=[])
    reading = crop_reader.review_material(crop_reader.separate_reading(json.dumps(raw), "test"))
    assert reading["statements"] == raw["facts"][:1] and reading["guesses"] == raw["facts"][1:]


def test_retake_api_preserves_raw_and_screened_versions(tmp_path, monkeypatch):
    case = make_case(tmp_path / "retake.db", monkeypatch)
    client, root, url, *_ = case
    first = client.get(url).json()["versions"][0]
    action = new(case)
    replies = []

    async def replay(*args, label, **kwargs):
        packet = json.loads(label)
        changes = {i["id"]: dict(clarity="可辨认", status="修正", evidence="图4左侧见一条裂缝。",
                                  judgment="裂缝宽五厘米。", reason="补图更清晰。")
                   for i in packet["previous"]}
        replies.append(dict(evidence_ref=packet["evidence_ref"], changes=changes, questions=[]))
        return json.dumps(replies[-1])

    monkeypatch.setattr(followup.HTTPModel, "describe_image", replay)
    versions = client.post(action + "/submit", json=form(case)).json()["versions"]
    assert len(versions) == 2 and versions[0] == first and len(replies) == 1
    assert all(item["status"] == "证据不足" for item in versions[-1]["items"])
    assert client.get(action + "/calls").json()[0]["response"] == replies[0]
    assert not client.get(root + "/report").json()["parts"][0]["supported"]


def test_historical_measurement_is_open_in_report_review_and_teaching(tmp_path, monkeypatch):
    case = make_case(tmp_path / "historical.db", monkeypatch)
    client, root, url, *_ = case
    new(case)
    photo = root.rsplit("/", 1)[1]
    with followup.database() as db:
        prior = followup.history(db, photo, 1)["versions"][0]
        prior["items"][0].update(evidence="左侧可见一条裂纹。", judgment="左侧裂纹宽 5cm。")
        db.execute("UPDATE followup_versions SET data=? WHERE photo=?", (json.dumps(prior), photo))
    part = client.get(root + "/report").json()["parts"][0]
    assert not part["supported"] and "核定尺度" in part["open"][0]
    assert not followup.archive_summary(photo)["parts"][0]["supported"]
    assert part["evidence_history"][0]["items"] == prior["items"]
    assert "核定尺度" in part["evidence_history"][0]["review_notes"]["F1"]
    assert pending_review(photo, 1)["parts"][0]["pending"][0]["status"] == "证据不足"
    state = client.post("/api/photo-projects/" + photo, json={}).json()
    evidence = photo_project.PhotoCouncil(state).use_tool("investigation_records", {}, "勘察员")["result"]
    assert evidence[0]["status"] == "证据不足" and evidence[0]["kind"] == "推测"
    assert client.get(url).json()["versions"] == [prior]

    # Simulate a teaching snapshot that predates the measurement guard.
    with photo_project.connect() as db:
        old = photo_project.read(db, photo)
        old["evidence"][0].update(status="支持", kind="事实", judgment="左侧裂纹宽 5cm。")
        old["evidence_digest"] = photo_project.digest(old["evidence"])
        photo_project.save(db, old)
    project = "/api/photo-projects/" + photo
    stale = client.get(project).json()
    assert stale["stale"] and stale["evidence"][0]["status"] == "证据不足"
    assert stale["evidence_digest"] == old["evidence_digest"]
    with photo_project.connect() as db:
        assert photo_project.read(db, photo) == old
    synced = client.post(project + "/sync").json()
    assert not synced["stale"] and synced["evidence"] == evidence
    assert synced["decisions"][-1]["previous_evidence"] == old["evidence"]


@pytest.mark.parametrize("word", ["灰色方形遮罩", "灰色蒙层", "灰色蒙版", "灰色掩膜", "灰色马赛克", "灰色色块"])
def test_visible_mask_and_its_negation_cannot_both_be_supported(word):
    assert support_issue("图4左侧未见" + word, "左侧仍有" + word, retake=True)
    assert support_issue("图4左侧可见" + word, "左侧仍有" + word, retake=True) is None
