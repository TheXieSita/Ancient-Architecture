import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import lingling, lingling_knowledge as kb
from backend.server import app


def question(text, prior=None):
    history = [] if not prior else [
        {"role": "user", "content": prior},
        {"role": "assistant", "content": "只在历史中的标记。斗拱、屋面处理。"},
    ]
    history.append({"role": "user", "content": text})
    return {
        "knowledge": True,
        "scene": "听雨轩 · 场景独有标记。当前可选操作：打开听雨书院、独看斗拱、打开祈年殿案例",
        "history": history,
    }


@pytest.mark.parametrize("text,doc_id,phrase", [
    ("三维展厅的斗栱起什么作用", "hall.dougong", "传给柱子"),
    ("听雨轩怎么揭顶", "hall.layers", "梁架"),
    ("怎么导出 ＧＬＢ 文件？", "hall.export", "保存当前视角截图"),
    ("七年殿案例讲什么", "case.qinian", "不同年份"),
    ("源码启动用什么命令", "workshop.stack", "python -m backend.local_server"),
    ("没有密钥怎么体验", "workshop.quickstart", "三个内置体验"),
    ("照片怎么上传", "desk.upload", "2400 万像素"),
    ("相机取景的上下扫描怎么切换", "desk.effect", "线描对照"),
    ("数字档案如何导出报告", "archive.report", "导出报告 JSON"),
    ("听雨书院第八天下雨怎么处理", "tingyu.rain", "15000 元和 2 天"),
    ("听雨书院墙体多少钱", "tingyu.action.wall", "需先完成屋面处理"),
    ("书院的木构件局部替换要多久", "tingyu.action.timber_replace", "5 天"),
    ("威尼斯宪章第十六条", "principle.k-16", "照片"),
    ("玲玲为什么不动了", "lingling.roam", "恢复全站漫步"),
    ("鼠标放上去能直接打字吗", "lingling.hover", "完整对话"),
    ("烟雨怎么调帧率", "settings.weather", "144"),
    ("背景能换到 4k 吗", "settings.scenery", "五处风景"),
])
def test_project_reference(text, doc_id, phrase):
    docs = kb.retrieve(text)
    assert 1 <= len(docs) <= 3
    assert docs[0].id == doc_id
    assert phrase in docs[0].citation()["evidence"]


def test_handbook_only_never_instantiates_model(monkeypatch):
    monkeypatch.setattr(lingling, "HTTPModel", lambda: pytest.fail("本地手册不应调用模型"))
    with TestClient(app) as client:
        req = question("那要多少钱？", "局部调查需要几天？")
        response = client.post("/api/lingling/knowledge", json=req)
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        doc = response.json()
        assert "15000 元" in doc["answer"]
        assert doc["sources"][0]["id"] == "tingyu.action.survey"
        assert doc["sources"][0]["evidence"] == doc["answer"]
        assert "标记" not in response.text
        req = question("今天巴黎天气怎么样？", "斗拱")
        assert client.post("/api/lingling/knowledge", json=req).json() == {"answer": "", "sources": []}
        assert client.post("/api/lingling/knowledge", json=dict(req, photo="private")).status_code == 422


def test_unconfigured_chat_opt_in():
    response = TestClient(app).post("/api/lingling/chat", json=question("斗拱有什么用"))
    answer, final = [json.loads(line) for line in response.iter_lines()]
    assert "传给柱子" in answer["text"]
    assert final["done"] is True and final["local"] is True
    assert final["sources"][0]["id"] == "hall.dougong"
    assert final["sources"][0]["evidence"] == answer["text"]


def test_chat_gets_grounding_separate_from_untrusted_input(monkeypatch):
    for name, value in {
        "MODEL_API_KEY": "test-only", "MODEL_NAME": "mock", "MODEL_API_STYLE": "chat",
        "MODEL_BASE_URL": "https://example.invalid/v1",
    }.items():
        monkeypatch.setenv(name, value)
    expected = kb.retrieve("局部调查")[0]

    def provider(request):
        messages = json.loads(request.content)["messages"]
        assert messages[0]["role"] == "system"
        assert "标记" not in messages[0]["content"]
        assert expected.text in messages[0]["content"] and expected.source in messages[0]["content"]
        assert "标记" in messages[1]["content"] and "标记" in messages[-1]["content"]
        event = {"choices": [{"delta": {"content": "调查要 3 天。"}}]}
        return httpx.Response(200, text="data: " + json.dumps(event) + "\n\ndata: [DONE]\n\n")

    factory = httpx.AsyncClient
    monkeypatch.setattr(lingling.httpx, "AsyncClient", lambda **kw: factory(transport=httpx.MockTransport(provider)))
    body = question("局部调查要几天？用户标记", "什么是斗拱")
    response = TestClient(app).post("/api/lingling/chat", json=body)
    assert [json.loads(line) for line in response.iter_lines()] == [
        {"text": "调查要 3 天。"}, {"done": True, "sources": [expected.citation()]},
    ]


