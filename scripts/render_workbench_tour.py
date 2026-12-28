"""从本地测试环境的首屏截图生成两个独立的离线阅图文件。

在含 work/round3/{before-ui,after-ui} 的内部工作目录中运行本脚本。
依赖 Pillow。成品不依赖 Python、服务器、字体文件或旁边的图片目录。
截图上若有配置字段，重新采集时须先目检确认未填入凭证和个人资料。
"""

from __future__ import annotations

import base64
import json
import re
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from typing import NamedTuple

from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / "work" / "round3"
TOUR = ROOT / "工作台导览.html"
REVIEW = ROOT / "UI整改前后对照.html"
MAX_TOUR_BYTES = 12_000_000

# 与 screens.cjs 的浏览器视口一一对应。夜色与晨曦并非同尺寸的换色推演。
VIEWS = {
    "d": ("桌面", 1440, 900, "白天"),
    "m": ("手机", 390, 844, "白天"),
    "h": ("横屏", 1024, 768, "白天"),
    "t": ("竖屏平板", 768, 1024, "白天"),
    "s": ("小屏手机", 320, 740, "白天"),
    "a": ("晨光桌面", 1280, 800, "清晨"),
    "u": ("暮色手机", 390, 844, "黄昏"),
    "n": ("夜间桌面", 1366, 800, "夜间"),
}


class Plate(NamedTuple):
    key: str
    group: str
    name: str
    title: str
    note: str
    desktop_change: str
    mobile_change: str


PLATES = [
    Plate(
        "home", "照片会勘", "工作台首页",
        "从一张照片开始",
        "在工作台，可以选自己的照片，也可以先看内置案例。试着对照祈年殿的两张照片，找出模型读错的匾字。",
        "画面选项收进取景框右下角。三个示例都写明了要做什么、约需多久。",
        "常用入口移到底栏。画面选项收进取景框，首屏能看到祈年殿案例的任务和时长。",
    ),
    Plate(
        "desk", "照片会勘", "原图预览",
        "先看全图，还是先圈出匾额？",
        "预览近照时，可以直接框选感兴趣的部位。若要发送原图做全图观察，先看模型配置和费用提示。",
        "框选和放大移到原图上方。观察项并排呈现，开始前可见模型未配置和费用提示。",
        "七步流程收成当前步骤。框选移到照片上方，开始观察前可见模型未配置和费用提示。",
    ),
    Plate(
        "reading", "照片会勘", "模拟等待",
        "模拟等待，随时可以停下",
        "测试时拦截了观察请求，用来展示等待阶段和「停止等待」入口。这一页没有调用模型，也没有生成诊断结果。",
        "增加等待阶段和结果占位，将停止入口移到观察面板顶部。两张图均为拦截请求后的模拟等待。",
        "停止入口移到全图观察标题旁，下方列出当前阶段与等待时间。两张图均为模拟等待。",
    ),
    Plate(
        "story", "祈年殿复核", "定位匾额",
        "沿中线向上，找到那块竖匾",
        "红框 R-01 标出最上层屋檐下的匾额。只看这张远景，哪些笔画能辨清？先记下自己的判断，再看模型怎么读。",
        "把观察目标和远景局部放在说明开头，背景知识折叠。底部补上章节进度和下一步。",
        "案例名和任务分行，章节改成单行排列。首屏可见进度与「去看初图局部」按钮。",
    ),
    Plate(
        "replay", "祈年殿复核", "会勘回放",
        "两次判断一致，就能采信吗？",
        "这份已保存的记录里，初审把匾字读成「新年」，复核也表示支持。放大近照看看，匾上究竟写着什么。",
        "初审与复核按同一条目编号对齐，四步回放单列一行。局部尺寸与技术详情分开。",
        "标题栏与步骤缩短，坐标移入技术详情。首屏能看到提醒读者核查误判的提示。",
    ),
    Plate(
        "retake", "祈年殿复核", "清晰补图",
        "补图里还有灰块吗？",
        "另一组受控测试给初图加了灰块。清晰补图已经露出蓝底、金框和匾字，模型仍在描述遮挡，这条判断未通过验收。",
        "选区统一为 R-01，标明模型判断未通过验收。四种案例入口独占一行，调用细节收起。",
        "将附加操作收入菜单，案例切换排成一行。首屏同时露出灰块初图与清晰补图的完整裁剪。",
    ),
    Plate(
        "archive", "档案与协作", "数字档案",
        "一张原图，一卷档案",
        "本地还没有保存选区，也能查阅祈年殿公开案卷。清晰原图与模拟模糊图并排展示，便于判断哪些细节已经看不清。",
        "空卷宗隐藏无内容可筛的搜索栏，补上示例档案入口。公开案卷增加缩略图与阅读提示。",
        "空卷宗给出选照片和查看示例两个入口。公开案卷上移，首屏能看到清晰与模糊的对照。",
    ),
    Plate(
        "agents", "档案与协作", "协作中心",
        "派单前确认范围，交回后核对版本",
        "选好照片和构件，再按任务授权给外部助手。交回的模型要与原图和任务记录逐一核对，是否采用由人决定。",
        "左栏从示范模型改为照片、授权、派单与版本验收流程，保留查看示范模型的入口。",
        "本机配对移到顶部，流程说明紧随其后。示范模型改用单独入口。",
    ),
    Plate(
        "settings", "档案与协作", "服务设置",
        "按任务分别配置模型",
        "文字会商、视觉复核、图片编辑和三维生成各自配置。截图中的服务均待配置，保存设置本身不会发起模型调用。",
        "表单提示移到对应输入框下方，显示开关贴近密钥字段。服务连接体检位置上移。",
        "用浅底与侧边线标识当前设置项。分组说明更紧凑，首屏可见服务商和接口地址。",
    ),
    Plate(
        "download", "档案与协作", "客户端说明",
        "哪些工作需要联网？",
        "Windows 版面向本机档案管理，安卓端需要连接服务。截图中两个客户端均显示「准备中」，导览不提供安装包。",
        "移除重复的「准备中」按钮，增加各端用途与网络条件对照。截图中两个客户端均未提供安装包。",
        "用平台说明代替重复的「准备中」按钮，缩短扫码提示。截图中两个客户端均未提供安装包。",
    ),
    Plate(
        "school", "修缮实训", "听雨书院",
        "第八天有雨，先做哪一项？",
        "临时防护要一天，屋面处理要六天。把这两个选择放进预算、工期和雨期里比较。雨情、金额和工期均为教学设定。",
        "雨期提示从立面图下方移到项目数据下方。右侧标出当前区域，底部列出已选行动与执行入口。",
        "项目操作收进菜单，雨期提示提前到现场勘看之前。预算、剩余天数和未解决问题分区显示。",
    ),
    Plate(
        "viewer", "修缮实训", "听雨轩展厅",
        "从屋脊看到斗拱",
        "工作台的三维展厅可以揭顶看梁架，也能单看斗拱。图中是听雨轩原创教学模型，形制与尺寸不能当作测绘依据。",
        "展陈、视角与构件选择增加文字分组，热点开关明确标作「显示热点」，示范助手移出模型区。",
        "版本与精度收进单独入口，模型区上移。视角和构件特写改用选择框，首屏可见研习提示。",
    ),
]


