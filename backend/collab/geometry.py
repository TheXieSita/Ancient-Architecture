"""Run a fixed, private headless Blender job and check both saved deliverables."""
from __future__ import annotations

import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from typing import Callable

from PIL import Image, ImageStat
from pydantic import TypeAdapter

from .blender_glb import MAX_BYTES, inspect_glb
from .contracts import PlanForm

_FILES = ("model.glb", "model.blend", "preview.png", "quality.json")
_FLAGS = (getattr(subprocess, "CREATE_NO_WINDOW", 0) |
          getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0))


def _executable() -> str | None:
    path = os.getenv("BLENDER_EXE") or shutil.which("blender")
    if path and Path(path).is_absolute() and Path(path).is_file():
        return path
    return None


def _env(work: Path) -> dict:
    # Never forward API keys, proxy credentials, .env, user add-ons or Python paths.
    env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR", "LANG", "LC_ALL")
           if key in os.environ}
    env.update({key: str(work) for key in ("TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE",
                                           "APPDATA", "LOCALAPPDATA", "BLENDER_USER_RESOURCES")})
    env.update(OMP_NUM_THREADS="4", OPENBLAS_NUM_THREADS="1", PYTHONDONTWRITEBYTECODE="1")
    return env


def probe() -> str | None:
    binary = _executable()
    if not binary:
        return None
    try:
        root = Path(__file__).resolve().parents[2]
        result = subprocess.run([binary, "--version"], cwd=root, env=_env(root),
                                stdin=subprocess.DEVNULL, capture_output=True, timeout=10,
                                creationflags=_FLAGS, check=True)
        found = re.search(rb"Blender \d+\.\d+(?:\.\d+)?(?: LTS)?", result.stdout)
        return found.group().decode("ascii") if found else None
    except (OSError, subprocess.SubprocessError):
        return None


def _source(path: Path) -> bytes:
    with path.open("rb") as stream:
        return stream.read(MAX_BYTES + 1)


def validate_source(path: Path) -> dict:
    return inspect_glb(_source(path))


def _photo_color(photo: Path) -> list[int]:
    with Image.open(photo, formats=["JPEG", "PNG", "WEBP"]) as im:
        if im.width * im.height > 24_000_000 or getattr(im, "n_frames", 1) != 1:
            raise ValueError("请选择 2400 万像素内的单张静态照片。")
        im.thumbnail((192, 192))
        # A small central swatch limits sky and foreground. Never give Blender the photograph.
        x, y = im.width // 5, im.height // 5
        crop = im.crop((x, y, im.width - x, im.height - y)).convert("RGB")
        return ImageStat.Stat(crop).median


def _run(binary: str, work: Path, script: str, checkpoint: Callable[[], None]):
    file = Path(__file__).resolve().with_name(script)
    args = [binary, "--background", "--factory-startup", "--disable-autoexec",
            "--offline-mode", "-noaudio", "--threads", "4", "--python-exit-code", "17",
            "--python", str(file)]
    with (work / "blender.log").open("ab") as output:
        process = subprocess.Popen(args, env=_env(work), cwd=work, stdin=subprocess.DEVNULL,
                                   stdout=output, stderr=subprocess.STDOUT, creationflags=_FLAGS)
        try:
            while process.poll() is None:
                checkpoint()
                time.sleep(0.2)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=10)
        if process.returncode:
            raise RuntimeError("Blender 建模失败，请检查参数或网格。" if script == "blender_build.py"
                               else "Blender 重开复验失败，未生成可用版本。")


def build(out: Path, params: dict, photo: Path | None, source: Path | None,
          cancelled: Callable[[], bool], log: Callable[[str], None]) -> dict:
    """Use a fresh private output directory, with input paths resolved by the task service."""
    binary = _executable()
    if not binary:
        raise RuntimeError("未找到后台 Blender，请配置 BLENDER_EXE。")
    component = params["component"]
    width, bays, optimize = params["width_m"], params["bays"], params["optimize"]
    if (component not in ("hall", "dougong", "column", "import")
            or type(width) not in (float, int) or not 0.2 <= width <= 50
            or type(bays) is not int or not 1 <= bays <= 7 or type(optimize) is not bool
            or (component == "import" and not source)):
        raise ValueError("不支持该构件、尺寸或模型来源。")
    out = out.resolve(strict=True)
    if any((out / name).exists() for name in _FILES):
        raise FileExistsError("已有版本不允许覆盖。")

    limit = time.monotonic() + 300

    def checkpoint():
        if cancelled():
            raise InterruptedError("建模任务已停止。")
        if time.monotonic() >= limit:
            raise TimeoutError("Blender 超过 300 秒，已停止该任务进程。")

    checkpoint()
    spec = dict(component=component, width_m=width, bays=bays, optimize=optimize)
    if params.get("form") is not None:
        form = TypeAdapter(PlanForm).validate_python(params["form"])
        if form.component != component:
            raise ValueError("形制建议与工单构件不符。")
        spec["form"] = form.ratios()
    palette = params.get("palette")
    if palette is not None and component != "import":
        if not (isinstance(palette, list) and len(palette) == 3 and
                all(isinstance(rgb, list) and len(rgb) == 3 and
                    all(type(c) is int and 0 <= c <= 255 for c in rgb) for rgb in palette)):
            raise ValueError("请选择三组 RGB 颜色。")
        spec["palette"] = palette
    info = {"params": spec, "photo_rgb": _photo_color(photo) if photo and component != "import" else None}
    with tempfile.TemporaryDirectory(prefix=".build-", dir=out) as tmp:
        work = Path(tmp)
        if source:
            data = _source(source)
            info["source"] = dict(inspect_glb(data), sha256=hashlib.sha256(data).hexdigest())
            if component == "import":
                (work / "source.glb").write_bytes(data)
            del data
        (work / "job.json").write_text(json.dumps(info), encoding="utf8")
        log("后台 Blender 正在处理构件、UV、材质与预览。")
        checkpoint()
        _run(binary, work, "blender_build.py", checkpoint)
        checkpoint()
        log("正在核验 GLB 容器，并在全新进程重开 BLEND 和 GLB。")
        glb = validate_source(work / "model.glb")
        with Image.open(work / "preview.png", formats=["PNG"]) as preview:
            preview.load()
            if preview.width < 600 or preview.height < 480 or ImageStat.Stat(preview.convert("L")).stddev[0] < 2:
                raise RuntimeError("预览检查不通过。")
        _run(binary, work, "blender_verify.py", checkpoint)
        checkpoint()
        report = json.loads((work / "quality.json").read_text("utf8"))
        if (not report["passed"] or report["params"] != spec or glb["triangles"] != report["triangles"]
                or not math.isclose(report["dimensions"][0], width, rel_tol=1e-4, abs_tol=1e-5)):
            raise RuntimeError("模型复验不通过，请检查尺度、网格、UV 或材质。")
        report["files"] = {}
        for name in _FILES[:-1]:
            with (work / name).open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            report["files"][name] = {"sha256": digest, "bytes": (work / name).stat().st_size}
        (work / "quality.json").write_text(json.dumps(report, ensure_ascii=False, indent=2,
                                                       allow_nan=False), "utf8")
        checkpoint()
        for name in _FILES:
            with (work / name).open("rb") as src, (out / name).open("xb") as dst:
                shutil.copyfileobj(src, dst)
        return report