def test_index_is_public_and_shared_but_queries_are_not():
    index = kb._index()
    assert len(set(doc.id for doc in index.docs)) == len(index.docs)
    assert all(doc.text and doc.title and doc.source and doc.tags for doc in index.docs)
    assert all("两件原构件" not in doc.text and "private_investigation" not in doc.text for doc in index.docs)
    if index.db is not None:
        with pytest.raises(sqlite3.OperationalError):
            index.db.execute("INSERT INTO passages VALUES (?, ?)", ("测试", "测试"))
    texts = ['" OR 斗拱 NEAR(*)', "天气情况如何", "那要多少钱"] * 10
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(kb.retrieve, texts))
    assert [docs[0].id if docs else None for docs in results] == ["hall.dougong", None, None] * 10


def test_keyword_fallback(monkeypatch):
    index = kb._index()
    monkeypatch.setattr(index, "db", None)
    assert kb.retrieve("书院里临时防护要花多少钱")[0].id == "tingyu.action.protect"
    assert kb.retrieve("天气如何") == []


@pytest.mark.parametrize("query,expected", [
    ("在哪里开启本页接管？","takeover"), ("修缮建议怎么派单？","advice"),
    ("怎么给外部助手授权？","grant"), ("怎样收回访问权？","revoke"),
    ("没有Blender怎么办","blender"), ("MCP是什么","mcp"), ("如何连接 Agent 协作中心","connect"),
    ("木柱底下的石头叫什么","base"),
])
def test_manual_cards(query,expected):
    doc = kb.retrieve(query)[0]
    assert doc.id == "manual." + expected and doc.source


def test_reject_forecast_even_after_followup():
    assert not kb.retrieve("下周会下雨吗","书院第八天")
    assert kb.retrieve("书院第八天下雨")[0].id == "tingyu.rain"
    assert len(kb._read("lingling.v1.json")) >= 100


def test_manual_colloquial_diagnostics_are_read_only():
    import json
    from pathlib import Path
    samples = json.loads((Path(__file__).resolve().parents[2] / "scripts/lingling_diagnostic.json").read_text("utf-8"))
    for sample in samples:
        assert kb.retrieve(sample["query"])[0].id == sample["card"]


@pytest.mark.parametrize(("query", "expected"), [
    ("怎么取消本页接管？", "manual.stop"),
    ("如何让外部助手停止接管页面？", "manual.stop"),
    ("不允许外部助手接管当前网页怎么办？", "manual.stop"),
    ("只想让它停止控制页面，不撤销项目授权。", "manual.stop"),
    ("如何退出本页接管？", "manual.stop"),
    ("拒绝外部助手访问照片", "manual.revoke"),
    ("如何阻止外部助手读取照片？", "manual.revoke"),
    ("怎么取消项目授权，未完成任务还会收费吗？", "manual.revoke"),
    ("怎么撤销外部助手的工作台操作权限？", "manual.revoke"),
    ("不给外部助手授权可以吗？", "manual.revoke"),
])
def test_access_restrictions_never_suggest_granting_access(query, expected, monkeypatch):
    for db in (kb._index().db, None):
        monkeypatch.setattr(kb._index(), "db", db)
        docs = kb.retrieve(query, previous="怎么给助手授权？")
        assert [doc.id for doc in docs] == [expected]
        answer = docs[0].citation()["evidence"]
        assert "新建授权" not in answer and "允许本页接管" not in answer
        if expected == "manual.stop":
            assert "停止接管" in answer and "项目授权仍然有效" in answer
        else:
            assert "撤销授权" in answer and "草稿保留" in answer and "仍可能计费" in answer


@pytest.mark.parametrize("query", [
    "我不要撤销授权。", "别关掉权限。", "请不要停止本页接管。", "我不打算让助手接管网页。",
])
def test_negated_stop_does_not_issue_directions(query):
    assert kb.retrieve(query) == []


def test_handbook_distinguishes_local_approval_from_external_client():
    assert kb.retrieve("能不能给外部助手授权？")[0].id == "manual.grant"
    entry = kb.retrieve("外部助手转发照片也要逐单审批吗？")[0]
    assert entry.id == "manual.approve"
    assert "视觉会勘" in entry.text and "Codex" in entry.text
    assert "外部 MCP 客户端" in entry.text and "不经过工作台逐单审批" in entry.text


