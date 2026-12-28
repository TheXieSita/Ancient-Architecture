"""Teacher tooling is generated from the public student exercise, never an answer key."""
import base64
from hashlib import sha256
import json

import pytest

from scripts import render_blind_review as student
from scripts import render_teacher_review as teacher


def sheet(html):
    raw = html.split('<script id="sheet" type="application/json">')[1].split("</script>")[0]
    return json.loads(raw)


@pytest.fixture(scope="module")
def course():
    return student.load_material()[:2]


def test_teacher_and_student_see_exactly_the_same_material(course):
    batches, images = course
    html = teacher.render(batches, images)
    data = sheet(html)
    assert data == sheet(student.render(batches, images))
    assert data["edition"] == student.edition(student.questions(batches))
    assert len(data["groups"]) == 9
    assert sum(len(g["texts"]) for g in data["groups"]) == 54
    assert set(data) == {"format", "edition", "limit", "groups"}
    assert not any(word in html for word in ['"refs":', '"votes":', '"notes":', '同提示', '@@teacher-', '@@DATA@@'])
    for group in data["groups"]:
        assert set(group) == {"image", "src", "texts"}
        png = base64.b64decode(group["src"].split(",")[1], validate=True)
        assert group["image"] == sha256(png).hexdigest()
        assert png == images[group["image"]]


def test_no_external_assets_or_browser_storage(course):
    html = teacher.render(*course)
    assert "default-src 'none'" in html and "connect-src 'none'" in html
    assert "img-src data:" in html and "form-action 'none'" in html
    assert all(name in html for name in ("Fong Chen", "Gary Todd", "Sixian Yu", "CC BY-SA 4.0"))
    assert all(s not in html for s in (
        "<script src=", "<link ", "localStorage", "sessionStorage", "indexedDB", "document.cookie",
        "fetch(", "XMLHttpRequest", ".innerHTML", "file.name", "file.path",
    ))


def test_picture_integrity_and_safe_text(course):
    batches, images = course
    digest = batches[0]["image"]
    hostile = '</script><script>throw Error("fixture")</script>'
    fixture = [{"image": digest, "items": [{"text": hostile}]}]
    html = teacher.render(fixture, images)
    assert hostile not in html
    assert sheet(html)["groups"][0]["texts"] == [hostile]
    with pytest.raises(ValueError, match="裁剪图"):
        teacher.render(fixture, {digest: images[digest] + b"changed"})
