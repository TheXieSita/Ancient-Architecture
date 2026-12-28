"""祈年殿三分钟案例的静态数据契约，可离线验证。"""
import hashlib
import json
import re
from pathlib import Path

import pytest
from PIL import Image, ImageOps

from backend.detail_regions import Box


PUBLIC = Path(__file__).resolve().parents[2] / "frontend" / "public"
ARCHIVE = PUBLIC / "examples/retake/retake-clear.json"
OBSERVER = "survey.calls[0]"
REVIEWER = "survey.calls[1]"
FOLLOWUP = "retake_calls[0][1]"
CHANGE = "changes.F1."

# 各引用必须指向指定调用的原始字段，不能换成内容相同的派生意见。
QUOTES = {
    "v1_observer_f1": (OBSERVER, "before", {"json_path": "facts[0]"}),
    "v1_reviewer_f1": (REVIEWER, "before", {
        "json_path": "checks[0].basis", "verdict_path": "checks[0].verdict",
    }),
    "v2_followup_judgment": (FOLLOWUP, "after", {
        "json_path": CHANGE + "judgment", "status_path": CHANGE + "status",
        "clarity_path": CHANGE + "clarity",
    }),
    "v2_followup_evidence": (FOLLOWUP, "after", {"json_path": CHANGE + "evidence"}),
    "v2_followup_reason": (FOLLOWUP, "after", {"json_path": CHANGE + "reason"}),
}


@pytest.fixture(scope="module")
def case():
    return json.loads(ARCHIVE.read_text(encoding="utf-8"))


def resolve(data, path):
    for field in path.split("."):
        match = re.fullmatch(r"([A-Za-z_]\w*)((?:\[\d+\])*)", field)
        assert match, f"无效的引用路径 {path}"
        data = data[match[1]]
        for index in re.findall(r"\d+", match[2]):
            data = data[int(index)]
    return data


def asset(url):
    assert url.startswith("/examples/")
    path = PUBLIC / url[1:]
    assert path.is_file(), f"缺少静态素材 {url}"
    return path


