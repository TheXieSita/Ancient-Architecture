"""A real citation can still refer to the wrong feature, building or unit."""
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from backend import fact_requirements, grounded_answer, lingling


def ask(text, previous=""):
    app = FastAPI()
    app.include_router(lingling.router)
    history = [dict(role="user", content=q) for q in [previous, text] if q]
    with TestClient(app) as client, patch.object(lingling, "HTTPModel", side_effect=AssertionError("offline")):
        result = client.post("/api/lingling/knowledge", json=dict(history=history, knowledge=True, scene=""))
    assert result.status_code == 200
    assert result.headers["cache-control"] == "no-store"
    return result.json()


@pytest.mark.parametrize("text,prior", [
    ("换成灰瓦屋也能点十二个热点吗？", "听雨轩有哪些模型精度？"),
    ("那有几个热点？", "灰瓦屋在哪看？"),
    ("灰瓦屋有几个观察点？", ""),
])
def test_no_number_borrowed_from_another_building(text, prior):
    assert ask(text, prior) == {"answer": "", "sources": []}


@pytest.mark.parametrize("text,expected,fragment", [
    ("听雨轩有几个观察点？", "hall.tour", "12 个观察点"),
    ("书院局部调查需要花多少钱？", "tingyu.action.survey", "15000 元"),
    ("听雨书院临时防护多少钱？", "tingyu.action.protect", "10000 元"),
    ("访问权怎么撤销？", "manual.revoke", "授权"),
    ("我不允许接管本页", "manual.stop", "停止接管"),
    ("斗拱有什么用？", "hall.dougong", "承托"),
])
def test_public_api_keeps_valid_answers(text, expected, fragment):
    result = ask(text)
    source, = result["sources"]
    assert source["id"] == expected
    assert fragment in result["answer"]
    assert source["evidence"] == result["answer"][:220]


def test_single_object_inherits_sentence_but_not_next_topic():
    text = "听雨轩提供分层查看。共 12 个热点。灰瓦屋另拍。它的屋面待查。"
    assert grounded_answer.investigate("听雨轩有多少观察点？", "", text).allowed
    assert not grounded_answer.investigate("灰瓦屋有多少观察点？", "", text).allowed
    assert not grounded_answer.investigate("一共有几个热点？", "灰瓦屋怎么开？", text).allowed


def test_action_cannot_bypass_admission_or_permission():
    q = "听雨书院墙体处理需要几天？"
    doc = lingling._SCOPE_NOTE
    assert grounded_answer.select(q, "", []) == []
    assert grounded_answer.select(q, "", [doc]) == [doc]
    assert fact_requirements.select("允许偏差是多少？", [doc]) == [doc]
    assert fact_requirements.select(q, []) == []


@pytest.mark.parametrize("query,unrelated,supported", [
    ("地形图比例尺是多少？", "材和分是模数。", "图纸比例尺为1:500。"),
    ("外框包含边界点吗？", "边界按上、下顺序记录。", "边界点包含在内。"),
    ("设备具体型号呢？", "请使用非接触设备。", "型号见设备铭牌。"),
    ("屋面和柱子的费用明细？", "合计 80 元。", "其中屋面 60 元，木柱 20 元。"),
    ("汉代和唐代的形制有什么区别？", "各朝代形制不同。", "汉代为甲，唐代为乙。"),
    ("石料允许偏差是多少？", "单块宽 200 毫米。", "允许偏差为 5 毫米。"),
    ("导出后长边多少像素？", "上传不能超过 500 万像素。", "导出后长边为 2048 像素。"),
])
def test_field_must_be_supported_by_body(query, unrelated, supported):
    assert fact_requirements.missing(query, unrelated)
    assert not fact_requirements.missing(query, supported)


def test_amount_and_signboard_are_not_details_about_parts_or_device_brand():
    assert not fact_requirements.missing("屋面处理多少钱？", "费用为 55000 元。")
    assert not fact_requirements.missing("檐下的牌子能看清吗？", "可对照匾额。")
