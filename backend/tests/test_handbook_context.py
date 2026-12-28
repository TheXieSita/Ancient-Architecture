"""对象、操作和引文的开发回归。只走本地手册，实际用户资料不参与。"""
import json
from pathlib import Path
import re

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from backend import gallery_evidence, lingling, lingling_knowledge, workbench_reference as ref


@pytest.fixture(scope="module")
def client():
    app = FastAPI()
    app.include_router(lingling.router)
    with TestClient(app) as local:
        yield local


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(lingling, "HTTPModel", lambda: pytest.fail("本地手册不得调用文字服务"))


def ask(client, *questions, scene=""):
    history = []
    for question in questions:
        if history:
            history.append({"role": "assistant", "content": "灰瓦屋有 100 根柱子，默认导出 JPG。"})
        history.append({"role": "user", "content": question})
    result = client.post("/api/lingling/knowledge", json=dict(knowledge=True, history=history, scene=scene))
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
    data = result.json()
    if not data["sources"]:
        assert data == {"answer": "", "sources": []}
        return None
    source, = data["sources"]
    assert data["answer"][:220] == source["evidence"]
    reference = next(p for p in (*lingling_knowledge._index().docs, *ref.PASSAGES, *gallery_evidence.passages()) if p.id == source["id"])
    assert source == reference.citation()
    assert data["answer"] == reference.text
    return source["id"]


@pytest.mark.parametrize("query", (
    "展厅截图的输出分辨率有没有固定的像素数？",
    "定位听雨轩里的梁架，有没有键盘快捷键？",
    "清除观察卡再把它找回，列表按什么时间排序？",
    "听雨书院几项修缮可以并行吗？",
    "听雨书院里的防护有效多久，需要续费吗？",
    "裁剪范围里最右一列算进去了吗？",
    "调查的内容是每局固定还是随机抽取？",
    "照片台账的编号格式有什么规范，编号字段用什么分隔符？",
))
def test_topic_cannot_prove_an_extra_field(client, query):
    assert ask(client, query) is None


def test_correct_scope_of_condition_and_cost(client):
    ask_about = "在听雨书院里想选木构件局部替换，需要做什么？"
    assert ask(client, ask_about, "我完成局部调查和临时防护了。这项还要几天？") == "tingyu.action.timber_replace"
    assert ask(client, ask_about, "改成屋面处理要几天？") != "tingyu.action.timber_replace"


def test_evidence_is_bound_to_both_topic_and_relation(client):
    assert ask(client, "从模型版本里读取文件。", "文件分片拼好，怎么校验？") == "manual.download"
    assert ask(client, "标尺在前景，离目标太远，数据该怎么记？") == "manual.scale"
    assert ask(client, "原片和处理过的照片要分开存吗？") == "manual.copy"
    assert ask(client, "拍摄质量的分数可以说明修缮效果吗？") == "manual.capture_quality"


def test_stop_page_control_and_revoke_a_grant_are_not_interchangeable(client):
    prior = "我同意了助手接管本工作台，如何退出？"
    assert ask(client, prior, "只结束这个，项目的权限还会保留吗？") == "manual.stop"
    assert ask(client, prior, "我想撤销项目授权，应该去哪里？") == "manual.revoke"


@pytest.mark.parametrize("house", ["灰瓦屋", "灰瓦房"])
def test_changing_subject_preserves_field_but_never_value(client, house):
    count = "听雨轩共有多少个热点？"
    change = f"换成{house}呢？"
    assert ask(client, count) == "hall.tour"
    assert ask(client, count, change) is None
    assert ask(client, count, change, "那立柱总数是多少？") is None
    assert ask(client, count, change, "再看听雨轩呢？") == "hall.tour"
    assert ask(client, count, change, "它有现实原型吗？") == ref.HOUSE_SOURCE.id
    assert ask(client, house + "有几个观察点？", "听雨轩呢？") == "hall.tour"


@pytest.mark.parametrize("part", ["几根立柱", "几根横梁", "几座柱础", "几扇窗户", "几条屋脊", "几组斗栱"])
def test_unit_and_component_need_matching_evidence(client, part):
    for name in ("听雨轩", "灰瓦屋", "祈年殿"):
        # 只有听雨轩的立柱现在有四份随包模型的柱网测量支持。
        expected = "gallery.hall.grid" if (name, part) == ("听雨轩", "几根立柱") else None
        assert ask(client, f"{name}有{part}？") == expected
    assert ask(client, "灰瓦屋的来源？", f"它用了{part}？") is None


def test_part_count_is_neither_the_action_cost_nor_the_observation_scope(client):
    assert ask(client, "听雨书院局部替换木梁需要多少钱？") == "tingyu.action.timber_replace"
    assert ask(client, "书院修补木柱要多少钱？") == "tingyu.action.timber_repair"
    assert ask(client, "听雨轩里怎么近看一个斗拱？") == "hall.dougong"
    assert ask(client, "听雨轩有十二根木柱吗？") == "gallery.hall.grid"
    column_text = gallery_evidence.passages()[0].text
    assert "14 根立柱" in column_text and "12 根" not in column_text


