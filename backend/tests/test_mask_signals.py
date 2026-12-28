"""Grey-mask wording and pixel counts on public crops and disposable test inputs."""
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from backend import followup, store, vision_review
from backend.pixel_review import neutral_tiles, screen_retake
from backend.server import app
from backend.tests.test_detail_regions import register, select

PUBLIC = Path(__file__).resolve().parents[2] / "frontend/public"


@pytest.fixture(scope="module")
def public_pair():
    fixture = json.loads((PUBLIC / "examples/retake/retake-clear.json").read_text("utf-8"))
    call = fixture["retake_calls"][0][1]
    request = call["request"]["input"]
    files = [(PUBLIC / image[key].lstrip("/")).read_bytes()
             for image in request["images"] for key in ("original", "crop")]
    assert [sha256(f).hexdigest() for f in files] == request["sha256"]
    assert [neutral_tiles(crop) for crop in files[1::2]] == [64, 0]
    return fixture, call, files


@pytest.mark.parametrize("text", [
    "图4匾额中央仍有灰色方形遮挡物。",
    "图４匾额中央仍有灰 色 方形 遮罩。",
    "补图中遮住匾额的灰色矩形仍在。",
    "图四上方有灰色的长方形蒙层。",
    "图4上方还覆盖着一块浅灰色色块。",
    "图4匾额仍被纯灰色马赛克挡住。",
    "图4的左侧有一块中性灰蒙版。",
    "图4上部遮罩呈灰色。",
    "图4与图2相比，灰色方形遮罩依旧存在。",
    "图4比原图多了一处灰色的方块。",
    "图2仅有金字，图4右上角有灰块。",
    "图4灰色蒙层没有消失。",
    "图4灰色遮罩未被移除。",
    "图4未被移除的灰色遮罩还在。",
    "图4灰色遮罩并没有被完全移除。",
    "图4之前的灰色遮罩仍然可见。",
    "图4左侧未见灰块，右侧有一处灰色蒙层。",
])
def test_local_positive_in_new_crop(public_pair, text):
    item = dict(status="修正", evidence=text, judgment="中央边界平直。")
    result, = screen_retake([item], *public_pair[2][1::2])
    assert result["status"] == "证据不足"
    assert result["pixel_review"] == dict(before=64, after=0, total=64, flagged=True)
    assert result["evidence"] == text and "不能据此判定遮挡已消失" in result["review_note"]
    assert item == dict(status="修正", evidence=text, judgment="中央边界平直。")


@pytest.mark.parametrize("text", [
    "图2仍有灰色遮罩，图4可见蓝底金字。",
    "原图匾额上有灰色方形遮罩，补图中未见。",
    "图4与图2相比，匾额上的灰色蒙层已经消失。",
    "图4比原图少了灰色色块。",
    "图4中央没有灰色方形遮罩。",
    "图4中央未见遮住匾额的灰色矩形。",
    "图4灰色长方形遮挡物已被完全移除。",
    "图4上方灰色的马赛克已不复存在。",
    "图4上方灰色遮罩已不在。",
    "图4灰色遮罩，已经完全消失了。",
    "图4灰色蒙层没有出现。",
    "图4灰色方形遮罩已被金字取代。",
    "图4匾额上已去掉原来的灰色矩形。",
    "图4是否还有灰色蒙层无法确认。",
    "图4左侧是灰色瓦片，右边被树枝遮住。",
    "图4灰色屋瓦被一层积雪覆盖。",
    "图4屋面有灰瓦和一道阴影。",
    "图4上方有灰色矩形的石板。",
    "图4屋面有灰色方块状的瓦片。",
    "图4灰色方块并非遮罩，而是局部花纹。",
    "图4画面局部模糊，匾额字形难辨。",
    "图4有红色蒙版和灰色墙面。",
    "图4右侧是灰色，左侧有遮挡物。",
])
def test_no_cross_source_negation_or_unrelated_material(public_pair, text):
    item = dict(status="修正", evidence=text, judgment=text)
    result, = screen_retake([item], *public_pair[2][1::2])
    assert result == dict(item, pixel_review=dict(before=64, after=0, total=64, flagged=False))


