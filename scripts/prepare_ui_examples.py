"""仅手动准备 8256 预览副本的两张公开照片和两版待审模型。"""
from contextlib import closing
from hashlib import sha256
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from uuid import NAMESPACE_URL, uuid5

import httpx


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "work/agent-preview"
PORT = 8256
API = "/api/agent"
BOX = dict(left=0.0, top=0.0, right=1.0, bottom=1.0)
QINIAN = "4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38"
JINTANG = "11f42e1a20b41594d8c271d70dca7029214384777a209478c58856e85d431c2c"
EXAMPLES = {
    QINIAN: ("qinian/wide.jpg", "全幅参考 · 祈年殿"),
    JINTANG: ("jintang/original.jpg", "全幅参考 · 金塘岛老屋"),
}
PROJECT = f"{API}/p/{JINTANG}"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def local(path):
    require(path.resolve(strict=True) == path and path.is_relative_to(ROOT), "文件不属于指定预览副本。")
    return path


def check_instance(client, instance):
    actual = client.get(API + "/instance").raise_for_status().json()
    require(actual.get("integrated") is True and actual.get("port") == PORT
            and secrets.compare_digest(actual.get("instance", ""), instance)
            and local(DATA / "instance.txt").read_text("ascii") == instance,
            "实例已变化或并非本副本的集成工作台，停止写入。")


def connect(client):
    instance = local(DATA / "instance.txt").read_text("ascii")
    require(re.fullmatch("[a-f0-9]{40}", instance), "实例标识无效。")
    check_instance(client, instance)
    # Only read the server's binding. All changes go through the fixed HTTP endpoints.
    archive = ROOT / "work/preview.db"
    require(archive.resolve() == archive, "预览数据库路径异常。")
    expected = sha256(("main:" + os.path.normcase(str(archive))).encode()).hexdigest()
    ledger = local(DATA / "ledger.sqlite3")
    with closing(sqlite3.connect(ledger.as_uri() + "?mode=ro", uri=True)) as db:
        binding = db.execute("SELECT identity FROM archive_binding WHERE id=1").fetchone()
    require(binding == (expected,), "服务未绑定本副本 work/preview.db，停止配对。")
    code = local(DATA / "pair.txt").read_text("ascii")
    require(re.fullmatch(r"[a-zA-Z0-9_-]{24}", code), "配对文件无效。")
    response = client.post(API + "/pair", json={"code": code}).raise_for_status()
    require(response.json().get("ok") is True and client.cookies.get(f"gj_center_{PORT}"), "配对失败。")
    return instance


def reference(client, instance, pid, image):
    previous = client.get(f"{API}/p/{pid}/state")
    if previous.status_code == 404:
        check_instance(client, instance)
        project = client.post(API + "/projects", content=image,
                              headers={"Content-Type": "image/jpeg"}).raise_for_status().json()
    else:
        project = previous.raise_for_status().json()["project"]
    require(project["id"] == pid, "照片摘要不匹配。")
    name = EXAMPLES[pid][1]
    # Same UUID as the repository's public selections, including after a partial run.
    body = dict(key=str(uuid5(NAMESPACE_URL, "gujian-demo:" + pid)), name=name, box=BOX)
    check_instance(client, instance)
    card = client.post(f"/api/detail-photos/{pid}/regions", json=body).raise_for_status().json()
    require(card["photo_id"] == pid and card["box"] == BOX and card["status"] == "saved"
            and card["name"] == name, "全幅参考已变化，保留已有记录。")
    print(name, "已保存", flush=True)
    return card["number"]


