"""Regression checks for the local handbook and its independent grading entry point."""
from itertools import product

import pytest

from backend import lingling_knowledge as kb, lingling_vectors as vec
from scripts import lingling_transfer as study


@pytest.fixture(scope="module")
def index():
    instance = kb._Index()
    yield instance
    if instance.db is not None:
        instance.db.close()


@pytest.mark.parametrize("query,card", [
    ("我并未批准机器人操作当前页面", "manual.stop"),
    ("没有同意外部客户端接管本页，如何收回来？", "manual.stop"),
    ("客户端要是把资料提供给第三方，谁来确认？", "manual.approve"),
    ("能不能让 AI 自动审批外部工单？", "manual.approve"),
    ("问答时会把输入的消息共享到外面吗？", "lingling.privacy"),
    ("灵灵，怎么上传照片？", "desk.upload"),
    ("手机上传照片的像素上限是多少？", "desk.upload"),
    ("从这张图看，台基变形了还能进屋吗？", "desk.scope"),
    ("屋檐开裂，用哪种胶自行加固？", "desk.scope"),
    ("已经让 AI 看过全图了，在数字档案里查不到原因呢？", "archive.report"),
    ("请解释宋式木作里的材、分二字", "manual.cai"),
    ("板瓦跟筒瓦怎么分？", "manual.tiles"),
])
def test_local_routing_and_keyword_fallback(index, query, card, monkeypatch):
    for db in (index.db, None):
        monkeypatch.setattr(index, "db", db)
        actual = kb._rank(index, query, hybrid=True)
        assert actual[0].id == card
        assert all(row.id not in study.OPEN for row in actual)


@pytest.mark.parametrize("query", [
    "原有授权保持原样，我不想再发新的权限",
    "请不要停止本页接管。",
    "我用 Photoshop 看过照片",
    "能否把证件照换成蓝色背景",
    "怎么上传头像",
])
def test_abstain_instead_of_guessing(query, index):
    assert kb._rank(index, query, hybrid=True) == []


def test_denials_are_not_opening_directions(index):
    for prefix, who, action in product(
        ("没同意", "未授权", "未经我同意", "并未批准"),
        ("助手", "智能体", "机器人"),
        ("接管本页", "控制工作台", "读取照片", "查阅档案", "访问项目"),
    ):
        docs = kb._rank(index, prefix + who + action, previous="外部助手如何接管？", hybrid=True)
        assert not study.OPEN.intersection(doc.id for doc in docs)


def test_acronym_match_is_not_a_prefix():
    assert kb._contains("照片需要photos吗", "photos")
    assert not kb._contains("photoshop照片", "photos")
    assert not kb._contains("myphotos里", "photos")


def test_additional_short_title_needs_body_support():
    doc = kb.Passage("d", "甲与乙", "测试", "营造中分别记录两种构件", "签注")
    corpus = kb._Index([doc] + [
        kb.Passage(str(n), "其他题目", "测试", "毫不相干", "其他") for n in range(40)
    ])
    try:
        assert not kb._rank(corpus, "区别甲和乙", hybrid=True)
        assert kb._rank(corpus, "营造中，乙跟甲的区别", hybrid=True) == [doc]
        assert not kb._rank(corpus, "营造中，乙跟甲的区别", hybrid=True, limit=0)
    finally:
        if corpus.db is not None:
            corpus.db.close()


def test_ranker_weights_are_shared_and_features_bounded(index):
    trace = {}
    q = "补拍对照里的拍摄质量分值比过去高，是否说明病害改善了？"
    docs = kb._rank(index, q, hybrid=True, trace=trace)
    assert docs and trace
    for source, row in trace.items():
        assert source in {d.id for d in index.docs}
        assert set(row) == {"features", "base"}
        x = row["features"]
        assert len(x) == len(vec.EVIDENCE_FEATURES) == len(vec.EVIDENCE_WEIGHTS)
        assert all(0 <= value <= high for value, high in zip(x, (3, 4, 4), strict=True))
        assert vec.evidence_score(x) == pytest.approx(sum(a * b for a, b in zip(x, vec.EVIDENCE_WEIGHTS)))
    plain = kb._rank(index, q, hybrid=True, stage="expanded")
    assert plain == kb._rank(index, q, hybrid=True, weights=(0., 0., 0.))


def test_fit_excludes_later_reviews_and_reproduces_live_values(index):
    if index.db is None:
        pytest.skip("训练数据需要 FTS5")
    items = list(study.historical(index))
    examples = list(study.comparisons(index, items))
    assert not list(study.comparisons(index, [q for q in items if q["category"] == study.REVIEW]))
    assert study.fit(examples) == vec.EVIDENCE_WEIGHTS


def test_multiple_accepted_cards_and_no_match_are_distinct(index):
    items = list(study.validate([
        {"query": "板瓦跟筒瓦怎么分？", "ids": ["manual.tiles", "hall.eaves"]},
        {"query": "哪里可以下载手机上的招聘档案", "ids": []},
    ], index))
    report = study.evaluate(index, items)
    results = report["total"]["full"]
    assert results["positive"] == results["top1"] == results["top3"] == 1
    assert results["negative"] == results["no_card"] == 1
    assert results["false_recall"] == 0


@pytest.mark.parametrize("invalid", [
    [], [{"query": "没有答案字段"}], [{"query": "未知资料", "ids": ["made.up"]}],
    [{"query": "重复", "ids": []}, {"query": "重 复?", "ids": []}],
    [{"query": "错误格式", "ids": "manual.approve"}], [{"query": "空上下文", "previous": 3, "ids": []}],
])
def test_reject_invalid_test_files(index, invalid):
    with pytest.raises(ValueError):
        list(study.validate(invalid, index))


def test_external_eval_cannot_reuse_same_query_and_previous_turn(index):
    q = {"query": "原问题", "ids": ["manual.ack"], "previous": "上一问"}
    with pytest.raises(ValueError):
        list(study.validate([{**q, "query": "原 问 题。"}], index, [q]))
    assert list(study.validate([{**q, "previous": "另一问"}], index, [q]))