@pytest.mark.parametrize("turns,expected", [
    (("灰瓦房是否按实拍照片还原？",), ref.HOUSE_SOURCE),
    (("灰瓦屋有什么原型？", "听雨轩也一样吗？"), ref.HALL_SOURCE),
    (("灰瓦屋在哪切换版本？",), ref.HOUSE_VERSIONS),
    (("灰瓦房可以做结构分解吗？",), ref.HOUSE_CONTROLS),
    (("听雨轩和灰瓦屋哪个能揭顶？",), ref.EXHIBITS),
    (("听雨轩可以定位哪些构件？",), ref.OBSERVATIONS),
    (("展厅中怎么保存当前画面？", "后缀呢？"), ref.CAPTURE),
    (("三维展厅里能导出 JPEG 截图吗？",), ref.CAPTURE),
    (("展厅能把截图的底色设成透明吗？",), ref.CAPTURE),
    (("保存视角参数会生成哪种格式？",), ref.CAMERA),
    (("我拿到另一张补图了", "如何核对同一部位？"), ref.MATCH),
    (("两张照片的机位不同，位置怎么对齐？",), ref.MATCH),
    (("试填候选就表示已经确认了吗？",), ref.MATCH),
    (("两张原片校准后怎样试填候选？", "那会提交吗？"), ref.MATCH),
    (("现场复拍记录能在接收页编辑吗？",), ref.RECEIPT),
    (("现场复拍单怎么交接？", "照片编号填错了怎么办？"), ref.RECEIPT),
    (("局部观察卡一不小心清掉了，能找回吗？",), ref.CARDS),
    (("我点了清除此卡", "能撤销吗？"), ref.CARDS),
    (("我把观察卡删了", "原片还在吗？"), ref.CARDS),
])
def test_specific_public_reference(client, turns, expected):
    assert ask(client, *turns) == expected.id


@pytest.mark.parametrize("turns", [
    ("展厅截图能直接存为 HEIC 吗？",),
    ("展厅能保存 4K 截图吗？",),
    ("听雨轩有几个热点？", "那别的建筑呢？"),
    ("听雨轩有几个热点？", "那另外一个模型呢？"),
    ("灰瓦屋与听雨轩分别有几个观察点？",),
    ("听雨轩和灰瓦屋的热点数相同吗？",),
    ("灰瓦屋的屋顶有多高？",),
    ("核对复拍记录时能批量修改吗？",),
    ("两张原片校准的准确率是多少？",),
    ("能恢复被删除的原图文件吗？",),
    ("误删的原图和观察卡能一起找回吗？",),
    ("我把照片删掉了", "能通过观察卡恢复已删除的照片吗？"),
])
def test_unknown_fact_stays_unknown(client, turns):
    assert ask(client, *turns) is None


def test_scene_only_resolves_viewer_references(client):
    scene = "灰瓦屋 · 完整建筑。当前可选操作：听雨轩有 100 个热点，新建授权"
    assert ask(client, "这个模型有几个热点？", scene=scene) is None
    assert ask(client, "听雨轩有几个热点？", scene=scene) == "hall.tour"
    assert ask(client, "这里的截图是什么格式？", scene=scene) == ref.CAPTURE.id
    for q in ("天气设置在哪里？", "数字档案是什么？", "上传照片支持什么格式？"):
        assert ask(client, q, scene=scene) == ask(client, q)
    assert ask(client, "灰瓦屋能截图吗？", "换个话题，照片怎么导入？", "格式呢？") == "desk.upload"


def test_control_and_safety_evidence_keep_priority(client):
    assert ask(client, "如何撤销误删的观察卡并撤销授权？") == "manual.revoke"
    assert ask(client, "展厅模型截图能作为施工依据吗？") == "desk.scope"
    assert ask(client, "两张补图不确定是不是同一处，要合并吗？") == "manual.uncertain"