def encode_shot(key: str) -> tuple[str, str]:
    """只读固定清单，跳过未列入导览的文件和目录。"""
    edition, view, page = key.split("/")
    detail = page == "question"
    name = "question.png" if detail else f"{view}-{page}.jpg"
    source = ROOT / f"{edition}-ui" / name
    if source.resolve() != source or not source.is_file():
        raise ValueError(f"截图缺失或不是普通本地文件 {source}")
    payload = source.read_bytes()
    media = "png" if detail else "jpeg"
    with Image.open(BytesIO(payload)) as image:
        if image.format != media.upper() or image.size != VIEWS[view][1:3]:
            raise ValueError(f"截图格式或尺寸与预设不符 {source}")
        if image.getexif() or image.info.get("comment") or image.info.get("xmp"):
            raise ValueError(f"截图含额外元数据，需重新核对 {source}")
        # 两端对照与桌面/手机主视图保留同一份原始 JPEG 字节。
        # 仅额外六种画幅按原分辨率转码，避免裁剪、缩放或重绘页面。
        if view not in ("d", "m"):
            out = BytesIO()
            image.save(out, "WEBP", quality=88, method=4)
            if out.tell() < len(payload):
                media, payload = "webp", out.getvalue()
    b64 = base64.b64encode(payload).decode("ascii")
    return key, f"data:image/{media};base64,{b64}"


