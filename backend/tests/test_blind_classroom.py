"""Offline-only tests. All answer records are temporary software fixtures."""
import base64
from collections import Counter
from hashlib import sha256
import json

import pytest

from scripts import render_blind_review as review


@pytest.fixture(scope="module")
def material():
    return review.load_material()


def test_exports_only_public_crops_and_plain_claims(material):
    batches, images, _ = material
    html = review.render(batches, images)
    raw = html.split('<script id="sheet" type="application/json">')[1].split('</script>')[0]
    data = json.loads(raw)
    assert set(data) == {"format", "edition", "limit", "groups"}
    assert data["edition"] == review.edition(review.questions(batches))
    assert data["edition"] != review.edition(review.questions(batches[::-1]))
    assert not any(key in html for key in ('"refs"', '"votes"', '"notes"', 'Qwen', '工作台', '同提示'))
    pairs = []
    for group, source in zip(data["groups"], batches, strict=True):
        assert set(group) == {"src", "image", "texts"}
        digest = group["image"]
        png = base64.b64decode(group["src"].split(",")[1], validate=True)
        assert digest == source["image"] == sha256(png).hexdigest()
        assert png == images[digest]
        assert group["texts"] == [item["text"] for item in source["items"]]
        pairs.extend((digest, text) for text in group["texts"])
    assert len(data["groups"]) == 9 and len(set(pairs)) == len(pairs) == 54


def test_escaped_claim_and_checked_bytes(material):
    batches, images, _ = material
    digest = batches[0]["image"]
    hostile = '</script><script>throw Error()</script>'
    group = [{"image": digest, "items": [{"text": hostile}]}]
    assert hostile not in review.render(group, images)
    with pytest.raises(ValueError, match="裁剪图"):
        review.render(group, {digest: images[digest] + b"x"})


def test_partial_returns_are_restored_once_per_source_position(material, tmp_path):
    batches, _, arms = material
    items = [item for g in batches for item in g["items"]]
    labels = ["Y", "N", "U", None]
    answers = [labels[i % 4] for i in range(len(items))]
    record = dict(format=review.FORMAT, edition=review.edition(review.questions(batches)), answers=answers)
    file = tmp_path / "test.json"
    file.write_text(json.dumps(record), "utf8")
    summary = review.summarize(batches, arms, [file])
    assert summary["去重题目合计"] == {"应答": 54, "Y": 14, "N": 14, "U": 13, "未答": 13}
    assert summary["逐份进度"] == [{"序号": 1, "已答": 41, "未答": 13}]
    refs = {tuple(ref): a or "未答" for item, a in zip(items, answers, strict=True) for ref in item["refs"]}
    assert len(refs) == 58
    for arm, size in {"frame": 24, "patch": 24, "reader": 10}.items():
        expected = Counter(value for (_, group, _), value in refs.items() if group == arm)
        result = summary["还原到原组"][arms[arm]]
        assert result["应答"] == size
        assert all(result[label] == expected[label] for label in ("Y", "N", "U", "未答"))
    repeated = review.summarize(batches, arms, [file, file])
    assert repeated["与此前答卷完全相同的份数"] == 1
    assert repeated["去重题目合计"]["应答"] == 108
    file.write_text(json.dumps(dict(record, edition="wrong")), "utf8")
    with pytest.raises(ValueError, match="题单版本"):
        review.summarize(batches, arms, [file])


def test_refuse_malformed_or_identifying_returns():
    valid = dict(format=review.FORMAT, edition="current", answers=["Y", None])
    bad = [None, [], {}, dict(valid, name="test"), dict(valid, format=0), dict(valid, answers="YN"),
           dict(valid, answers=["N"]), dict(valid, answers=["Y", "U", "N"])]
    bad.extend(dict(valid, answers=["Y", value]) for value in ("", "YN", "Y ", 0, False, {}, []))
    raw = [json.dumps(item).encode() for item in bad] + [
        b"x" * (review.MAX_BYTES + 1), b"\xff", b"{", b'{"answers":[],' + json.dumps(valid).encode()[1:]]
    for record in raw:
        with pytest.raises(ValueError):
            review.parse_record(record, "current", 2)
