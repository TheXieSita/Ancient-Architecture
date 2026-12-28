"""随包档案可以在没有本机会话库时验证。"""
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageOps

CASE = Path(__file__).resolve().parents[2] / "frontend/public/examples/qinian"


def test_packaged_case_pixels_and_three_native_requests():
    run = json.loads((CASE / "record.json").read_text(encoding="utf8"))
    history = run["history"]["versions"]
    assert [v["version"] for v in history] == [1, 2]
    digests = []
    for asset, source in zip(run["assets"], history[1]["images"], strict=True):
        full, crop = CASE / asset["original"], CASE / asset["crop"]
        hashes = [hashlib.sha256(p.read_bytes()).hexdigest() for p in (full, crop)]
        assert hashes == [source["photo_id"], asset["crop_sha256"]]
        with Image.open(full) as im, Image.open(crop) as received:
            original = ImageOps.exif_transpose(im)
            expected = original.crop(source["pixels"]).convert("RGB")
            assert expected.size == received.size
            assert expected.tobytes() == received.convert("RGB").tobytes()
            edges = [round(source["box"][k]*size) for k,size in zip(
                ("left","top","right","bottom"), original.size*2, strict=True)]
            assert edges == source["pixels"] == asset["pixels"]
        digests.extend(hashes)
    assert [entry["images"] for entry in run["transport"]] == [digests[:2], digests[:2], digests]
    assert all(c["status"] == 200 and not c["injected"] for c in run["transport"])
    observer, reviewer = run["survey"]["calls"]
    for call in (observer, reviewer):
        assert call["request"]["context"]["image_sha256"] == digests[:2]
    assert reviewer["request"]["context"]["observer_opinion"] == run["survey"]["observer"]
    assert reviewer["id"] == run["survey"]["reviewer"]["call_id"]
    assert run["transport"][1]["prior"] == observer["id"]
    updated = run["calls"][0]
    assert updated["request"]["input"]["sha256"] == digests
    assert updated["request"]["input"]["previous"] == history[0]["items"]
    assert updated["id"] == history[1]["call_id"] and history[1]["match"] == "同一处"
    assert run["report"]["parts"][0]["images"] == history[1]["images"]