def verify(client, state, task, number):
    result = task["result"]
    vid = result["version_id"]
    require(re.fullmatch("[a-f0-9]{32}", vid) and result["inspection"]["passed"] is True,
            "独立质检未通过。")
    version, = (item for item in state["versions"] if item["id"] == vid)
    require(version["task_id"] == task["id"] and version["params"] == task["draft"]
            and version["number"] == number and version["decision"] == "pending"
            and state["adopted"] is None, "版本顺序或人工审阅状态已变化，保留现状。")
    quality = version["quality"]
    require(all(quality[k] is True for k in ("passed", "glb_reopened", "blend_reopened", "consistent"))
            and quality["triangles"] == result["inspection"]["triangles"] > 0
            and abs(quality["dimensions"][0] - task["draft"]["width_m"]) < 0.001,
            "模型重开、网格或尺度检查未通过。")
    files = f"{PROJECT}/versions/{vid}/files/"
    require(client.get(files + "quality.json").raise_for_status().json() == quality, "复验报告不一致。")
    for filename in ("model.glb", "model.blend", "preview.png"):
        data = client.get(files + filename).raise_for_status().content
        require(data and sha256(data).hexdigest() == quality["files"][filename]["sha256"],
                f"{filename} 摘要不一致。")
    print(f"V{number} {version['title']}，{quality['triangles']:,} 个三角面，质检通过，待人工审阅。", flush=True)


def build(client, instance, region, number, title, bays, width):
    draft = dict(title=title, agent="blender", kind="model", component="hall", bays=bays,
                 width_m=width, region=region, inspect=True, optimize=True, source=None, assignee=None,
                 notes="按金塘岛老屋全幅照片参考配色。形制和尺度为推测，仅供比较。")
    request = dict(key=f"ui-20261224-jintang-hall-{bays}", run=True, draft=draft)
    check_instance(client, instance)
    task = client.post(PROJECT + "/tasks", json=request).raise_for_status().json()
    tid = task["id"]
    require(re.fullmatch("[a-f0-9]{32}", tid) and task["draft"] == draft, "已存在的工单参数不同。")
    if task["status"] == "failed":
        check_instance(client, instance)
        client.post(f"{PROJECT}/tasks/{tid}/resume", json={}).raise_for_status()
    last = None
    deadline = time.monotonic() + 660
    while time.monotonic() < deadline:
        state = client.get(PROJECT + "/state").raise_for_status().json()
        current, = (item for item in state["tasks"] if item["id"] == tid)
        require(current["draft"] == draft, "工单已被编辑。")
        if current["stage"] != last:
            last = current["stage"]
            print(title, last, flush=True)
        if current["status"] == "completed":
            return verify(client, state, current, number)
        require(current["status"] in ("queued", "running"),
                f"{title} 已停止，{current['error'] or current['status']}。未改变人工决定。")
        time.sleep(1)
    raise SystemExit("等待超时。可重新运行，继续检查同一工单。")


def main():
    # In another checkout, still require the dedicated preview name and its verified database binding.
    require(os.name == "nt" and ROOT.name == "local-workbench-preview-8256" and Path.cwd().resolve() == ROOT
            and Path(__file__).resolve() == ROOT / "scripts/prepare_ui_examples.py",
            "只能从指定 UI 预览副本根目录手动运行。")
    images = {}
    for pid, (filename, _) in EXAMPLES.items():
        data = local(ROOT / "frontend/public/examples" / filename).read_bytes()
        require(sha256(data).hexdigest() == pid, "仓库公开样例与预期不一致。")
        images[pid] = data
    with httpx.Client(base_url=f"http://127.0.0.1:{PORT}", headers={"X-Agent-UI": "1"},
                      follow_redirects=False, trust_env=False, timeout=45) as client:
        instance = connect(client)
        reference(client, instance, QINIAN, images[QINIAN])
        region = reference(client, instance, JINTANG, images[JINTANG])
        state = client.get(PROJECT + "/state").raise_for_status().json()
        available = {item["id"] for item in state["agents"] if item["available"]}
        require({"blender", "inspector"} <= available, "本地 Blender 或独立质检暂不可用。")
        build(client, instance, region, 1, "木构厅堂 · 三开间", 3, 12.0)
        build(client, instance, region, 2, "木构厅堂 · 五开间", 5, 16.0)


if __name__ == "__main__":
    main()
