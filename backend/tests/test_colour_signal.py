"""Synthetic crops only. A colour mismatch can request review, never confirm a claim."""
from io import BytesIO

import pytest
from PIL import Image, UnidentifiedImageError

from backend import colour_signal


def png(image, **options):
    buf = BytesIO()
    image.save(buf, format="PNG", **options)
    return buf.getvalue()


def crop(rgb=(118, 118, 118), size=(120, 80)):
    return png(Image.new("RGB", size, rgb))


RED = "补图选区内可见一道红色条纹。"
BLUE = "右侧的长方形区域呈蓝色。"


def test_flags_only_the_claimed_missing_hue_without_editing_texts(monkeypatch):
    data = crop((0, 80, 220))
    lines = [BLUE, RED, "", RED, "有纹理。", "图４ 的边缘可见绿色的斑点。"]
    opened = []
    original = Image.open

    def track(*args, **kwargs):
        opened.append(1)
        return original(*args, **kwargs)

    monkeypatch.setattr(Image, "open", track)
    before = lines.copy()
    result = colour_signal.inspect(data, lines)
    assert lines == before
    assert len(opened) == 1
    assert result[0] is result[2] is result[4] is None
    assert result[1] == result[3] and result[1] is not result[3]
    assert result[5]["colour"] == "绿色"
    hit = result[1]
    assert hit["colour"] == "红色" and hit["matching_pixels"] == 0
    assert hit["chromatic_pixels"] == hit["total_pixels"] == hit["width"] * hit["height"] == 120 * 80
    assert hit["thresholds"]["min_chroma_8bit"] == 12
    assert "人工" in hit["note"] and "红色" in hit["note"]
    assert "材质" in hit["note"] and "不存在" not in hit["note"]
    assert colour_signal.conflicts(data, lines) == [r["note"] if r else "" for r in result]
    assert lines == before


@pytest.mark.parametrize(("text", "colour", "near"), [
    ("图四的右下角有一块红色的矩形。", "红色", (140, 87, 58)),
    ("选区内有一个红色方块。", "红色", (163, 77, 78)),
    ("可见若干红色立柱。", "红色", (159, 94, 92)),
    ("柱子是红色的。", "红色", (93, 8, 9)),
    ("新照片可见鲜红的装饰。", "红色", (230, 110, 175)),
    ("补图中，柱身呈朱红色。", "红色", (102, 38, 51)),
    ("左上角有红字。", "红色", (220, 63, 36)),
    ("可见橙色的横条。", "橙色", (210, 64, 32)),
    ("这张选区的边缘是黄色。", "黄色", (205, 145, 70)),
    ("图4可见绿色叶片。", "绿色", (122, 137, 52)),
    ("补图显示绿色植被。", "绿色", (85, 121, 87)),
    ("图4可见绿色植被覆盖地面。", "绿色", (111, 121, 88)),
    ("补图可见绿色圆点。", "绿色", (99, 155, 102)),
    ("这里有一片翠绿的叶子。", "绿色", (32, 109, 112)),
    ("选区边缘有蓝色斑块。", "蓝色", (51, 139, 138)),
    ("上方能看到一片蓝色的天空。", "蓝色", (101, 93, 139)),
    ("中间有紫色竖条。", "紫色", (116, 84, 178)),
])
def test_synthetic_assertions_and_wide_neighbours(text, colour, near):
    assert colour_signal.inspect(crop(), [text])[0]["colour"] == colour
    assert colour_signal.inspect(crop(near), [text]) == [None]


