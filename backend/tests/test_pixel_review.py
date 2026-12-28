from io import BytesIO

from PIL import Image, ImageDraw
import pytest

from backend.pixel_review import neutral_tiles, screen_retake


def patch(count, color=(130, 130, 130)):
    img = Image.new("RGB", (128, 128), (50, 65, 175))
    draw = ImageDraw.Draw(img)
    for n in range(count):
        x, y = 16*(n%8), 16*(n//8)
        draw.rectangle((x, y, x+15, y+15), fill=color)
    result = BytesIO()
    img.save(result, format="PNG")
    return result.getvalue()


@pytest.mark.parametrize("before,after,flag", [
    (64, 0, True), (48, 4, True), (47, 0, False), (48, 5, False),
    (0, 64, False), (64, 64, False), (0, 0, False),
])
def test_only_downgrade_on_strong_change(before, after, flag):
    source = dict(judgment="灰块依旧遮挡匾额。", status="支持", evidence="图4左侧仍有灰块。")
    result, = screen_retake([source], patch(before), patch(after))
    assert result["pixel_review"]["flagged"] is flag
    assert result["status"] == ("证据不足" if flag else "支持")
    assert "pixel_review" not in source and source["status"] == "支持"


def test_do_not_downgrade_unrelated_or_negated_observations_or_promote():
    items = [
        dict(judgment="左侧未见灰块。", evidence="图4左侧未见灰色遮挡。", status="修正"),
        dict(judgment="匾额中央有金色字形。", evidence="图2有灰块，图4中央出现字形。", status="支持"),
        dict(judgment="灰块是否存在待核。", evidence="无法确定。", status="证据不足"),
    ]
    reviewed = screen_retake(items, patch(64), patch(0))
    assert [i["status"] for i in reviewed] == ["修正", "支持", "证据不足"]
    assert not any(i["pixel_review"]["flagged"] for i in reviewed)


def test_avoid_black_white_colored_and_textured_tiles():
    for color in ((0, 0, 0), (255, 255, 255), (110, 140, 170)):
        assert neutral_tiles(patch(64, color)) == 0
    img = Image.new("RGB", (128, 128), "gray")
    draw = ImageDraw.Draw(img)
    for x in range(0, 128, 2):
        draw.line((x, 0, x, 127), fill=(99, 99, 99))
    b = BytesIO()
    img.save(b, format="PNG")
    assert neutral_tiles(b.getvalue()) == 0