def test_preserved_archive(case):
    # 指纹来自 25df44a 的完整档案，涵盖原始请求、响应、失败记录和旧版校注。
    keys = ("name", "photo", "region", "source", "survey", "follow", "repairs", "credits", "retake_calls")
    original = {key: case[key] for key in keys}
    original["edition"] = {key: case["edition"][key] for key in ("method", "supported", "open")}
    payload = json.dumps(original, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    assert hashlib.sha256(payload.encode()).hexdigest() == (
        "a4e2aa94730f81ed8c64f4130ec36b7bea504acd7801d57742d681f14cef0da1"
    )


def test_overview(case):
    overview = case["overview"]
    assert overview["building_name"] == "北京天坛 · 祈年殿"
    assert overview["era_and_type"] == "明清皇家祭坛 · 三重檐攒尖顶圆形木构殿堂"
    assert overview["original"] == "/examples/qinian/wide.jpg"
    assert overview["crop"] == "/examples/qinian/wide-crop.png"
    assert overview["credit"] == "Fong Chen（Charlie fong），2010，公有领域"
    assert overview["source"] == case["credits"][0]["source"]
    assert overview["box"] == case["source"]["box"]
    assert overview["pixels"] == case["source"]["pixels"]
    assert overview["intro"].strip()
    for year, side in (("2010", "before"), ("2008", "after")):
        filename = Path(case["guided"]["photo_pair"][side]["original"]).name
        assert year in overview["derived_note"] and filename in overview["derived_note"]
    guide = overview["detail_guide"]
    assert guide["title"] == "观察部位：上层檐下竖匾（R-01）"
    assert guide["summary"].strip()
    assert len(guide["watch_points"]) == 3
    assert all(point.strip() for point in guide["watch_points"])


@pytest.mark.parametrize(("side", "image_index", "year"), [("before", 0, "2010"), ("after", 1, "2008")])
def test_photo_provenance(case, side, image_index, year):
    photo = case["guided"]["photo_pair"][side]
    recorded = case["follow"]["versions"][1]["images"][image_index]
    assert {key: photo[key] for key in recorded} == recorded
    if side == "before":
        assert {key: photo[key] for key in case["source"]} == case["source"]
    assert photo["role"].strip() and photo["short_label"].strip()
    assert year in photo["year_note"]
    assert hashlib.sha256(asset(photo["original"]).read_bytes()).hexdigest() == photo["photo_id"]
    with Image.open(asset(photo["thumbnail"])) as thumbnail:
        thumbnail.verify()


@pytest.mark.parametrize(("side", "full_size", "crop_size"), [
    ("overview", (3000, 2000), (519, 232)),
    ("before", (3000, 2000), (519, 232)),
    ("after", (3888, 2592), (1070, 584)),
])
def test_actual_crop(case, side, full_size, crop_size):
    photo = case["overview"] if side == "overview" else case["guided"]["photo_pair"][side]
    if side != "overview":
        assert tuple(photo["crop_size"]) == crop_size
    with Image.open(asset(photo["original"])) as source, Image.open(asset(photo["crop"])) as crop:
        original = ImageOps.exif_transpose(source)
        assert original.size == (photo["width"], photo["height"]) == full_size
        pixels = Box.model_validate(photo["box"]).pixels(*original.size)
        assert pixels == photo["pixels"]
        expected = original.crop(pixels).convert("RGB")
        assert expected.size == crop.size == crop_size
        assert expected.tobytes() == crop.convert("RGB").tobytes()


def test_related_examples(case):
    examples = case["guided"]["related_examples"]
    assert {key: item["href"] for key, item in examples.items()} == {
        "gray_house_3d": "/?viewer=sample&revision=refined",
        "song_hall_3d": "/?viewer=sample",
        "tingyu_scene": "/?scene=tingyu",
        "raw_archive": "/?case=retake-clear",
    }
    assert examples["gray_house_3d"]["note"] == "独立原创 3D 教学示例，非祈年殿案例生成"


@pytest.mark.parametrize(("key", "preview", "model"), [
    ("gray_house_3d", "gray-house-preview.png", "gray-house-refined.glb"),
    ("song_hall_3d", "song-hall-preview.png", "song-hall.glb"),
])
def test_related_model_assets(case, key, preview, model):
    example = case["guided"]["related_examples"][key]
    assert example["preview"] == "/examples/" + preview
    with Image.open(asset(example["preview"])) as image:
        image.verify()
    with asset("/examples/" + model).open("rb") as glb:
        assert glb.read(4) == b"glTF"


def test_quote_refs(case):
    refs = case["guided"]["ai_quote_refs"]
    assert len(refs) == len(QUOTES)
    assert {ref["id"] for ref in refs} == QUOTES.keys()
    for ref in refs:
        call_path, side, fields = QUOTES[ref["id"]]
        call = resolve(case, call_path)
        assert ref["call_id"] == call["id"]
        assert ref["model"] == call["model"]
        assert ref["role"] == call["role"]
        assert ref["claim_id"] == "F1"
        assert ref["stage"] == ("V1" if side == "before" else "V2")
        assert ref["evidence_side"] == side
        assert ref.keys() == {"id", "stage", "role", "model", "call_id", "claim_id", "evidence_side", *fields}
        for key, suffix in fields.items():
            assert ref[key] == f"{call_path}.response.{suffix}"
            assert resolve(case, ref[key]).strip()


def test_verbatim_anchor_and_status(case):
    refs = {ref["id"]: ref for ref in case["guided"]["ai_quote_refs"]}
    anchor, = case["guided"]["misjudgment_anchors"]
    assert anchor["id"] == "anchor_f1_verbatim_reuse"
    assert anchor["claim_id"] == "F1"
    assert anchor["before_call_ids"] == [refs[key]["call_id"] for key in ("v1_observer_f1", "v1_reviewer_f1")]
    judgment = refs["v2_followup_judgment"]
    assert anchor["after_call_id"] == judgment["call_id"]
    expected = [
        (refs["v1_observer_f1"]["json_path"], judgment["json_path"]),
        (refs["v1_reviewer_f1"]["json_path"], refs["v2_followup_evidence"]["json_path"]),
    ]
    for match, (before, after) in zip(anchor["verbatim_matches"], expected, strict=True):
        assert (match["before_path"], match["after_path"]) == (before, after)
        assert match["label"].strip()
        assert resolve(case, before) == resolve(case, after)
    assert anchor["contradictory_reason_path"] == refs["v2_followup_reason"]["json_path"]
    actual = {
        "from": resolve(case, refs["v1_reviewer_f1"]["verdict_path"]),
        "to": resolve(case, judgment["status_path"]),
        "clarity": resolve(case, judgment["clarity_path"]),
    }
    assert anchor["status_flip"] == actual == {"from": "证据不足", "to": "支持", "clarity": "可辨认"}


def test_disclosure_and_checkpoints(case):
    guided = case["guided"]
    assert (guided["version"], guided["duration_minutes"]) == (1, 3)
    assert guided["disclosure_rule"] == "before_reveal_hide_annotations"
    checkpoints = guided["checkpoints"]
    for key, answer in (("observe_detail", "cant_tell_occluded"), ("spot_ai_error", "reused_old_occlusion")):
        checkpoint = checkpoints[key]
        ids = [option["id"] for option in checkpoint["options"]]
        assert len(ids) == len(set(ids)) == 3
        assert checkpoint["expected_option_id"] == answer and answer in ids
        assert checkpoint["prompt"].strip() and all(option["label"].strip() for option in checkpoint["options"])
    first = checkpoints["observe_detail"]
    early_text = [guided["case_summary_neutral"], first["prompt"], first["hint"], *(o["label"] for o in first["options"])]
    for text in early_text:
        assert text.strip()
        assert not any(word in text for word in ("沿用", "照搬", "照抄", "复用", "逐字", "误判", "补图清晰", "人工校注"))


def test_human_annotations(case):
    annotations = case["edition"]["annotations"]
    assert [a["id"] for a in annotations] == [
        "ann_1_occlusion_fact", "ann_2_retake_clear_fact", "ann_3_ai_verbatim_error", "ann_4_boundary",
    ]
    assert [a["evidence_side"] for a in annotations] == ["before", "after", "both", "both"]
    for annotation in annotations:
        assert annotation["source"] == "人工校注" and annotation["claim_id"] == "F1"
        assert annotation["title"].strip() and annotation["detail"].strip()
    assert annotations[2]["call_id"] == resolve(case, FOLLOWUP)["id"]