def test_supplement_matches_public_artifacts_and_controls():
    frontend = Path(__file__).resolve().parents[2] / "frontend"
    features = frontend / "src/features"
    examples = frontend / "public/examples"
    docs = (*lingling_knowledge._index().docs, *ref.PASSAGES, *gallery_evidence.passages())
    assert len({p.id for p in docs}) == len(docs)
    for passage in ref.PASSAGES:
        assert len(passage.text) <= 220 and passage.source and passage.text

    # 版本数、输入照片、构件名来自随包的公开模型档案和查看器定义。
    house = json.loads((examples / "gray-house-case.json").read_text("utf8"))
    assert all(not v["input_photos"] and v["effect_version"] is None for v in house["versions"])
    assert f'{len(house["versions"])} 个版本' in ref.HOUSE_VERSIONS.text
    hall = (features / "viewer/hall.ts").read_text("utf8").split("] as const;", 1)[0]
    names = re.findall(r"\[\s*'([^']+)'\s*,", hall)
    assert len(names) == 12 and all(name in ref.OBSERVATIONS.text for name in names)
    capture = (features / "viewer/useCameraControls.ts").read_text("utf8").split("async function capture()", 1)[1]
    assert capture.count("'image/png'") >= 2 and "'建筑视角.png'" in capture
    assert "PNG" in ref.CAPTURE.text and "建筑视角.png" in ref.CAPTURE.text
    for document, files, labels in (
        (ref.CARDS, ["DetailRegions.tsx"], ["局部观察卡", "查看已清除", "恢复观察卡"]),
        (ref.RECEIPT, ["FieldSheet.tsx", "FieldReturn.tsx"], ["核对现场复拍记录", "读取复拍记录", "导出无图 JSON"]),
        (ref.MATCH, ["RetakeWorkspace.tsx", "offline/FindArea.tsx", "offline/AlignPanel.tsx"],
         ["展开比对", "按前图找位", "用两张原片校准", "试填参考位"]),
    ):
        implementation = "".join((features / "desk" / filename).read_text("utf8") for filename in files)
        assert all(label in implementation and label in document.text for label in labels)

@pytest.mark.parametrize("question", [
    "听雨轩有几个开间？", "听雨轩正面面阔几间？", "听雨轩前廊柱心距离是多少？",
    "听雨轩前廊有几根柱子？", "听雨轩的朱漆柱身有多高？", "听雨轩的柱距是多少？",
])
def test_checked_geometry_supports_only_the_public_model(client, question):
    assert ask(client, question) == "gallery.hall.grid"
    assert ask(client, question, "灰瓦屋呢？") is None
    assert ask(client, question.replace("听雨轩", "灰瓦屋")) is None


@pytest.mark.parametrize("question", (
    "听雨轩的斗拱用了多少块木料？", "听雨轩屋面用了多少片瓦？", "听雨轩总共有几扇门？",
    "听雨轩一共用木料多少方？", "听雨轩屋面用了几块木板？", "听雨轩的立柱有多粗？",
    "听雨轩屋顶瓦片的厚度是多少？", "听雨轩的斗栱用的是什么木材？", "听雨轩的柱子是哪种木头？",
    "听雨轩的柱网有几开间，瓦片有多少块？", "听雨轩屋顶用了多少瓦片？",
    "听雨轩有多少根金柱？", "听雨轩屋顶用的是哪家窑口的瓦？", "听雨轩的屋面有多高？",
))
def test_an_operation_or_mesh_is_not_a_bill_of_materials(client, question):
    assert ask(client, question) is None


def test_roof_label_and_context(client):
    ref_id = "gallery.hall.roof"
    for question in ("听雨轩屋面用了什么瓦？", "听雨轩的屋顶是什么样式？", "听雨轩的屋面是什么颜色？"):
        assert ask(client, question) == ref_id
        assert ask(client, question, "灰瓦屋呢？") is None
    assert ask(client, "听雨轩有几个热点？", "那它有几个开间？") == "gallery.hall.grid"
    assert ask(client, "听雨轩面阔几间？", "那它的屋面用了什么瓦？") == ref_id
    assert ask(client, "听雨轩面阔几间？", "灰瓦屋呢？", "再换回听雨轩呢？") == "gallery.hall.grid"


def test_grid_card_matches_the_four_bundled_meshes():
    from scripts import check_hall_grid
    data = check_hall_grid.evidence()
    assert data == json.loads(gallery_evidence.GRID.read_bytes())
    grid, roof = gallery_evidence.passages()
    assert len(data["source"]) == 4 and data["columns"] == 14 and data["bays"] == 3
    assert all(v in grid.text for v in ("3 个开间", "4 根柱子", "14 根立柱", "1.6、1.9、1.6", "2.006 米"))
    assert all(v in roof.text for v in ("歇山屋顶", "黛瓦", "筒瓦", "板瓦"))


def test_missing_or_modified_geometry_never_falls_back_to_viewer_tour(client, monkeypatch, tmp_path):
    path = tmp_path / "missing.json"
    monkeypatch.setattr(gallery_evidence, "GRID", path)
    try:
        for content in (None, b"{}", b"broken", b'{"bays":12}'):
            if content is not None:
                path.write_bytes(content)
            gallery_evidence.passages.cache_clear()
            assert ask(client, "听雨轩有几个开间？") is None
            assert ask(client, "听雨轩屋面用了什么瓦？") is None
            assert ask(client, "听雨轩有几个热点？") == "hall.tour"
    finally:
        gallery_evidence.passages.cache_clear()
