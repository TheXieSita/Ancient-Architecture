"""Offline contract for temporary previews. No user DB, real executable or provider."""
import asyncio
import hashlib
from io import BytesIO
import json
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image, PngImagePlugin
import pytest

from backend import crop_reader, crop_runtime, detail_regions
from backend.tests.test_detail_regions import patterned_image


def preview(kind="texture", size=(100, 70)):
    im = Image.new("RGBA", size, (122, 132, 145, 255))
    if kind == "texture":
        for i in range(im.width // 2):
            for j in range(im.height):
                im.putpixel((i, j), (212, 64, 15, 255))
    if kind == "alpha":
        im.putpixel((0, 0), (122, 18, 72, 0))
    buf = BytesIO()
    tags = PngImagePlugin.PngInfo()
    tags.add_text("Description", "private metadata")
    im.save(buf, "PNG", pnginfo=tags)
    return buf.getvalue()


def client(monkeypatch, *, enabled=True, public=False):
    app = FastAPI()
    app.include_router(detail_regions.router)
    monkeypatch.setattr(crop_runtime, "verify_installation", lambda: {})
    monkeypatch.setattr(crop_runtime, "signature", lambda: ({}, {}))
    reader = crop_reader.CropReader() if enabled else None

    @app.middleware("http")
    async def provide(request, call_next):
        request.state.crop_reader = reader
        request.state.public_settings = public
        return await call_next(request)
    return TestClient(app)


def post(c, data, sha=None, mime="image/png", **kwargs):
    return c.post("/api/detail-photos/crop-read", content=data,
                  headers={"Content-Type": mime, "X-Preview-SHA256": sha or hashlib.sha256(data).hexdigest(),
                           **kwargs})


def fake_run(monkeypatch, **overrides):
    calls = []

    async def predict(images, prompt, label, schema, **extra):
        packet = json.loads(label)
        assert set(packet) == {"crop", "evidence_ref", "output_schema"}
        assert len(images) == 1 and images[0][0] == "image/png"
        image = images[0][1]
        assert b"private metadata" not in image
        assert hashlib.sha256(image).hexdigest() == packet["crop"]
        assert packet["output_schema"] == schema and "只根据此图" in prompt and extra["interactive"]
        calls.append(images)
        raw = dict(evidence_ref=packet["evidence_ref"], facts=["左侧有橙色区域。"], hypotheses=[], limitations=[])
        return json.dumps({**raw, **overrides}, ensure_ascii=False)
    monkeypatch.setattr(crop_runtime, "run_offline", predict)
    return calls


@pytest.mark.parametrize("enabled,public", [(False, False), (False, True), (True, True)])
def test_disabled_or_public_has_no_reader(monkeypatch, enabled, public):
    c = client(monkeypatch, enabled=enabled, public=public)
    calls = fake_run(monkeypatch)
    data = preview()
    result = c.post("/api/detail-photos/capture-quality", content=data, headers={"Content-Type":"image/png"})
    assert result.status_code == 200 and not result.json()["local_reader"]
    assert result.json()["preview_sha256"] == hashlib.sha256(data).hexdigest()
    assert post(c, data).status_code == 404 and not calls


def test_transient_read_only_one_preview(monkeypatch):
    c = client(monkeypatch)
    monkeypatch.setattr(detail_regions, "connection", lambda: pytest.fail("preview must not open the archive"))
    calls = fake_run(monkeypatch)
    data = preview()
    reply = post(c, data)
    assert reply.status_code == 200, reply.text
    result = reply.json()
    assert result["ran"] and result["statements"] == ["左侧有橙色区域。"]
    assert len(calls) == 1 and result["crop"] == hashlib.sha256(calls[0][0][1]).hexdigest()
    assert post(c, data, sha="wrong").status_code == 409
    assert post(c, data, origin="https://example.invalid").status_code == 404
    assert post(c, preview("alpha")).status_code == 422
    assert post(c, preview("flat", (1281, 41))).status_code == 413
    assert post(c, patterned_image(90, 75), mime="image/jpeg").status_code == 415
    assert len(calls) == 1


@pytest.mark.parametrize("kind,size", [("flat", (210, 64)), ("texture", (21, 300))])
def test_poor_crop_abstains_before_running(monkeypatch, kind, size):
    c = client(monkeypatch)
    calls = fake_run(monkeypatch)
    result = post(c, preview(kind, size)).json()
    assert not result["ran"] and result["note"] and not calls


@pytest.mark.parametrize("output", [
    {"facts": ["结构安全"]}, {"evidence_ref": "mismatch"}, {"facts":[]},
    {"limitations": ["修缮费用 10 万元"]}, {"other": "extra"}
])
def test_unsafe_or_invalid_reading_not_returned(monkeypatch, output):
    c = client(monkeypatch)
    fake_run(monkeypatch, **output)
    assert post(c, preview()).status_code == 422


@pytest.mark.parametrize("claim", ["上方有木制的门框。", "构件采用石材雕刻。", "正中有一根实木柱。", "疑问以外的金属质构件。"])
def test_surface_is_not_a_material_certificate(monkeypatch, claim):
    c = client(monkeypatch)
    fake_run(monkeypatch, facts=[claim, "门上有木纹。"])
    value = post(c, preview()).json()
    assert value["statements"] == ["门上有木纹。"]
    assert value["guesses"] == [claim]
    assert "已移至推测" in value["limits"][-1]


def test_modified_runtime_and_timeout_do_not_fall_back(monkeypatch):
    c = client(monkeypatch)
    calls = fake_run(monkeypatch)
    monkeypatch.setattr(crop_runtime, "signature", lambda: ({"version": 2}, {}))
    assert post(c, preview()).status_code == 503 and not calls
    async def timeout(*args, **kwargs):
        raise TimeoutError("details not to disclose")
    monkeypatch.setattr(crop_runtime, "signature", lambda: ({}, {}))
    monkeypatch.setattr(crop_runtime, "run_offline", timeout)
    response = post(c, preview())
    assert response.status_code == 504 and "disclose" not in response.text


def test_simultaneous_read_returns_busy(monkeypatch):
    monkeypatch.setattr(crop_runtime, "verify_installation", lambda: {})
    reader = crop_reader.CropReader()
    async def verify():
        async with reader.lock:
            with pytest.raises(crop_reader.HTTPException) as e:
                await reader.read(preview(), (100,70), None)
            assert e.value.status_code == 429
    asyncio.run(verify())


@pytest.mark.parametrize("disconnect", [True, False])
def test_kill_wait_and_cleanup(monkeypatch, disconnect):
    killed = []
    starts = []
    def popen(argv, **kwargs):
        starts.append(kwargs["cwd"])
        assert "--offline" in argv and argv.count("--image") == 1 and "VISION_API_KEY" not in kwargs["env"]
        assert Path(argv[argv.index("--image") + 1]).read_bytes() == b"preview"
        class Process:
            def poll(self):
                return None
            def kill(self):
                killed.append("kill")
            def wait(self, timeout):
                killed.append("wait")
        return Process()
    monkeypatch.setenv("VISION_API_KEY", "dummy-only")
    monkeypatch.setattr(crop_runtime.subprocess, "Popen", popen)
    async def cancelled():
        return disconnect
    with pytest.raises(ConnectionAbortedError if disconnect else TimeoutError):
        asyncio.run(crop_runtime.run_offline([("image/png", b"preview")], "prompt", "{}", {},
                                             disconnected=cancelled, timeout=0))
    assert killed == ["kill","wait"] and not starts[0].exists()
