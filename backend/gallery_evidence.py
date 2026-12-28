"""Only the public teaching model's checked grid and roof labels can support these answers."""
from __future__ import annotations

from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import re

from .lingling_knowledge import Passage

GRID_SHA = "614db2bdc0c9381a43925810c41ff2319ac5b471e4b27f59d56efd4674358e7c"
GRID = Path(__file__).parent / "data/hall_grid.v1.json"


@lru_cache(maxsize=1)
def passages() -> tuple[Passage, ...]:
    """The export check measures all four bundled meshes, never an uploaded model."""
    try:
        raw = GRID.read_bytes()
        if sha256(raw).hexdigest() != GRID_SHA:
            return ()
        data = json.loads(raw)
        xs = data["front_x_m"]
        widths = [round(b - a, 4) for a, b in zip(xs, xs[1:])]
        count = sum(len(row["x_m"]) for row in data["rows"])
        if (len(data["source"]) != 4 or data["columns"] != count or not widths or min(widths) <= 0
                or len(widths) != data["bays"] or widths != data["bay_widths_m"]
                or not {"黛瓦", "筒瓦", "板瓦"}.issubset(data["tile_labels"])):
            return ()
    except (OSError, TypeError, KeyError, ValueError):
        return ()
    spacing = "、".join(f"{x:g}" for x in widths)
    bottom, top = data["shaft_y_m"]
    grid = Passage(
        "gallery.hall.grid", "听雨轩 · 模型柱网和面阔",
        "scripts/check_hall_grid.py · backend/data/hall_grid.v1.json · Columns",
        f"听雨轩教学模型正面有 {len(widths)} 个开间。前廊 {len(xs)} 根柱子的中心从左至右相距 {spacing} 米，"
        f"首尾柱心之间共 {xs[-1]-xs[0]:g} 米。柱网层共有 {count} 根立柱，包含前廊柱。"
        f"朱漆柱身从标高 {bottom:g} 到 {top:g} 米，高 {top-bottom:g} 米，不含柱础。"
        "四档模型的柱位一致。以上只描述模型，不能当作实地测绘数据。", "",
    )
    roof = Passage(
        "gallery.hall.roof", "听雨轩 · 屋面材质和瓦件标注",
        "frontend/src/features/viewer/hall.ts · Roof/Tiles · backend/data/hall_grid.v1.json",
        "听雨轩教学模型是歇山屋顶，屋面材质标为「黛瓦」。展厅「瓦当与滴水」讲解同时提到筒瓦和板瓦。"
        "这些名称来自模型材质和教学标注，无法据此判断真实瓦件的年代、用料或工艺。", "",
    )
    return grid, roof


_BAYS = re.compile(r"开间|几(?:个)?间|面阔|明间(?:多宽|宽度)|柱(?:间距|距)|柱心(?:距离|间距)|柱网(?:间距|尺寸)")
_COLUMN = re.compile(r"立柱|柱子|前廊柱|柱网|木柱|朱柱|檐柱|廊柱|柱身|多少根柱|几根柱")
_SHAFT = re.compile(r"(?:柱子|立柱|木柱|柱身|前廊柱|廊柱|柱)(?:的|有|到底|一共|总共|身)*(?:高(?:度|多少|几米|是)|多高|多少米高)(?:是|为|多少|几|多高|米|呢|啊|吗|[?。!])*$")
_QUANTITY = re.compile(r"多少|几(?:根|个|处|排|块|件|间|米)|数量|总数|有.{0,10}根|[零一二三四五六七八九十百\d]+根")
_ROOF = re.compile(r"(?:屋面|屋顶|屋盖|屋瓦|瓦件|瓦片|瓦面|用[的了]?|铺[的了]?).{0,10}"
                   r"(?:(?:哪|什么|啥|何).{0,6}(?:瓦|材质|形式|样式|屋顶|颜色)|黛瓦|筒瓦|板瓦|歇山|庑殿)|"
                   r"(?:筒瓦|板瓦|黛瓦).{0,6}(?:有吗|用上|用到|铺在)|(?:哪|什么|啥|何).{0,4}(?:瓦|屋顶)[?。!]*$")
_UNMEASURED = re.compile(
    r"(?:(?:几|多少)[个件块片根组攒斗层朵套方立米张斤吨]+.{0,4}"
    r"(?:木材|木料|木头|木块|木板|瓦片|砖|石料|斗拱|构件|椽|梁)|(?:木材|用料|木料|方木|用木量|木块|瓦片).{0,9}(?:多少|几[块根片件方吨]|数量|总数))|"
    r"哪种木|什么木|树种|木料品种|木材种类|木材用量|木料用量|(?:檐柱|金柱|角柱|中柱|瓜柱|山柱|内柱).{0,6}(?:几根|多少|数量)|"
    r"上釉|带釉|窑口|真实用料|哪年烧|材质配方|木料体积|瓦件数量|瓦片尺寸|厚度|直径|净宽|净距|边长|通高|檐高|屋脊高度|柱高|多高|多粗|多厚|多重|多少吨|进深")
_UNRELATED = re.compile(r"设置|导出|下载|截图|快捷键|编号|配对|图纸|图生|建模任务|控制台|缩放|实测|现场|实物|施工|安全|费用|承重|实景|年代|历史|真实|材积|成本|定额|加固|上限|下限")
_ALTERNATIVE = re.compile(r"改为|换成|调整|自定义|重新建|假如|假设|造一|能否建|能不能建|想要|帮我|替我|支持.{0,6}(?:设|调|改)")
_COMPONENT = re.compile(r"观察点|热点|构件点|点击|定位构件|展示点|导览")


def match(q: str, subjects: frozenset[str]):
    """None means unrelated. An empty list means an unsupported attribute."""
    if _UNMEASURED.search(_SHAFT.sub("", q)):
        return []
    grid = bool(_BAYS.search(q) or _SHAFT.search(q) or _COLUMN.search(q) and _QUANTITY.search(q))
    roof = bool(_ROOF.search(q))
    if not grid and not roof:
        return None
    if (subjects != {"听雨轩"} or grid and roof or _COMPONENT.search(q)
            or _UNRELATED.search(q) or _ALTERNATIVE.search(q) or not passages()):
        return []
    if grid and re.search(r"侧面|山墙|后面|后墙|山面|柱础|后排|中柱|几排|第几|哪根|哪一根|第.{1,3}根", q):
        return []
    if roof and re.search(r"斗拱|梁柱|门窗|柱础|匾额|柱子|侧墙|多少|几片|几块|几种|颜色编号|价格|材质参数|烧制|产地", q):
        return []
    return [passages()[0 if grid else 1]]
