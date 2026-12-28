"""自动化测试不会读取开发者的本机模型密钥。"""
import os
import tempfile
from pathlib import Path

# Store paths are resolved on import, before function-scoped fixtures.
_test_home = tempfile.TemporaryDirectory(prefix="gujian-suite-")
os.environ["GAME_DB"] = str(Path(_test_home.name) / "collection.db")
os.environ["GUJIAN_ENV_FILE"] = str(Path(_test_home.name) / "empty.env")
import pytest
os.environ.pop("GUJIAN_MOBILE_EMBED", None)
from backend import settings


@pytest.fixture(autouse=True)
def isolated_model_settings(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / ".env")
    for name in ("MODEL_API_KEY", "MODEL_NAME", "VISION_MODEL_NAME", "VISION_BASE_URL", "VISION_API_STYLE", "VISION_API_KEY", "VISION_STRUCTURED_OUTPUT", "MODEL_BASE_URL", "MODEL_API_STYLE"):
        monkeypatch.delenv(name, raising=False)
