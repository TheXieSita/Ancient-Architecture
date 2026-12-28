"""初次复核只根据实发裁剪降级，原答和历史仍可追溯。"""
import base64
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from backend import store, vision_review
from backend.main import app
from backend.pixel_review import screen_initial
from backend.tests.test_detail_regions import select


def png(image):
    data = BytesIO()
    image.save(data, "PNG")
    return data.getvalue()


def reviewer():
    return dict(evidence_ref="ref", call_id="review", retake=None, checks=[
        dict(claim_id="F1", verdict="支持", basis="左侧可见两条红线。", correction=""),
        dict(claim_id="F2", verdict="修正", basis="右缘可见横线。", correction="右侧有横线。"),
        dict(claim_id="H1", verdict="证据不足", basis="树后看不清。", correction="", review_note="原有疑点。"),
    ])


@pytest.mark.parametrize("color", ["black", "white", "grey", (57, 82, 213)])
def test_uniform_crop_only_downgrades_and_preserves_original(color):
    crop = png(Image.new("RGB", (64, 32), color))
    original = reviewer()
    result = screen_initial(original, crop)
    assert original == reviewer()
    assert result["pixel_review"]["flagged"] and result["retake"]
    assert result["call_id"] == "review" and result["evidence_ref"] == "ref"
    assert result["checks"][-1] == original["checks"][-1]
    for before, after in zip(original["checks"], result["checks"]):
        assert (before["claim_id"], before["basis"]) == (after["claim_id"], after["basis"])
        assert after["verdict"] == "证据不足" and not after["correction"] and after["review_note"]
    assert screen_initial(result, crop) == result


@pytest.mark.parametrize("count,delta,flag", [
    (100, 1, True), (101, 1, False),  # 单通道同值像素占比为 90% 或略低
    (100, 6, True), (100, 7, False),  # 单通道标准差为 1.8 或 2.1
    (1, 32, True), (1, 33, False),    # 极少量高对比细节也须保留
])
def test_nearly_uniform_boundaries(count, delta, flag):
    image = Image.new("RGB", (50, 20), (100, 100, 100))
    for i in range(count):
        image.putpixel((i % 50, i // 50), (100, 100 + delta, 100))
    before = reviewer()
    result = screen_initial(before, png(image))
    if flag:
        assert result["pixel_review"]["flagged"]
    else:
        assert result == reviewer()


def test_alpha_edges_and_hidden_pixels():
    image = Image.new("RGBA", (128, 128), (20, 20, 20, 0))
    image.paste((253, 20, 120, 0), (0, 0, 64, 128))
    assert screen_initial(reviewer(), png(image))["pixel_review"]["flagged"]
    image.paste((20, 20, 20, 255), (0, 0, 64, 128))
    assert screen_initial(reviewer(), png(image)) == reviewer()
    with pytest.raises(ValueError):
        screen_initial(reviewer(), png(Image.new("RGB", (2049, 2))))


def test_public_mask_with_compression_noise_and_visible_retake():
    public = Path(__file__).resolve().parents[2] / "frontend/public"
    story = json.loads((public / "examples/retake/retake-clear.json").read_text("utf-8"))
    old, new = story["retake_calls"][0][1]["request"]["input"]["images"]
    before, after = [(public / image["crop"].lstrip("/")).read_bytes() for image in (old, new)]
    result = screen_initial(reviewer(), before)
    assert 0 < result["pixel_review"]["max_stddev"] <= 2
    assert all(item["verdict"] == "证据不足" for item in result["checks"])
    assert screen_initial(reviewer(), after) == reviewer()


def test_survey_uses_sent_crop_keeps_raw_calls_and_version(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB", tmp_path / "screen.db")
    client = TestClient(app)
    image = Image.new("RGB", (128, 64), "grey")
    image.paste("red", (5, 0, 7, 64))
    image.paste("red", (19, 0, 21, 64))
    full = png(image)
    root = "/api/detail-photos/" + sha256(full).hexdigest()
    assert client.put(root, content=full, headers={"Content-Type": "image/png"}).is_success
    card = select(client, root, dict(left=.5, top=0, right=1, bottom=1)).json()
    crop = client.get(card["crop"]).content
    replies = []

    class Replay:
        name, style = "offline", "chat"

        async def describe_image(self, whole, prompt, *, crop_url, label, **kwargs):
            assert base64.b64decode(whole.split(",")[1]) == full
            assert base64.b64decode(crop_url.split(",")[1]) == crop
            ref = json.loads(label)["evidence_ref"]
            reply = (dict(evidence_ref=ref, facts=["左边有两条红线。"], hypotheses=[], limitations=[])
                     if not replies else dict(evidence_ref=ref, checks=reviewer()["checks"][:1], retake="无需"))
            replies.append(deepcopy(reply))
            return json.dumps(reply)

    monkeypatch.setattr(vision_review, "HTTPModel", lambda **kwargs: Replay())
    region = root + "/regions/1"
    run = client.post(region + "/survey").json()
    assert run["state"] == "已完成" and [c["response"] for c in run["calls"]] == replies
    checked = run["reviewer"]
    assert checked["call_id"] == run["calls"][1]["id"]
    assert checked["checks"][0]["verdict"] == "证据不足" and "像素" in checked["checks"][0]["review_note"]
    assert checked["pixel_review"]["max_stddev"] == 0
    assert run["observer"]["claims"][0]["text"] == replies[0]["facts"][0]
    assert client.post(region + "/survey").json() == run and len(replies) == 2
    first, = client.get(region + "/followups").json()["versions"]
    assert first["version"] == 1 and first["reviewer"] == checked
    assert first["items"][0]["id"] == "F1" and first["items"][0]["status"] == "证据不足"
    part = client.get(root + "/report").json()["parts"][0]
    assert not part["supported"] and "像素" in part["open"][0]