def inline(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def render(shots: dict[str, str], review: bool) -> str:
    views = {k: v for k, v in VIEWS.items() if not review or k in ("d", "m")}
    pages = []
    for p in PLATES:
        page = {"key": p.key, "group": p.group, "name": p.name}
        if review:
            page.update(d=p.desktop_change, m=p.mobile_change)
        else:
            page.update(title=p.title, note=p.note)
        pages.append(page)
    files = {}
    for edition in (["after", "before"] if review else ["after"]):
        for view in views:
            for p in PLATES:
                files[f"{edition}/{view}/{p.key}"] = shots[f"{edition}/{view}/{p.key}"]
    if not review:
        files["after/m/question"] = shots["after/m/question"]
    content = re.sub(
        r"\[\[(tour|review)\]\](.*?)\[\[/\1\]\]",
        lambda m: m[2] if (m[1] == "review") == review else "",
        TEMPLATE, flags=re.S,
    )
    data = {"pages": pages, "views": views, "images": files}
    title = "UI 整改前后对照" if review else "工作台导览"
    return content.replace("@@TITLE@@", title).replace("@@DATA@@", inline(data))


def main() -> None:
    requests = [
        f"{edition}/{view}/{p.key}"
        for edition in ("before", "after")
        for view in VIEWS
        if edition == "after" or view in ("d", "m")
        for p in PLATES
    ]
    requests.append("after/m/question")
    with ThreadPoolExecutor(max_workers=4) as pool:
        shots = dict(pool.map(encode_shot, requests))
    tour, review = render(shots, False).encode("utf-8"), render(shots, True).encode("utf-8")
    if len(tour) >= MAX_TOUR_BYTES:
        raise RuntimeError(f"工作台导览体积超限 {len(tour):,} bytes")
    for path, data in ((TOUR, tour), (REVIEW, review)):
        if path.is_symlink():
            raise ValueError(f"输出位置不能是符号链接 {path}")
        path.write_bytes(data)
        print(f"{path.name}  {len(data):,} bytes")


TEMPLATE = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>古建修缮局 · @@TITLE@@</title>
<style>
:root {
  --pine: #123b38;
  --ink: #192f32;
  --jade: #105e55;
  --gold: #f0d9a2;
  --paper: #fcfdfb;
  --mist: #dbe7e4;
  --dim: #4a625f;
  --song: "Songti SC","STSong","Noto Serif CJK SC","SimSun",serif;
  --rail: clamp(222px,17.5vw,292px);
  --margin: clamp(16px,2.1vw,44px);
  --handle: 50%;
  font: 14px/1.55 "PingFang SC","Microsoft YaHei UI","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  color: var(--ink);
  background: var(--paper);
}
* { box-sizing:border-box }
html,body { margin:0; height:100%; overflow:hidden }
body { height:100dvh }
button,select,input { color:inherit; font:inherit; cursor:pointer; touch-action:manipulation }
button {
  border:0; padding:0 12px; border-radius:6px; background:none;
  display:inline-flex; align-items:center; justify-content:center;
  gap:7px; min-height:38px; white-space:nowrap;
}
button:disabled { opacity:.38; cursor:default }
button:hover:not(:disabled),.choose:hover { background:#e5efeb; color:var(--jade) }
button:active:not(:disabled) { transform:translateY(1px) }
:focus-visible,.choose:focus-within { outline:3px solid #b97412; outline-offset:2px }
[hidden] { display:none!important }
button.square { width:38px; padding:0; flex:none }
svg { width:18px; height:18px; flex:none; stroke:currentColor; stroke-width:1.75; stroke-linejoin:round; stroke-linecap:round; fill:none }
.defs { position:absolute; width:0; height:0; overflow:hidden }
h1,h2,h3,p,dl,dd { margin:0 }
h1,h2,h3 { font-family:var(--song); font-weight:700; line-height:1.35 }
.layout { display:flex; height:100% }
#rail {
  display:flex; flex-direction:column;
  background:var(--pine); color:#f2faf5;
  width:var(--rail); height:100%; flex:none;
}
.brand { padding:clamp(21px,3.5vh,42px) 0 clamp(15px,2.5vh,30px); display:flex; gap:14px; align-items:center; margin:0 10% }
.brand>svg { width:45px; height:45px; color:var(--gold); stroke-width:1.75 }
.brand h1 { font-size:clamp(20px,1.5vw,25px); letter-spacing:.06em; font-weight:700 }
.brand p { margin-top:4px; color:#c2d8d2; font-size:13px; letter-spacing:.06em }
#list { flex:1; min-height:0; overflow:auto; padding:0 6% 12px; scrollbar-width:thin; scrollbar-color:#5b807b var(--pine) }
#list h3 {
  font:500 12px/1.5 "PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;
  letter-spacing:.14em; color:#a2c5bb; display:flex; align-items:center;
  gap:13px; margin:clamp(15px,2.6vh,32px) 14px 6px;
}
#list h3:first-child { margin-top:10px }
#list h3::after { content:""; flex:1; height:1px; background:#38605b }
#list button {
  position:relative; width:100%; min-height:clamp(35px,4.75vh,50px);
  justify-content:flex-start; gap:14px; color:#e8f1ec;
  padding:0 14px; font-size:clamp(14px,1vw,16px);
}
#list button span { font:14px/1 Georgia,serif; color:#a8c8c0; font-variant-numeric:lining-nums tabular-nums }
#list button:hover,#shutRail:hover { background:#25504b; color:#fff }
#list button[aria-current=page] { background:#285853; color:var(--gold); font-weight:600 }
#list [aria-current=page]::after {
  position:absolute; content:""; right:16px; height:7px; width:7px; background:var(--gold); transform:rotate(45deg)
}
#list [aria-current=page] span { color:inherit }
#rail :focus-visible { outline-color:var(--gold); outline-offset:-2px }
.foot { display:flex; flex-direction:column; padding:14px 0 clamp(16px,3vh,38px); margin:0 10%; border-top:1px solid #39605b; color:#c2d8d2; font-size:12px }
.foot b { font-size:13px; color:#e4efeb; margin-bottom:2px; font-weight:500 }
main { min-width:0; flex:1; display:grid; grid-template-rows:auto minmax(0,1fr) auto; height:100% }
.tools { padding:10px var(--margin); min-height:62px; display:flex; align-items:center; gap:14px; color:#37544f; background:var(--paper) }
.presets,.actions,.zoom,.versions { display:flex; align-items:center; gap:2px }
.presets,.versions { border-radius:7px; background:#edf3f1; padding:3px }
.tools button,.choose { font-size:14px; min-height:35px }
.choose { display:flex; align-items:center; position:relative; padding:0 9px 0 13px; gap:4px; border-radius:6px; white-space:nowrap }
.choose svg { width:15px }
.choose select { position:absolute; inset:0; width:100%; height:100%; opacity:0; color:var(--ink); background:#fff; font-size:15px }
.tools [aria-pressed=true],.choose.active { color:var(--jade); font-weight:600; background:#fff; box-shadow:0 1px 4px #193c3729 }
#sizeText { font-size:13px; color:var(--dim); font-variant-numeric:tabular-nums; white-space:nowrap }
.zoom { margin-left:auto }
#fit { min-width:54px; padding:0 4px; font-variant-numeric:tabular-nums }
.actions { padding-left:12px; border-left:1px solid var(--mist) }
#openRail,#shutRail,.mobile-note,#readCaption { display:none }
#stage {
  position:relative; overflow:hidden; min-height:0;
  background-color:#e2ebe8;
  background-image:radial-gradient(#264b401c .9px,transparent 1px);
  background-size:18px 18px; user-select:none; touch-action:none;
  box-shadow:inset 0 1px #24474115,inset 0 -1px #24474115;
}
#stage:focus-visible { outline-offset:-3px }
#plate { position:absolute; left:0; top:0; background:white; cursor:zoom-in; box-shadow:0 8px 30px #0b2a2721,0 0 0 1px #15343126 }
#plate img { width:100%; height:100%; display:block; pointer-events:none; position:absolute; inset:0 }
#stage.enlarged { cursor:grab }
#stage.enlarged #plate { cursor:inherit }
#stage.dragging { cursor:grabbing }
.desk { display:flex; align-items:center; padding:clamp(16px,2.4vh,32px) var(--margin); gap:24px }
.annotation { flex:1; min-width:0 }
.heading { display:flex; gap:15px; align-items:center }
#title { letter-spacing:.025em; font-size:clamp(20px,1.55vw,28px); text-wrap:balance }
#pageNo {
  font:17px/1 Georgia,serif; color:#426360; font-variant-numeric:lining-nums tabular-nums;
  padding-right:14px; border-right:1px solid #b9cfca; white-space:nowrap;
}
#note { color:#425a57; margin-top:7px; line-height:1.7; max-width:52em; font-size:clamp(14px,1vw,16px) }
.turn { display:flex; align-items:center; gap:10px }
#prev,#next { height:44px; border:1px solid #b3ccc6 }
#next { background:var(--jade); color:#fff; border-color:var(--jade); gap:13px; padding:0 18px; font-weight:600 }
#next:hover { background:#09483f }
#detail { color:var(--jade); padding:0 8px; font-weight:500 }
#detail span { border-bottom:1px solid #accac4 }
body.expanded .layout>#rail,body.expanded .desk { display:none }
body.expanded #stage { background-color:#152c2d; background-image:none }
body.expanded #openRail { display:flex }
dialog { padding:0; border:0; color:var(--ink); background:var(--paper); border-radius:12px; box-shadow:0 14px 64px #0a242a46; max-height:92dvh; max-width:94vw }
dialog::backdrop { background:#10272699 }
#drawer { margin:0; height:100%; max-height:100%; border-radius:0 10px 10px 0; --rail:min(300px,92vw) }
#drawer #shutRail { display:inline-flex; margin-left:auto }
#drawer #rail { display:flex }
#drawer .brand { margin:0 6% 0 9%; padding-block:18px 8px }
#drawer #list h3 { margin-block:10px 4px }
#drawer .foot { padding-block:12px }
#drawer #list button { min-height:44px }
.panel { width:515px; padding:0 clamp(16px,3vw,30px) 25px }
.panel header { position:sticky; top:0; z-index:1; background:var(--paper); display:flex; justify-content:space-between; align-items:center; padding:18px 0 12px; border-bottom:1px solid var(--mist) }
.panel h2 { font-size:22px }
.panel p { margin-top:14px; line-height:1.75 }
.panel dl { margin:18px 0 }
.panel dl>div { display:flex; justify-content:space-between; align-items:center; margin:10px 0; flex-wrap:wrap; gap:5px }
.panel kbd { display:inline-block; border:1px solid #c4d4cf; border-bottom-width:2px; border-radius:4px; font:14px/22px sans-serif; text-align:center; margin:0 1px; min-width:27px; padding:0 5px }
.panel .caution { color:var(--dim); font-size:13px; padding-top:14px; border-top:1px solid var(--mist) }
[[tour]]
#proof { width:790px }
.proof-body { display:grid; grid-template-columns:1fr auto; gap:28px; padding-top:20px }
.proof-body h3 { font-size:19px; margin:12px 0; color:var(--jade) }
#proofImage { width:min(390px,36vw); height:auto; border:1px solid var(--mist) }
.crop { margin-top:18px; aspect-ratio:5/3; overflow:hidden; background:#dee9e6; position:relative }
#nearImage { display:block; position:absolute; width:450%; height:auto; left:-106.25%; top:-161.45% }
[[/tour]]
[[review]]
#curtain { position:absolute; inset:0; pointer-events:none }
.oldTag,.newTag { position:absolute; top:10px; padding:6px 12px; border-radius:5px; color:#fff; font-weight:600 }
.oldTag { left:12px; background:#7d4d34 }
.newTag { right:12px; background:#0d594e }
.rule { position:absolute; left:var(--handle); top:0; bottom:0; width:2px; margin-left:-1px; background:#fff; box-shadow:0 0 4px #173634 }
.rule b { position:absolute; top:50%; left:1px; transform:translate(-50%,-50%); display:grid; place-items:center; width:40px; height:40px; border-radius:50%; font:26px/1 Georgia,serif; color:var(--jade); background:#fff; box-shadow:0 2px 12px #0c3a3560 }
#divider { position:absolute; opacity:0; width:calc(100% + 44px); height:44px; left:-22px; top:calc(50% - 22px); margin:0; cursor:ew-resize; appearance:none; pointer-events:auto; touch-action:none }
#curtain .rail-line { position:absolute; left:calc(var(--handle) - 16px); width:32px; height:100%; cursor:ew-resize; pointer-events:auto; touch-action:none }
#divider::-webkit-slider-thumb { appearance:none; width:44px; height:44px }
#divider::-moz-range-thumb { width:44px; height:44px }
#curtain:focus-within .rule b { outline:3px solid #b97412; outline-offset:2px }
@media (max-width:1250px) { #sizeText { display:none } }
[[/review]]
@media (min-width:1041px) and (max-height:830px) {
  .brand { padding-block:17px 12px }
  #list h3 { margin-block:11px 4px }
  #list button { min-height:clamp(32px,4.73vh,39px) }
  .foot { padding-block:10px 14px }
}
@media (max-width:1040px),(max-height:620px) {
  .layout>#rail { display:none }
  #openRail { display:inline-flex; padding:0 5px; color:var(--jade) }
  .mobile-note { display:inline; font-size:12px; color:var(--dim); margin-right:auto }
  .desk { display:block; padding:14px var(--margin) max(12px,env(safe-area-inset-bottom)) }
  .turn { margin-top:10px }
  #detail:not([hidden])+.mobile-note { display:none }
  #detail { margin-right:auto; padding:0 2px }
  .tools { gap:9px }
}
@media (max-width:815px) {
  #sizeText { display:none }
  .tools { padding:8px 12px; min-height:54px }
  .tools button,.choose { padding-inline:8px }
  .tools .square { width:36px }
  .actions { padding-left:4px }
  [[review]].versions { order:5 }[[/review]]
}
@media (max-width:690px) {
  :root { --margin:14px }
  .tools { display:grid; grid-template-columns:auto 1fr auto; gap:5px 8px; padding:8px var(--margin) 6px }
  .tools button,.choose { min-height:37px; font-size:13px; padding-inline:8px; gap:4px }
  #openRail { padding:0; min-width:37px }
  .presets { justify-self:center }
  .presets button svg { display:none }
  .choose { padding-inline:8px 4px }
  .zoom { grid-row:2; grid-column:2 / 4; justify-self:end }
  .zoom .square { width:42px }
  .actions { padding:0; border:0; gap:2px }
  .actions .square { width:34px }
  [[tour]]
  #sizeText { display:inline; grid-row:2; grid-column:1 / 3; justify-self:start; pointer-events:none; font-size:12px }
  .proof-body { display:flex; flex-direction:column; gap:18px; padding-top:8px }
  #proofImage { width:min(100%,390px); align-self:center }
  [[/tour]]
  [[review]]
  .versions { grid-row:2; grid-column:1 / 3; justify-self:start }
  .versions button { padding-inline:7px }
  [[/review]]
  .desk { padding-top:12px }
  .heading { gap:10px }
  #title { font-size:19px; letter-spacing:0 }
  #pageNo { font-size:15px; padding-right:10px }
  #note { font-size:13px; margin-top:6px; line-height:1.6 }
  .turn { gap:7px }
  #next { padding-inline:13px; gap:7px }
  #prev,#next { height:42px }
  .panel h2 { font-size:20px }
}
@media (max-width:390px) {
  :root { --margin:10px }
  .tools { column-gap:4px }
  .tools button,.choose { padding-inline:6px }
  #fit { min-width:46px; padding:0 }
  .zoom .square { width:36px }
  .tools .actions .square { width:32px }
  #title { font-size:17px }
  #pageNo { font-size:14px; padding-right:7px }
  .heading { gap:8px }
  #next { padding-inline:11px }
  #prev { padding-inline:10px }
  [[review]].versions button { padding-inline:5px; font-size:12px }[[/review]]
}
@media (max-width:357px) {
  #openRail span { display:none }
}
@media (max-height:560px) {
  .tools { min-height:44px; padding-block:4px }
  .desk { display:flex; gap:10px; padding-block:7px }
  .mobile-note,#note { display:none }
  #readCaption { display:inline-flex; flex:none; padding:0; width:34px; color:var(--jade) }
  .turn { margin:0 }
  #title { font-size:16px }
  .heading { gap:8px }
  #pageNo { padding-right:8px; font-size:14px }
  #detail:not([hidden]) { padding:0 2px }
  #detail svg { display:none }
  #prev,#next { height:38px }
}
@media (max-height:560px) and (max-width:690px) {
  #detail span { display:none }
  #detail svg { display:block }
  #detail { width:36px }
  .turn { gap:3px }
  #next span { display:none }
  #next,#prev { padding-inline:8px }
  #title { font-size:15px }
}
@media (prefers-reduced-motion:no-preference) {
  button { transition:background-color .14s,color .14s }
  #plate.arrive { animation:appear .17s ease-out }
  @keyframes appear { from { opacity:.5 } }
}
@media (forced-colors:active) {
  [aria-current=page],[aria-pressed=true] { outline:2px solid Highlight; outline-offset:-3px }
}
</style>
</head>
<body>
<svg class="defs" aria-hidden="true">
  <symbol id="hall" viewBox="0 0 66 66">
    <path d="M33 2v4m-2 0h4l2 4h-8Zm-1 5Q21 17 10 16l3 4h40l3-4q-11 1-19-6m-18 10v4m28-4v4M21 22Q14 27 6 26l4 4h46l4-4q-8 1-15-4M17 30v4m32-4v4M18 33Q9 38 2 37l5 5h52l5-5q-7 1-16-4M12 42v14m42-14v14m-33-14v14m24-14v14m-16 0V45h8v11M9 56h48l3 4H6Zm-7 7h62M24 20v3m6-3v3m6-3v3m6-3v3M22 30v4m7-4v4m8-4v4m7-4v4" />
    <path d="M14 17h38M10 27h46M7 39h52M14 45h5m28 0h5" opacity=".62"/>
  </symbol>
  <symbol id="back" viewBox="0 0 24 24"><path d="M20 12H4m7-7-7 7 7 7"/></symbol>
  <symbol id="forth" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></symbol>
  <symbol id="monitor" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="13.5" rx="2"/><path d="M12 18v3m-5 0h10"/></symbol>
  <symbol id="phone" viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M10 19h4"/></symbol>
  <symbol id="upscale" viewBox="0 0 24 24"><path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/></symbol>
  <symbol id="downscale" viewBox="0 0 24 24"><path d="M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4"/></symbol>
  <symbol id="plus" viewBox="0 0 24 24"><path d="M4 12h16M12 4v16"/></symbol>
  <symbol id="minus" viewBox="0 0 24 24"><path d="M4 12h16"/></symbol>
  <symbol id="menu" viewBox="0 0 24 24"><path d="M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12"/></symbol>
  <symbol id="drop" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol>
  <symbol id="cross" viewBox="0 0 24 24"><path d="m5 5 14 14M5 19 19 5"/></symbol>
  <symbol id="question" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="M9.4 9.1a2.7 2.7 0 1 1 4.05 2.3q-1.45.8-1.45 2.1m0 3.3v.1"/></symbol>
  <symbol id="lens" viewBox="0 0 24 24"><circle cx="10.3" cy="10.3" r="6.8"/><path d="m15.2 15.2 5.7 5.7M7.5 10.3h5.6m-2.8-2.8v5.6"/></symbol>
</svg>
<div class="layout">
  <aside id="rail" aria-label="导览目录">
    <header class="brand">
      <svg aria-hidden="true"><use href="#hall"/></svg>
      <div><h1>古建修缮局</h1><p>@@TITLE@@</p></div>
      <button type="button" class="square" id="shutRail" aria-label="关闭目录"><svg aria-hidden="true"><use href="#cross"/></svg></button>
    </header>
    <nav id="list" aria-label="按章节查看"></nav>
    <div class="foot">
      [[tour]]<b>本机工作台截图</b><span>图内按钮不可操作</span>[[/tour]]
      [[review]]<b>内部留存，限本地核对</b><span>同页同尺寸的首屏截图</span>[[/review]]
    </div>
  </aside>
  <main aria-label="@@TITLE@@">
    <header class="tools">
      <button type="button" id="openRail" aria-haspopup="dialog" aria-label="打开目录"><svg aria-hidden="true"><use href="#menu"/></svg><span>目录</span></button>
      <div class="presets" role="group" aria-label="截图画幅">
        <button type="button" data-view="d"><svg aria-hidden="true"><use href="#monitor"/></svg>桌面</button>
        <button type="button" data-view="m"><svg aria-hidden="true"><use href="#phone"/></svg>手机</button>
        [[tour]]<label class="choose">
          <span id="moreLabel">更多画面</span><svg aria-hidden="true"><use href="#drop"/></svg>
          <select id="more" aria-label="选择画幅与时段"></select>
        </label>[[/tour]]
      </div>
      <span id="sizeText"></span>
      [[review]]<div class="versions" role="group" aria-label="切换整改版本">
        <button type="button" data-side="old">整改前</button>
        <button type="button" data-side="split">滑动对照</button>
        <button type="button" data-side="new">整改后</button>
      </div>[[/review]]
      <div class="zoom" role="group" aria-label="查看局部">
        <button type="button" id="less" class="square" aria-label="缩小" title="缩小（−）"><svg aria-hidden="true"><use href="#minus"/></svg></button>
        <button type="button" id="fit" aria-label="恢复全图" title="恢复全图（0）">100%</button>
        <button type="button" id="moreZoom" class="square" aria-label="放大" title="放大（+）"><svg aria-hidden="true"><use href="#plus"/></svg></button>
      </div>
      <div class="actions">
        <button type="button" id="expand" class="square" aria-label="大图模式" title="大图模式（F）" aria-pressed="false">
          <svg aria-hidden="true"><use href="#upscale"/></svg>
        </button>
        <button type="button" id="openHelp" class="square" title="操作说明（?）" aria-label="操作说明" aria-haspopup="dialog">
          <svg aria-hidden="true"><use href="#question"/></svg>
        </button>
      </div>
    </header>
    <section id="stage" tabindex="0" aria-label="截图，可点击放大或拖动查看" aria-describedby="note">
      <div id="plate">
        <img id="current" draggable="false" alt="">
        [[review]]<img id="earlier" draggable="false" alt="">[[/review]]
      </div>
      [[review]]<div id="curtain" hidden>
        <span class="oldTag">整改前</span><span class="newTag">整改后</span>
        <div class="rule" aria-hidden="true"><b>‹ ›</b></div><div class="rail-line" aria-hidden="true"></div>
        <input type="range" id="divider" aria-label="前后对照分界位置" min="0" max="100" value="50">
      </div>[[/review]]
    </section>
    <footer class="desk">
      <div class="annotation" aria-live="polite" aria-atomic="true">
        <div class="heading"><span id="pageNo"></span><h2 id="title"></h2>
          <button type="button" id="readCaption" aria-label="查看本页图注" aria-haspopup="dialog" title="查看本页图注">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 7v.2m0 4v6"/></svg>
          </button>
        </div>
        <p id="note"></p>
      </div>
      <div class="turn">
        [[tour]]<button type="button" id="detail" hidden><svg aria-hidden="true"><use href="#lens"/></svg><span></span></button>[[/tour]]
        <span class="mobile-note">[[tour]]离线截图，图内不可操作[[/tour]][[review]]内部截图对照[[/review]]</span>
        <button type="button" id="prev" aria-label="上一页" title="上一页（←）"><svg aria-hidden="true"><use href="#back"/></svg></button>
        <button type="button" id="next" title="下一页（→）"><span>下一页</span><svg aria-hidden="true"><use href="#forth"/></svg></button>
      </div>
    </footer>
  </main>
</div>
<dialog id="drawer" aria-label="导览目录"></dialog>
<dialog id="caption" class="panel" aria-labelledby="captionTitle">
  <header><h2 id="captionTitle"></h2><button type="button" class="square" aria-label="关闭图注" data-close><svg aria-hidden="true"><use href="#cross"/></svg></button></header>
  <p id="captionText"></p>
  <p class="caution">离线截图，图内按钮不可操作。</p>
</dialog>
<dialog id="help" class="panel" aria-labelledby="helpTitle">
  <header><h2 id="helpTitle">怎样看这份图册</h2><button class="square" type="button" aria-label="关闭说明" data-close><svg aria-hidden="true"><use href="#cross"/></svg></button></header>
  <p>[[tour]]这里收录本机工作台的首屏截图。切换画幅和时段，能看到同一页的不同布局。[[/tour]][[review]]每个页面提供桌面和手机两组同尺寸首屏截图。先选页面和画幅，再切换版本，或拖动分界线对照。[[/review]]图内按钮不可操作。</p>
  <p>点击图片放大，拖动查看细节。100% 表示全图适应窗口。触屏可双指缩放，全图状态下左右轻扫翻页。</p>
  <dl>
    <div><dt>翻页</dt><dd><kbd>←</kbd><kbd>→</kbd> 或 <kbd>PgUp</kbd><kbd>PgDn</kbd></dd></div>
    <div><dt>首页与末页</dt><dd><kbd>Home</kbd><kbd>End</kbd></dd></div>
    <div><dt>放大、缩小与复位</dt><dd><kbd>+</kbd><kbd>−</kbd><kbd>0</kbd></dd></div>
    <div><dt>放大后平移</dt><dd>方向键</dd></div>
    [[review]]<div><dt>切换版本与滑动对照</dt><dd><kbd>B</kbd><kbd>C</kbd></dd></div>[[/review]]
    <div><dt>大图模式与说明</dt><dd><kbd>F</kbd><kbd>?</kbd></dd></div>
    <div><dt>关闭或退出大图</dt><dd><kbd>Esc</kbd></dd></div>
  </dl>
  <p class="caution">照片只用于核对画面可见的细节。示例和教学模型不能替代现场勘察，也不能作为施工依据。</p>
</dialog>
[[tour]]<dialog id="proof" class="panel" aria-labelledby="proofTitle">
  <header><h2 id="proofTitle">把原话放回照片旁边</h2><button type="button" class="square" aria-label="关闭案例原话" data-close><svg aria-hidden="true"><use href="#cross"/></svg></button></header>
  <div class="proof-body">
    <div>
      <h3>对照两段开头</h3>
      <p>初图的灰块是测试时加上的。补图已经能看到蓝底、金框和竖排匾字，模型却仍说这里有灰色遮挡物。</p>
      <p>这组照片的拍摄年份和机位不同。核对的是同一部位能否看清，不能据此判断建筑发生了变化。</p>
      <p class="caution">这张手机截图保留了案例中已存的模型原话。图内选项不可操作。</p>
    </div>
    <img id="proofImage" width="390" height="844" alt="案例原话截图。左边初图是灰块，右边补图可见祈年殿匾额。初审和补拍后仍使用相同的灰色遮挡物描述。">
  </div>
</dialog>
<dialog id="near" class="panel" aria-labelledby="nearTitle">
  <header><h2 id="nearTitle">匾上写了哪三个字？</h2><button type="button" class="square" aria-label="关闭匾额近照" data-close><svg aria-hidden="true"><use href="#cross"/></svg></button></header>
  <div class="crop"><img id="nearImage" alt="近照中，竖匾上从上到下可辨认祈、年、殿三个字。"></div>
  <p>从上往下读，匾上写着「祈年殿」。原记录把匾字读作「新年」，复核也表示支持。两次判断一致，仍然要回到照片上逐字核对。</p>
  <p class="caution">局部取自第 02 页原图预览的桌面截图。</p>
</dialog>[[/tour]]
<noscript>请使用允许本地 JavaScript 的浏览器打开这份离线图册。</noscript>
<script id="folio" type="application/json">@@DATA@@</script>
<script>
'use strict';
const $ = id => document.getElementById(id);
const {pages, views, images} = JSON.parse($('folio').textContent);
const stage = $('stage'), plate = $('plate'), rail = $('rail'), list = $('list');
const narrow = matchMedia('(max-width:1040px),(max-height:620px)');
const number = n => String(n).padStart(2,'0');
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const compact = () => document.body.classList.contains('expanded');
let index = 0, view = innerWidth <= 600 && innerHeight > innerWidth ? 'm' : 'd';
[[tour]]if (innerWidth > 600 && innerWidth <= 1040 && innerHeight > innerWidth) view='t';[[/tour]]
let zoom = 1, dx = 0, dy = 0;
let frame = {w:1,h:1,x:0,y:0};
const chapterButtons = pages.map((p,i) => {
  if (!i || p.group !== pages[i-1].group) {
    const group = document.createElement('h3');
    group.textContent = p.group;
    list.append(group);
  }
  const button = document.createElement('button');
  const num = document.createElement('span');
  button.type = 'button';
  button.dataset.page = p.key;
  num.textContent = number(i+1);
  button.append(num,p.name);
  button.onclick = () => {
    $('drawer').close();
    turn(i);
  };
  list.append(button);
  return button;
});
function locateChapter() {
  const active = chapterButtons[index];
  if (!list.clientHeight) return;
  const item = active.getBoundingClientRect(), bounds = list.getBoundingClientRect();
  if (item.top < bounds.top || item.bottom > bounds.bottom)
    list.scrollTop += item.top - bounds.top - bounds.height*.4;
}
function arrange() {
  const [,w,h] = views[view];
  const sw = stage.clientWidth, sh = stage.clientHeight;
  const inset = compact() ? 0 : sw < 690 ? 9 : 16;
  const scale = Math.max(.01, Math.min((sw-inset*2)/w, (sh-inset*2)/h, 1))*zoom;
  const width = Math.max(1,Math.round(w*scale)), height = Math.max(1,Math.round(h*scale));
  const mx = Math.max(0,(width-sw)/2), my = Math.max(0,(height-sh)/2);
  dx = clamp(dx,-mx,mx);
  dy = clamp(dy,-my,my);
  frame = {w:width,h:height,x:Math.round((sw-width)/2+dx),y:Math.round((sh-height)/2+dy)};
  plate.style.width = width+'px';
  plate.style.height = height+'px';
  plate.style.transform = 'translate('+frame.x+'px,'+frame.y+'px)';
  stage.classList.toggle('enlarged',zoom>1);
  $('fit').textContent = Math.round(zoom*100)+'%';
  $('less').disabled = zoom<=1;
  $('moreZoom').disabled = zoom>=6;
  [[review]]paintVersion();[[/review]]
}
function magnify(level, x=0, y=0) {
  const target = clamp(level,1,6);
  dx = x - (x-dx)*target/zoom;
  dy = y - (y-dy)*target/zoom;
  zoom = target;
  arrange();
}
function fit() {
  dx=dy=0;
  zoom=1;
  arrange();
}
function expand() {
  const state = document.body.classList.toggle('expanded');
  const btn = $('expand');
  btn.setAttribute('aria-pressed',String(state));
  btn.title = state ? '退出大图（Esc）' : '大图模式（F）';
  btn.setAttribute('aria-label',state ? '退出大图模式' : '大图模式');
  btn.querySelector('use').setAttribute('href',state ? '#downscale' : '#upscale');
  fit();
  locateChapter();
}
function turn(next, targetView=view) {
  index = clamp(next,0,pages.length-1);
  view = targetView;
  const p = pages[index];
  const [mode,w,h,time] = views[view];
  const key = view+'/'+p.key;
  $('current').src = images['after/'+key];
  $('current').alt = p.name+'，'+mode+'界面截图，'+w+' × '+h;
  $('pageNo').textContent = number(index+1)+' / '+pages.length;
  $('sizeText').textContent = w+' × '+h+'　'+time+'离线截图';
  $('prev').disabled = index === 0;
  const last = index === pages.length-1;
  $('next').querySelector('span').textContent = last ? '回首页' : '下一页';
  $('next').title = last ? '回首页' : '下一页（→）';
  $('next').setAttribute('aria-label',last ? '回首页' : '下一页');
  for (const btn of document.querySelectorAll('[data-view]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.view===view));
  chapterButtons.forEach((btn,i)=>{
    if (i===index) btn.setAttribute('aria-current','page');
    else btn.removeAttribute('aria-current');
  });
  locateChapter();
  [[tour]]
  $('title').textContent=p.title;
  $('note').textContent=p.note;
  $('more').value=view;
  const secondary = view!=='d' && view!=='m';
  $('moreLabel').textContent = secondary ? mode : '更多画面';
  $('more').parentNode.classList.toggle('active',secondary);
  const link = {
    home:['看祈年殿案例','story'],
    story:['看清晰补图','retake'],
    replay:['看匾额近照','near'],
    retake:['核对模型原话','proof'],
  }[p.key];
  $('detail').hidden = !link;
  if (link) {
    $('detail').querySelector('span').textContent = link[0];
    $('detail').setAttribute('aria-label',link[0]);
    $('detail').onclick = () => {
      if (link[1]==='proof' || link[1]==='near') {
        if (link[1]==='proof') $('proofImage').src = images['after/m/question'];
        else $('nearImage').src=images['after/d/desk'];
        const dialog=$(link[1]);
        dialog.showModal();
        dialog.scrollTop=0;
      } else {
        const target = pages.findIndex(q=>q.key===link[1]);
        turn(target);
        stage.focus({preventScroll:true});
      }
    };
  }
  [[/tour]]
  [[review]]
  $('title').textContent=p.name+'的变化';
  $('note').textContent=p[view];
  $('current').alt='整改后，'+$('current').alt;
  $('earlier').src=images['before/'+key];
  $('earlier').alt='整改前，'+p.name+'，'+mode+'界面截图，'+w+' × '+h;
  [[/review]]
  document.title = p.name+' · 古建修缮局 · @@TITLE@@';
  fit();
  plate.classList.remove('arrive');
  requestAnimationFrame(()=>plate.classList.add('arrive'));
}
[[tour]]
for (const [k,[name,w,h,time]] of Object.entries(views))
  $('more').add(new Option(name+'　'+w+' × '+h+'　'+time,k));
$('more').onchange = event => turn(index,event.target.value);
[[/tour]]
[[review]]
let side = 'new';
function paintVersion() {
  const split = side==='split';
  $('curtain').hidden=!split;
  $('earlier').hidden = side==='new';
  $('current').hidden = side==='old';
  const ratio = Number($('divider').value);
  const left = Math.max(0,frame.x), right = Math.min(stage.clientWidth,frame.x+frame.w);
  const splitPoint = left + (right-left)*ratio/100;
  const cut = clamp(splitPoint-frame.x,0,frame.w);
  $('earlier').style.clipPath=split ? 'inset(0 '+(frame.w-cut)+'px 0 0)' : 'none';
  $('curtain').style.setProperty('--handle',splitPoint+'px');
  $('divider').style.left=(left-22)+'px';
  $('divider').style.width=(right-left+44)+'px';
  $('divider').setAttribute('aria-valuetext','从左起 '+ratio+'%');
  for (const btn of document.querySelectorAll('[data-side]'))
    btn.setAttribute('aria-pressed',String(side===btn.dataset.side));
}
function showSide(name) {
  side = name;
  if (side==='split') $('divider').value='50';
  paintVersion();
}
for (const btn of document.querySelectorAll('[data-side]')) btn.onclick=()=>showSide(btn.dataset.side);
$('divider').oninput=paintVersion;
const railLine = document.querySelector('.rail-line');
railLine.onpointerdown=e=>{
  e.stopPropagation();
  railLine.setPointerCapture(e.pointerId);
  $('divider').focus({preventScroll:true});
};
railLine.onpointermove=e=>{
  if (!railLine.hasPointerCapture(e.pointerId)) return;
  e.stopPropagation();
  const bounds=$('divider').getBoundingClientRect();
  $('divider').value=String(100*(e.clientX-bounds.left-22)/(bounds.width-44));
  paintVersion();
};
[[/review]]
for (const btn of document.querySelectorAll('[data-view]')) btn.onclick=()=>turn(index,btn.dataset.view);
$('prev').onclick=()=>turn(index-1);
$('next').onclick=()=>turn((index+1)%pages.length);
$('fit').onclick=fit;
$('less').onclick=()=>magnify(zoom/1.5);
$('moreZoom').onclick=()=>magnify(zoom*1.5);
$('expand').onclick=expand;
$('openRail').onclick=()=>{
  $('drawer').append(rail);
  $('drawer').showModal();
  locateChapter();
  chapterButtons[index].focus({preventScroll:true});
};
$('drawer').onclose=()=>document.querySelector('.layout').prepend(rail);
$('openHelp').onclick=()=>$('help').showModal();
$('readCaption').onclick=()=>{
  $('captionTitle').textContent=$('title').textContent;
  $('captionText').textContent=$('note').textContent;
  $('caption').showModal();
};
for (const btn of document.querySelectorAll('[data-close]'))
  btn.onclick=()=>btn.closest('dialog').close();
for (const dialog of document.querySelectorAll('dialog'))
  dialog.addEventListener('click',e=>{
    if (e.target!==dialog) return;
    const r=dialog.getBoundingClientRect();
    if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close();
  });
function step(delta) {
  if (index+delta>=0 && index+delta<pages.length) turn(index+delta);
}
document.addEventListener('keydown',e=>{
  if (document.querySelector('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
  const key=e.key.toLowerCase();
  if (e.target.matches('select,input') && !['escape','f','b','c','?','？'].includes(key)) return;
  if (key==='escape') {
    if (compact()) expand(); else fit();
  } else if (key==='pageup') step(-1);
  else if (key==='pagedown') step(1);
  else if (key==='home') turn(0);
  else if (key==='end') turn(pages.length-1);
  else if (key==='+' || key==='=') magnify(zoom*1.5);
  else if (key==='-' || key==='_') magnify(zoom/1.5);
  else if (key==='0') fit();
  else if (key==='f') expand();
  else if (key==='?' || key==='？') $('openHelp').click();
  [[review]]
  else if (key==='b') showSide(side==='old' ? 'new' : 'old');
  else if (key==='c') showSide(side==='split' ? 'new' : 'split');
  [[/review]]
  else if (key.startsWith('arrow')) {
    if (zoom>1) {
      dx+=key==='arrowright' ? -80 : key==='arrowleft' ? 80 : 0;
      dy+=key==='arrowdown' ? -80 : key==='arrowup' ? 80 : 0;
      arrange();
    } else step(key==='arrowright'||key==='arrowdown' ? 1 : -1);
  } else return;
  e.preventDefault();
});

// 指针坐标以舞台中心为原点。缩放时尽量保留手指或鼠标下的同一处像素。
const points=new Map();
let gesture=null;
function pointer(e) {
  const r=stage.getBoundingClientRect();
  return {x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2};
}
function pair() {
  const [a,b]=points.values();
  return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
}
stage.addEventListener('pointerdown',e=>{
  if (e.button!==0 || e.target.matches('input') || points.size>=2) return;
  const pt=pointer(e);
  points.set(e.pointerId,pt);
  stage.setPointerCapture(e.pointerId);
  if (points.size===2) gesture={...pair(),pinch:true};
  else gesture={...pt,dx,dy,zoom,hit:e.target===plate,moved:false};
});
stage.addEventListener('pointermove',e=>{
  if (!points.has(e.pointerId) || !gesture) return;
  const pt=pointer(e);
  points.set(e.pointerId,pt);
  if (points.size===2) {
    const center=pair();
    dx+=center.x-gesture.x;
    dy+=center.y-gesture.y;
    magnify(zoom*center.distance/gesture.distance,center.x,center.y);
    gesture={...center,pinch:true};
  } else if (!gesture.pinch) {
    const mx=pt.x-gesture.x, my=pt.y-gesture.y;
    if (Math.hypot(mx,my)>6) gesture.moved=true;
    if (gesture.moved && zoom>1) {
      stage.classList.add('dragging');
      dx=gesture.dx+mx; dy=gesture.dy+my;
      arrange();
    }
  }
});
function finish(e) {
  if (!points.delete(e.pointerId) || points.size || !gesture) return;
  stage.classList.remove('dragging');
  const start=gesture;
  gesture=null;
  if (start.pinch || e.type!=='pointerup') return;
  const pt=pointer(e);
  const mx=pt.x-start.x, my=pt.y-start.y;
  if (start.zoom===1 && Math.abs(mx)>54 && Math.abs(mx)>Math.abs(my)*1.6)
    step(mx<0 ? 1 : -1);
  else if (!start.moved && start.hit && Math.hypot(mx,my)<7) {
    if (zoom===1) magnify(2,pt.x,pt.y);
    else fit();
  }
}
for (const name of ['pointerup','pointercancel','lostpointercapture']) stage.addEventListener(name,finish);
stage.addEventListener('wheel',e=>{
  if (e.ctrlKey || e.metaKey || !e.deltaY || e.target.matches('input')) return;
  e.preventDefault();
  const pt=pointer(e);
  magnify(zoom*(e.deltaY<0 ? 1.18 : 1/1.18),pt.x,pt.y);
},{passive:false});
new ResizeObserver(()=>{arrange();locateChapter()}).observe(stage);
narrow.addEventListener('change',()=>{if (!narrow.matches) $('drawer').close()});
turn(0);
</script>
</body>
</html>
"""


if __name__ == "__main__":
    main()