def png(image):
    data = BytesIO()
    image.save(data, "PNG")
    return data.getvalue()


def test_neutral_measurement_boundaries_and_transparency():
    for color, count in [((32, 32, 48), 64), ((224, 224, 208), 64),
                         ((31, 32, 32), 0), ((225, 224, 224), 0), ((80, 97, 97), 0)]:
        assert neutral_tiles(png(Image.new("RGB", (128, 128), color))) == count
    for delta, count in [(6, 64), (7, 0)]:
        stripe = Image.new("RGB", (128, 128), (128 + delta, 128, 128))
        for x in range(0, 128, 2):
            stripe.paste((128 - delta, 128, 128), (x, 0, x + 1, 128))
        assert neutral_tiles(png(stripe)) == count
    visible = png(Image.new("RGBA", (128, 128), (128, 128, 128, 255)))
    hidden = png(Image.new("RGBA", (128, 128), (128, 128, 128, 0)))
    assert (neutral_tiles(visible), neutral_tiles(hidden)) == (64, 0)
    claim = dict(status="支持", evidence="图4匾额中央有灰色遮罩。", judgment="灰色遮罩仍在。")
    screened, = screen_retake([claim], visible, hidden)
    assert screened["pixel_review"]["flagged"] and screened["status"] == "证据不足"
    assert "完全透明" in screened["review_note"] and "灰色区域" not in screened["review_note"]
    partial = png(Image.new("RGBA", (128, 128), (128, 128, 128, 100)))
    for before, after in ((visible, partial), (hidden, visible)):
        result, = screen_retake([claim], before, after)
        assert not result["pixel_review"]["flagged"]


def test_mask_synonym_through_public_retake_api(tmp_path, monkeypatch, public_pair):
    """Use submitted public images, substitute only the model replies, and retain both versions."""
    monkeypatch.setattr(store, "DB", tmp_path / "mask.db")
    fixture, call, files = public_pair
    context = call["request"]["input"]
    sources = context["images"]
    reply = deepcopy(call["response"])
    reply["changes"]["F1"].update(evidence="图4匾额中央仍有灰色方形遮罩。",
                                  judgment="匾额上有灰色方形遮罩。", reason="补图中央仍能看到遮罩。")
    responses = [c["response"] for c in fixture["survey"]["calls"]] + [reply]

    class Replay:
        name, style = "fixture", "chat"

        async def describe_image(self, image, prompt, *, label, **kwargs):
            response = responses.pop(0)
            assert json.loads(label)["evidence_ref"] == response["evidence_ref"]
            return json.dumps(response)

    for module in (vision_review, followup):
        monkeypatch.setattr(module, "HTTPModel", lambda **kwargs: Replay())
    with TestClient(app) as client:
        root, second = [register(client, data)[0] for data in files[::2]]
        assert select(client, root, sources[0]["box"], name="匾额").is_success
        region = root + "/regions/1"
        assert client.post(region + "/survey").json()["state"] == "已完成"
        url = region + "/followups"
        form = dict(mode="补图", base_version=1, reason="核对遮挡", target_claim_id="F1")
        record = client.post(url, json=form).json()
        action = url + "/" + record["requests"][-1]["id"]
        body = dict(second_photo=second.rsplit("/", 1)[-1], second_box=sources[1]["box"], match="同一处")
        result = client.post(action + "/submit", json=body).json()
        assert not responses and result["requests"][-1]["state"] == "已完成"
        first, latest = result["versions"]
        assert first == record["versions"][0] and latest["image_sha256"] == context["sha256"]
        item = latest["items"][0]
        assert item["status"] == "证据不足"
        assert item["pixel_review"] == dict(before=64, after=0, total=64, flagged=True)
        assert client.get(action + "/calls").json()[0]["response"] == reply
        report = client.get(root + "/report").json()["parts"][0]
        assert not report["supported"] and any("64/64 格降至 0/64 格" in line for line in report["open"])