@pytest.mark.parametrize("line", [
    "", "图4可见色块。", "红色", "蓝色？", "能看见绿色吗", "可见一块红色，是否属实？",
    "补图未见红色。", "选区中没有红色斑点。", "可见的并非红色。", "无法排除红色痕迹。",
    "原有红色区域消失了。", "红色条纹已经擦除。", "图四红色部分已被灰块遮盖。",
    "绿色区域被覆盖。", "红色边缘已被刷掉。", "红色条纹已换成别的颜色。",
    "红色柱子已移出画面。", "红色区域被裁掉了。", "红色区域看不到了。", "缺少蓝色斑块。",
    "疑似有红色痕迹。", "可能呈蓝色。", "似乎可见绿色。", "看起来像红色的布。",
    "蓝色条纹依稀可见。", "绿色小点待确认。", "可见若干色块，颜色难以判断，可能有红色。",
    "如果是红色，建议补拍。", "请检查是否可见红色。", "建议补上蓝色的边。",
    "假定有蓝色的条纹。", "补图里有红色条纹么", "下次希望能看到红色。",
    "图2可见红色标记。", "第3张可见绿色斑点。", "图四与原图相比，能看见蓝色。",
    "补图左边有一道线，旧图中能看到红色条纹。", "第一张图上可见红色柱子。",
    "全图的右上角有绿色。", "选区外清楚可见红色斑块。", "对照照片中有黄色装饰。",
    "上次看到一块红色斑块。", "原先可以看到红色。", "曾经刷有红色油漆。",
    "第一幅可见黄色条纹。", "上图的窗为蓝色。", "底图中有黄色区域。",
    "观察员称有绿色的叶子。", "据说柱子呈红色。", "报告中提到红色痕迹。",
    "有人描述这里有蓝色条纹。", "标注写着“红色”。", "牌子上写有红色二字。",
    "有人说补图里有绿色的叶子。", "说明文字中有红色。", "口述中可见绿色。",
    "图四可见一处刻痕。词条：红色。", "这里有一块名叫红色的牌子。",
    "可见红木家具。", "补图中有红砖墙。", "有绿植和青砖。", "图中有蓝图。",
    "能看到红外设备。", "可见黄铜构件。", "上方有红楼字样。", "画面中可见红色文化展厅。",
    "这是一处绿色建筑。", "图上可见一处名为红色记忆的展馆。", "有红色旅游标识。",
    "左侧有白色柱身。", "灰蓝色区域清晰可见。", "可见黑色条纹。", "可见红棕色边框。",
    "墙面是浅绿色。", "柱身略带红色。", "有一块暗红色。", "蓝色已褪色。", "可见偏红色装饰。",
    "照片边缘可见锈红色。", "有一片土黄色。", "图中是墨绿色。", "接近红色的条纹。",
    "可见蓝绿色痕迹。", "上部有蓝色，下部有红色。", "有蓝色或绿色的斑块。",
    "补图中没有蓝色条纹，但下方有红色。", "可见红色外框，颜色尚待确认。",
])
def test_abstains_on_ambiguous_scope_polarity_and_meaning(line):
    assert colour_signal.conflicts(crop(), [line]) == [""]


def test_chroma_cutoff_and_no_resampling_even_on_boundary():
    assert colour_signal.inspect(crop((147, 136, 136)), [RED])[0]["chromatic_pixels"] == 0
    assert colour_signal.inspect(crop((11, 0, 0)), [RED])[0]["chromatic_pixels"] == 0
    assert colour_signal.conflicts(crop((148, 136, 136)), [RED]) == [""]
    image = Image.new("RGB", (2048, 257), (67, 75, 80))
    image.putpixel((2047, 256), (240, 9, 10))
    assert colour_signal.conflicts(png(image), [RED, BLUE]) == ["", ""]


def test_red_arc_includes_both_endpoints_and_wraps_at_zero():
    # 310°, 0° and 45° are all in the same arc, even with byte quantisation.
    for rgb in [(240, 0, 200), (240, 0, 0), (240, 180, 0)]:
        assert colour_signal.conflicts(crop(rgb), [RED]) == [""]
    for rgb in [(240, 0, 212), (240, 192, 0)]:
        hit = colour_signal.inspect(crop(rgb), [RED])[0]
        assert hit["thresholds"]["hue_start_deg"] == 310
        assert hit["thresholds"]["hue_end_deg"] == 45


def test_uncertain_alpha_small_and_oversized_inputs():
    image = Image.new("RGBA", (32, 32), (90, 90, 90, 255))
    assert colour_signal.conflicts(png(image), [RED])[0]
    for alpha in (254, 0):
        image.putpixel((0, 0), (90, 90, 90, alpha))
        assert colour_signal.inspect(png(image), [RED]) == [None]
    indexed = Image.new("P", (32, 32), 0)
    assert colour_signal.inspect(png(indexed, transparency=0), [RED]) == [None]
    assert colour_signal.inspect(png(image.convert("RGB"), transparency=(90, 90, 90)), [RED]) == [None]
    assert colour_signal.inspect(crop(size=(31, 100)), [RED]) == [None]
    assert colour_signal.inspect(crop(), []) == []
    with pytest.raises(ValueError, match="2048"):
        colour_signal.inspect(crop(size=(2049, 32)), [RED])
    with pytest.raises(UnidentifiedImageError):
        colour_signal.inspect(b"not a PNG", [RED])


def test_skips_animated_png_and_rejects_other_containers():
    frame = Image.new("RGB", (48, 48), (95, 95, 95))
    other = Image.new("RGB", frame.size, (225, 12, 15))
    animated = png(frame, save_all=True, append_images=[other])
    assert colour_signal.inspect(animated, [RED]) == [None]
    buf = BytesIO()
    frame.save(buf, format="JPEG")
    with pytest.raises(UnidentifiedImageError):
        colour_signal.inspect(buf.getvalue(), [RED])