@pytest.mark.parametrize("query,card", [
    ("机房禁止安装 Blender，课程还能做哪些部分", "blender"),
    ("电脑里 Blender 启动不了，会影响浏览展厅吗", "blender"),
    ("在这个窗口让智能体跳到选区，怎么操作", "takeover"),
    ("想让助手代为操作这一屏幕，在哪同意", "takeover"),
])
def test_context_and_prerequisite_terms(query, card):
    assert kb.retrieve(query)[0].id == "manual." + card


def test_access_priority_beats_display_and_software_hints():
    assert kb.retrieve("没有安装 Blender，要怎么撤销外部助手的项目授权？")[0].id == "manual.revoke"
    assert all(doc.id != "manual.takeover" for doc in kb.retrieve("别让助手切换选区"))
    # A scene question may retrieve display settings, never a handoff or missing-tool instruction.
    assert kb.retrieve("画面为什么切换不了")[0].id == "settings.scenery"


@pytest.mark.parametrize("q", [
    "我只想授予外部助手只读授权，不让它修改资料。",
    "另一位助手能单独开权限吗？其他照片不准看。",
])
def test_mixed_access_answer_describes_scope_without_suggesting_revocation(q):
    reply = TestClient(app).post("/api/lingling/knowledge", json=question(q)).json()
    assert reply["sources"][0]["id"] == "policy.project_scope"
    assert all(part in reply["answer"] for part in ["read", "photos", "不会收窄旧授权", "没有改动"])
    assert "点「撤销授权」" not in reply["answer"] and "新建授权" not in reply["answer"]


@pytest.mark.parametrize("query, prior, expected", [
    ("别让外部智能体继续看我的照片", None, "manual.revoke"),
    ("校外 AI 不许再翻阅本项目资料", None, "manual.revoke"),
    ("请禁止机器人再拿到我拍的图", None, "manual.revoke"),
    ("我没想让外部助手访问照片", None, "manual.revoke"),
    ("限制外部助手访问，只给查档案，禁止写入或删除", None, "policy.project_scope"),
    ("我只想让助手读档案，不允许它看图片", None, "policy.project_scope"),
    ("我先保留项目授权，别让助手操作这页", None, "manual.stop"),
    ("不让它再看了", "给助手看的照片怎么选", "manual.revoke"),
    ("那在哪？", "只给助手看本图，别的项目不能看", "policy.project_scope"),
    ("现在只想让助手进不了这个项目，如何撤销？", None, "manual.revoke"),
])
def test_handbook_access_directions_survive_scene_and_chat(query, prior, expected, monkeypatch):
    monkeypatch.setattr(lingling, "HTTPModel", lambda: pytest.fail("限权指引应直接给手册原文"))
    with TestClient(app) as client:
        for scene in ("", "Agent 协作中心 · 当前可选操作：新建授权"):
            body = dict(question(query, prior), scene=scene)
            result = client.post("/api/lingling/knowledge", json=body).json()
            assert [s["id"] for s in result["sources"]] == [expected]
            assert all(s not in result["answer"] for s in ("新建授权", "允许本页接管"))
            assert result["answer"] == result["sources"][0]["evidence"]
            parts = client.post("/api/lingling/chat", json=body).iter_lines()
            answer, final = map(json.loads, parts)
            assert answer["text"] == result["answer"]
            assert final == {"done": True, "local": True, "sources": result["sources"]}


def test_first_connection_distinct_from_pairing_failure():
    guide = kb.retrieve("刚装完的电脑第一次用智能助手，想同工作台配起来")[0]
    assert guide.id == "manual.connect"
    assert all(t in guide.text for t in ("本机配对", "项目令牌", "project_context", "调用记录"))
    assert kb.retrieve("手动进页面，配对码已经失效了")[0].id == "manual.pair"


@pytest.mark.parametrize("query", ["怎么阻止外部助手", "别让外部智能体继续", "不想给外部助手继续"])
def test_partial_denials_do_not_suggest_grant_or_takeover(query):
    assert not any(d.id in {"manual.grant", "manual.takeover"} for d in kb.retrieve(query))


