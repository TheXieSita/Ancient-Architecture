"""验证上传校验、图片字节传输和上游失败。测试接收端不会进行视觉推理。"""
import base64
import hashlib
import io
import json
import os
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import observation
from backend.main import app


def encode_image(fmt="PNG", color="green"):
    stream = io.BytesIO()
    Image.new("RGB", (16, 12), color).save(stream, fmt)
    return stream.getvalue()


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("MODEL_API_KEY", raising=False)
    monkeypatch.delenv("VISION_MODEL_NAME", raising=False)
    return TestClient(app)


def observe(client, photo, mime):
    return client.post("/api/observations", content=photo, headers={"Content-Type": mime})


def provider(monkeypatch, handler, style="responses"):
    monkeypatch.setenv("MODEL_API_KEY", "test-credential")
    monkeypatch.setenv("MODEL_NAME", "text-model")
    monkeypatch.setenv("VISION_MODEL_NAME", "vision-model")
    monkeypatch.setenv("MODEL_BASE_URL", "https://vision.invalid/v1")
    monkeypatch.setenv("MODEL_API_STYLE", style)
    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: original(
        transport=httpx.MockTransport(handler), **kwargs
    ))


@pytest.mark.parametrize("fmt,mime", [("JPEG", "image/jpeg"), ("PNG", "image/png"), ("WEBP", "image/webp")])
def test_valid_photo_before_config_check(client, fmt, mime):
    response = observe(client, encode_image(fmt), mime)
    assert response.status_code == 503
    assert "MODEL_API_KEY" in response.json()["detail"]
    assert "visible" not in response.json()


def test_rejects_invalid_images_before_calling_model(client, monkeypatch):
    png = encode_image()
    assert observe(client, png, "image/jpeg").status_code == 415
    assert observe(client, png, "application/octet-stream").status_code == 415
    assert observe(client, b"", "image/jpeg").status_code == 422
    assert observe(client, png[:30], "image/png").status_code == 422
    monkeypatch.setattr(observation, "MAX_PIXELS", 100)
    assert observe(client, png, "image/png").status_code == 413
    monkeypatch.setattr(observation, "MAX_BYTES", 10)
    assert observe(client, png, "image/png").status_code == 413


@pytest.mark.parametrize("style", ["responses", "chat"])
def test_actual_photo_bytes_reach_provider(client, monkeypatch, style):
    # 指定目录时使用两张未打包的测试照片，新检出可用生成的图像独立运行。
    directory = os.getenv("PHOTO_QA_DIR")
    photos = (
        [(Path(directory) / name).read_bytes() for name in ("courtyard.jpg", "flower.jpg")]
        if directory else [encode_image("JPEG", c) for c in ("red", "blue")]
    )
    received = []
    def receiver(request):
        packet = json.loads(request.content)
        assert packet["model"] == "vision-model"
        assert request.headers["Authorization"] == "Bearer test-credential"
        if style == "responses":
            assert request.url.path == "/v1/responses"
            part = packet["input"][0]["content"][1]
            assert part["type"] == "input_image"
            url = part["image_url"]
        else:
            assert request.url.path == "/v1/chat/completions"
            part = packet["messages"][1]["content"][1]
            assert part["type"] == "image_url"
            url = part["image_url"]["url"]
        prefix, encoded = url.split(",", 1)
        assert prefix == "data:image/jpeg;base64"
        received.append(base64.b64decode(encoded, validate=True))
        # 仅回显摘要以检查请求与响应对应关系，不伪造识别结果。
        digest = hashlib.sha256(received[-1]).hexdigest()
        answer = json.dumps({"visible": digest, "details": "接口测试", "uncertain": "语义未验证"})
        reply = ({"output": [{"type": "message", "content": [{"type": "output_text", "text": answer}]}]}
                 if style == "responses" else {"choices": [{"message": {"content": answer}}]})
        return httpx.Response(200, json=reply)

    provider(monkeypatch, receiver, style)
    answers = [observe(client, photo, "image/jpeg").json() for photo in photos]
    assert received == photos and received[0] != received[1]
    assert [a["visible"] for a in answers] == [hashlib.sha256(p).hexdigest() for p in photos]


@pytest.mark.parametrize("content", ['{"unreadable":true}', '{"visible":"缺少字段"}', ""])
def test_unreadable_or_incomplete_response_is_an_error(client, monkeypatch, content):
    provider(monkeypatch, lambda _: httpx.Response(200, json={"choices": [{"message": {"content": content}}]}), "chat")
    response = observe(client, encode_image(), "image/png")
    assert response.status_code == 502
    assert "visible" not in response.json()


def test_unsupported_provider_has_sanitized_error(client, monkeypatch):
    provider(monkeypatch, lambda _: httpx.Response(400, json={"error": "private-provider-message"}))
    response = observe(client, encode_image(), "image/png")
    assert response.status_code == 502
    assert "含图请求" in response.json()["detail"]
    assert "private-provider-message" not in response.text


def test_new_observation_reads_saved_model_configuration(monkeypatch):
    from backend import settings
    from backend.model import HTTPModel, ModelError

    with pytest.raises(ModelError, match="MODEL_API_KEY"):
        HTTPModel(vision=True)
    settings.ENV_FILE.write_text("MODEL_API_KEY=test-only\nMODEL_NAME=first-image-model\n", encoding="utf-8")
    assert HTTPModel(vision=True).name == "first-image-model"
    settings.ENV_FILE.write_text("MODEL_API_KEY=test-only\nVISION_MODEL_NAME=second-image-model\n", encoding="utf-8")
    assert HTTPModel(vision=True).name == "second-image-model"
    monkeypatch.setenv("VISION_MODEL_NAME", "process-override")
    assert HTTPModel(vision=True).name == "process-override"


def test_complete_fenced_json_only():
    from backend.model import parse_vision_json
    fenced = '```json\n{"visible":"花瓣"}\n```'
    assert parse_vision_json(fenced) == {"visible":"花瓣"}
    with pytest.raises(ValueError):
        parse_vision_json("附加解释" + fenced)