def test_dense_channel_rescores_and_recovers_without_shared_terms(tmp_path):
    # Tiny synthetic vectors test the math, not real-world embedding accuracy.
    path = tmp_path / "v.vec"
    path.write_text("6 3\n屋面 1 0 0\n屋顶 0 1 0\n瓦面 0 1 0\n房盖 0 1 0\n石板 0 0 1\n石块 0 0 1\n", encoding="utf8")
    docs = [kb.Passage(f"d{i}", title, "测试", title, "构件 " + title)
            for i, title in enumerate(("屋面", "屋顶", "石板"))]
    baseline = kb._Index(docs)
    dense = kb._Index(docs, vectors_path=str(path))
    assert dense.semantic.vectors.meta["dimensions"] == 3
    assert kb._rank(baseline, "构件瓦面", hybrid=True)[0] == docs[0]
    assert kb._rank(dense, "构件瓦面", hybrid=True)[0] == docs[1]
    assert not kb._rank(baseline, "房盖瓦面", hybrid=True)
    assert kb._rank(dense, "房盖瓦面", hybrid=True) == [docs[1]]
    for q in ("瓦面", "棋局", "别让助手看房盖瓦面", "房盖石块"):
        assert not kb._rank(dense, q, hybrid=True)
    guard = kb.Passage("guard", "屋顶", "测试", "新建授权", "屋顶")
    blocked = kb._Index([guard], vectors_path=str(path))
    assert not kb._rank(blocked, "房盖瓦面", hybrid=True)


@pytest.mark.parametrize("data", [
    None, "", "2 2\n屋顶 0 1", "1 2\n屋顶 0 0", "1 2\n屋顶 1 nan", "1 3\n屋顶 0 1",
    "2 2\n屋顶 0 1\n屋顶 1 0", "9999999999 1000\n", "1 2\n屋顶 inf 0",
])
def test_optional_vector_model_falls_back_locally(tmp_path, data):
    path = tmp_path / "vectors.txt"
    if data is not None:
        path.write_text(data, encoding="utf8")
    index = kb._Index(vectors_path=str(path))
    assert index.semantic is None
    assert kb._rank(index, "斗栱有什么用", hybrid=True)[0].id == "hall.dougong"


def test_compound_tags_require_all_groups_without_respecting_word_order():
    entry = kb.Passage("test", "泛化", "材料", "示例", "基座/基础+开裂/裂缝+拍照/记录")
    index = kb._Index([entry])
    index.db = None
    assert kb._rank(index, "发现了裂缝，记录哪些基座细节", hybrid=True) == [entry]
    assert kb._rank(index, "给基础开裂部位拍照", hybrid=True) == [entry]
    assert kb._rank(index, "基座如何记录", hybrid=True) == []


@pytest.mark.parametrize("query, expected", [
    ("本机连接经常失败，桌面程序怎样查端口", "manual.port"),
    ("用照片换算曲面参照物距离", "manual.scale"),
    ("文件交付时如何核对分片对应的模型", "manual.download"),
    ("操作超时怎么判断是否执行成功", "manual.ack"),
    ("把照片权限撤销，避免助手看整图", "manual.revoke"),
    ("不许机器人操作页面，命令还在排队", "manual.stop"),
])
def test_subject_and_attribute_retrieval(query, expected):
    docs = kb.retrieve(query)
    assert docs[0].id == expected
    assert not any(d.id in {"manual.grant", "manual.takeover"} for d in docs)


@pytest.mark.parametrize("query", [
    "帮我收回这页控制权，保留项目授权",
    "把助手从当前页面赶出去，项目授权留着",
    "让智能体把这个窗口交还给我，原来的权限不变",
])
def test_control_and_grant_are_separate(query):
    with TestClient(app) as client:
        r = client.post("/api/lingling/knowledge", json=question(query)).json()
        assert "停止接管" in r["answer"] and "仍然保留" in r["answer"]
        assert "新建授权" not in r["answer"]
        assert "停止接管" in client.post("/api/lingling/chat", json=question(query)).text



@pytest.mark.parametrize("query,expected", [
    ("复拍时如何找回原先的站位", "manual.orientation"),
    ("参照尺离镜头有距离，怎么换算尺寸", "manual.scale"),
    ("文件摘要可以替代建筑编号吗", "manual.identify"),
    ("助手把这个窗口还给我，保留项目权限", "manual.stop"),
    ("已经允许接管，后悔了", "manual.stop"),
])
def test_facets_and_body_support_without_fts(query, expected, monkeypatch):
    monkeypatch.setattr(kb._index(), "db", None)
    assert kb.retrieve(query)[0].id == expected


def test_contrast_access_to_records_and_photos():
    with TestClient(app) as client:
        for q, expected in [("助手能查档案但不能看照片", "policy.project_scope"),
                            ("不允许助手查档案，也不准看照片", "manual.revoke")]:
            response = client.post("/api/lingling/knowledge", json=question(q)).json()
            assert response["sources"][0]["id"] == expected
            assert "新建授权" not in response["answer"]
    assert kb.retrieve("我不要拿回本页授权") == []
