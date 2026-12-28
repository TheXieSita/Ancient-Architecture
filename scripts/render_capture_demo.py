"""Render an offline scorer from verified public inputs and the frozen local model."""
import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import capture_quality as qc
from scripts import train_capture_quality as training

NAMES = {
    "near": "匾额近景", "near-blur": "同处模糊", "wide-mask": "灰块遮挡", "qinian-finial": "远景顶部",
    "jintang": "老屋立面", "jintang-eave": "斜视檐口", "jintang-door": "暗部门板", "flat": "纯灰对照",
}


def plates():
    public = ROOT / "frontend/public/examples"
    manifest = json.loads(Path(__file__).with_name("vision_samples.json").read_text("utf-8"))
    sources = {s["id"]: s for s in manifest["samples"]}
    for key, name in NAMES.items():
        s = sources[key]
        if s["source"] == "synthetic:gray":
            data = BytesIO()
            Image.new("RGB", (96, 64), (128, 128, 128)).save(data, "PNG")
            raw, attribution = data.getvalue(), "程序合成 · 无建筑内容"
        else:
            path = (public / s["source"]).resolve()
            if not path.is_relative_to(public.resolve()):
                raise ValueError("只允许内置样例")
            raw = path.read_bytes()
            if key.startswith("jintang"):
                attribution = "金塘岛老屋 · 留出原片裁剪 · Sixian Yu · CC BY-SA 4.0"
            elif key in ("near", "near-blur"):
                attribution = "祈年殿 · 训练同源 · Gary Todd · CC0" + (" · 模糊加工" if key == "near-blur" else "")
            else:
                attribution = "祈年殿 · 训练同源 · Fong Chen · 公有领域" + (" · 人工遮挡" if key == "wide-mask" else "")
        if sha256(raw).hexdigest() != s["sha256"]:
            raise ValueError(f"公开案例已改变 {name}")
        with Image.open(BytesIO(raw)) as source:
            crop = source.crop(s["pixels"])
        result = qc.assess_capture(crop)
        out = BytesIO()
        crop.save(out, "PNG")
        yield dict(key=key, name=name, source=attribution, box=s["pixels"], expected=result["label"],
                   score=result["confidence"], metrics=result["metrics"],
                   src="data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii"))


def proof_tiles(report):
    """Bind every compressed display preview to metrics computed on the original processing path."""
    images, seen, levels = [], {}, []

    def thumbnail(source, size=(308, 224)):
        thumb = source.convert("RGB")
        thumb.thumbnail(size, Image.Resampling.LANCZOS)
        out = BytesIO()
        thumb.save(out, "JPEG", quality=82)
        key = sha256(out.getvalue()).hexdigest()
        if key not in seen:
            seen[key] = len(images)
            images.append(base64.b64encode(out.getvalue()).decode("ascii"))
        return seen[key]

    name = report["holdout_source"]
    for key in ("holdout", "mild_stress"):
        trial = report[key]
        rows = []
        for entry, (_, tile, code, factor, im) in zip(
                trial["rows"], training.examples([name], trial["ranges"], trial["seed"]), strict=True):
            if (tile, qc.LABELS[code], factor) != (entry["tile"], entry["target"], entry["factor"]):
                raise ValueError("留出测试图片与指标没有对齐")
            rows.append(dict(**entry, metrics=qc.measure(im), image=thumbnail(im)))
        levels.append(rows)
    with Image.open(training.EXAMPLES / name) as picture:
        index = thumbnail(picture, (940, 740))
        aspect = f"{picture.width} / {picture.height}"
    return dict(images=images, levels=levels, index=index, aspect=aspect)


HTML = r"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>补拍自检 · 古建修缮局</title>
<style>
@@PAGE_STYLE@@
.grid{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:22px 30px;align-items:start}
.grid>*{min-width:0}
.photo{aspect-ratio:1.83;background:#1c292d;overflow:hidden;border-radius:16px}
canvas{display:block;width:100%;height:100%;object-fit:contain}
canvas.drawing{touch-action:none;cursor:crosshair}
#guide,#error:not(:empty){margin:0 0 10px;padding:9px 12px;border-radius:10px;font-size:.875rem}
#guide{background:var(--pale);color:var(--pine)}
#error:not(:empty){margin-top:8px;color:var(--seal);background:#fbefe7}
figcaption{margin-top:7px}
#attribution{display:block;color:var(--ink);font-weight:600}
.controls{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 8px}
.rules{display:block;max-width:48em}
#coordinates{margin-top:10px;color:var(--muted);font-size:.875rem}
#coordinates summary{font-size:.875rem}
#coordinates>div{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0 0 10px}
#coordinates input{display:block;width:100%;padding:7px 8px;margin-top:3px;font-size:1rem;color:var(--ink);min-height:44px;border:1px solid #ccd6d8;background:var(--paper);border-radius:10px}
#coordinates p{display:flex;align-items:center;gap:10px}
#apply{flex-shrink:0}
.advice{padding:6px 0 16px;border-bottom:1px solid var(--line)}
#case{font-weight:500}
#title{color:var(--pine);margin:6px 0}
[data-label=uncertain] #title{color:var(--seal)}
#advice{font-size:.96875rem}
#bars:not(:empty){display:grid;gap:10px;padding:17px 0 10px}
.score{display:grid;grid-template-columns:4.5em 1fr 3.3em;gap:10px;align-items:center;font-size:.875rem;font-variant-numeric:tabular-nums}
.score strong{text-align:right}
.track{background:var(--wash);height:9px;border-radius:3px}
.track i{display:block;background:#82a9a3;height:100%;border-radius:inherit}
.best i{background:var(--pine)}
.best{color:var(--pine);font-weight:700}
#bars:empty+#legend{margin-top:12px}
.measure{margin-top:14px;display:grid;grid-template-columns:1.28fr 1fr 1fr;gap:6px;border-block:1px solid var(--line);padding:12px 0}
.measure b{display:block;font-size:clamp(1rem,1.7vw,1.25rem);font-variant-numeric:tabular-nums}
#explain,#note{margin-top:10px;font-size:.90625rem}
#note{color:var(--muted);font-size:.84375rem}
#compare{grid-column:1/-1;border-top:1px solid var(--line);padding:14px 0 0;break-inside:avoid}
.compare-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:.9375rem}
#clear{flex-shrink:0}
#prior-stat{font-variant-numeric:tabular-nums}
#pair-wait{margin-top:8px;color:var(--pine)}
#pair-result{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:20px 30px;align-items:start;margin-top:12px}
.compare-pictures,.proof-views{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.compare-pictures img{display:block;width:100%;height:clamp(130px,15vw,215px);border-radius:12px;object-fit:contain;background:var(--ink)}
.compare-pictures figcaption{margin:0 0 5px;color:var(--ink);font-weight:600}
#pair-title{color:var(--pine);margin:0 0 5px}
#pair-result[data-prediction=uncertain] h3{color:var(--seal)}
#pair-note{font-size:.90625rem;margin-top:5px}
#pair-result fieldset{min-width:0;display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0 8px;padding:0;border:0;font-size:.90625rem}
#pair-result legend{font-weight:600;padding:0 0 7px}
#pair-result label{display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;padding:6px 12px;background:var(--wash);border-radius:10px}
#pair-result label:has(:checked){color:var(--pine);background:var(--pale);box-shadow:inset 0 0 0 1px var(--pine)}
#pair-result input{margin:0;width:17px;height:17px;accent-color:var(--pine)}
.audit{margin:18px 0 4px;color:var(--muted);font-size:.90625rem}
.audit p{max-width:76ch}
.audit h3{margin:20px 0 6px;color:var(--ink)}
.audit table{max-width:760px;color:var(--ink);margin-block:14px}
.proof{margin:24px 0;border-block:1px solid var(--line);padding:20px 0}
.proof h3{font:700 1.375rem/1.4 var(--display);margin:0;text-wrap:balance}
.proof-controls{display:flex;gap:8px 16px;flex-wrap:wrap;align-items:center;margin:15px 0}
.proof-controls select{font-size:1rem}
.proof-layout{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:24px;align-items:start}
#proof-board{display:grid;width:100%;grid-template-columns:repeat(6,minmax(0,1fr));grid-template-rows:repeat(4,minmax(0,1fr));background-size:100% 100%}
#proof-board button{
  border:1px solid #fff9;background:transparent;min-width:0;min-height:0;padding:0;
  align-items:end;justify-content:start;border-radius:0;font-size:.75rem;font-weight:500;box-shadow:none;
}
#proof-board button:is([aria-pressed=true],:focus-visible){box-shadow:inset 0 0 0 3px #ffcf50;z-index:1}
#proof-board button:focus-visible{outline:2px solid #fff;outline-offset:-5px}
@media(hover:hover) and (pointer:fine){#proof-board button:hover{border-color:white}}
#proof-board span{color:white;background:#084c42ed;padding:1px 5px}
#proof-board [data-state="误"] span{background:#a03814}
#proof-board [data-state="待"] span{background:#534933}
.proof-views img{width:100%;display:block;margin-top:6px;border-radius:10px}
#proof-why[data-good=false]{color:var(--seal)}
.proof-result p{margin-top:6px}
.proof-result b{color:var(--ink)}
.proof-result dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:12px 0;border-bottom:1px solid var(--line);padding-bottom:10px}
.proof-result dd{margin:0;color:var(--ink);font-size:.875rem;font-weight:700}
@media(max-width:1000px){
  .grid,#pair-result{gap:18px;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}
  .controls button{padding-inline:10px}
}
@media(max-width:850px){
  .grid,#pair-result,.proof-layout{grid-template-columns:1fr;gap:14px}
  #compare{grid-row:2}
  .advice{border-top:1px solid var(--line);padding:13px 0}
  .compare-pictures img{height:clamp(120px,26vw,210px)}
  #proof-board span{padding:1px 3px}
}
@media(max-width:560px){
  .photo{border-radius:12px}
  .controls button{flex:1 1 auto;padding:8px 6px;font-size:.875rem}
  .controls button svg{display:none}
  #coordinates input{padding-inline:5px}
  .rules{font-size:.8125rem}
  .compare-heading{font-size:.875rem}
  #clear{padding-inline:10px;font-size:.84375rem}
  .compare-pictures{grid-template-columns:1fr}
  .compare-pictures img{height:auto;aspect-ratio:1.83}
  #pair-result label{font-size:.875rem}
  .proof-controls{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .proof-controls label{display:grid;gap:5px}
  .proof-controls button{grid-column:1/-1}
  .audit{font-size:.875rem}
  .audit summary{font-size:.90625rem}
}
@media(max-width:342px){
  /* A full 16:9 image keeps all four rows at least 44px tall at 320px. */
  .proof{margin-inline:-11px;padding-inline:11px}
  #proof-board{width:calc(100% + 22px);margin-inline:-11px}
}
@media(max-width:370px){
  .controls:has(#restore:not([hidden])){display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media print{
  :root{font-size:14px}
  header{padding:5px 0}
  .intro{padding:6px 0}
  .grid,#pair-result{display:block}
  .grid:has(#compare:not([hidden])){display:grid;grid-template-columns:1fr 1fr;gap:8px 20px}
  .controls,.rules,#guide,#compare button,details,.intro p,#error{display:none}
  .photo{height:60mm;aspect-ratio:auto}
  .advice{padding:4px 0;border-top:0}
  #explain,#note{margin-top:4px}
  #compare,#result{break-inside:avoid}
  #compare{grid-row:auto;margin-top:8px;padding-top:6px}
  .track,.track i,#pair-result input{print-color-adjust:exact}
  #bars:not(:empty){padding:6px 0;gap:3px}
  .measure{padding:6px 0;margin-top:6px}
  .compare-pictures{grid-template-columns:1fr 1fr}
  .compare-pictures img{height:39mm}
  #pair-result{margin-top:4px}
  #pair-title{margin:7px 0 0}
  #pair-result fieldset{grid-template-columns:repeat(4,1fr);margin:6px 0 4px}
  #pair-result label{min-height:0;padding:2px 5px}
  footer{margin-top:10px}
}
</style></head>
<body><main>
<header>
  <b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M5 13l7-5 7 5M8 13v3h8v-3"/></svg>古建修缮局<span>补拍自检</span></b>
  <button id="print" class="raised" aria-label="打印本次记录"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6m-12 8H3V9h18v8h-3M6 14h12v7H6zM17 11.5h1"/></svg>打印记录</button>
</header>
<div class="intro"><div>
  <h1>这张照片，需要重拍吗？</h1>
  <p>把「同处模糊」留作对照，再选「匾额近景」。也可用两张本机照片框选同一部位。</p>
</div></div>
<nav aria-label="离线裁剪对照"></nav>
<div class="grid">
  <div>
    <p id="guide" role="status" hidden>在底图上拖出矩形，松开后检查选区。也可以输入坐标。框选时保留上一次结果。</p>
    <figure>
      <div class="photo"><canvas id="preview" aria-label="选中照片"></canvas></div>
      <figcaption><span id="attribution"></span><span id="dims"></span></figcaption>
    </figure>
    <div class="controls">
      <button id="choose" class="primary" aria-describedby="rules"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8M16 5h6m-3-3v6M3 18l5-5 3 3 4-5 6 6"/><circle cx="8" cy="9" r="1"/></svg>选本机照片</button>
      <button id="draw" aria-pressed="false" aria-controls="preview">框选局部</button>
      <button id="hold" aria-controls="compare">留作对照</button>
      <button id="restore" hidden>回到底图</button>
    </div>
    <input id="file" type="file" accept="image/jpeg,image/png,image/webp" hidden>
    <small id="rules" class="rules">照片不会上传，关闭页面即清除对照图。<br>JPG/PNG/WebP，限 10 MiB、2400 万像素。</small>
    <details id="coordinates">
      <summary>按底图像素框选</summary>
      <div><label>左<input type="number" min="0"></label><label>上<input type="number" min="0"></label><label>右<input type="number" min="0"></label><label>下<input type="number" min="0"></label></div>
      <p><button id="apply" class="primary">应用选区</button>以左上角为原点，右、下边界不计入选区。</p>
    </details>
    <div role="alert" id="error"></div>
  </div>
  <section id="result" aria-live="polite">
    <div class="advice"><strong class="meta" id="case"></strong><h2 id="title"></h2><p id="advice"></p></div>
    <div id="bars"></div>
    <div class="meta" id="legend"></div>
    <div class="measure"><div><small>平均亮度</small><b id="brightness"></b></div><div><small>明暗起伏</small><b id="contrast"></b></div><div><small>细节保留比</small><b id="detail"></b></div></div>
    <p id="explain"></p><p id="note"></p>
  </section>
  <section id="compare" hidden aria-label="同一部位对照">
    <div class="compare-heading"><div><b id="prior-info"></b><br><small id="prior-stat"></small></div><button id="clear">清除对照</button></div>
    <p id="pair-wait" role="status">已留作对照。请选择另一张照片或重画选区。</p>
    <div id="pair-result" hidden>
      <div class="compare-pictures">
        <figure><figcaption>对照图</figcaption><img id="prior" alt="对照参考"></figure>
        <figure><figcaption>当前图</figcaption><img id="recent" alt="当前选区"></figure>
      </div>
      <div>
        <h3 id="pair-title" role="status"></h3><small id="pair-deltas"></small>
        <p id="pair-note"></p>
        <fieldset><legend>我核对原片后认为</legend>
          <label><input name="check-pair" type="radio">更清楚</label><label><input name="check-pair" type="radio">没有改善</label>
          <label><input name="check-pair" type="radio">需要重框</label><label><input name="check-pair" type="radio">说不准</label>
        </fieldset>
        <small>差值按单图读数计算。两图模型在本机独立采样，不自动对齐。勾选仅随打印保留，换图清空。</small>
      </div>
    </div>
  </section>
</div>
<details class="audit"><summary>核对训练来源、留出测试和失败案例</summary>
<p>多项逻辑回归将六个特征组合为四类分值。训练只用两张祈年殿照片，按 6 × 4 网格切出 48 个互不重叠的区域，各取原样及模糊、偏暗、偏亮三种加工，共 192 项。金塘岛老屋整张留出，训练和标准化都没有使用它。</p>
<table><thead><tr><th>留出场景</th><th>固定阈值</th><th>学习模型</th><th>模型拒判</th></tr></thead><tbody id="summary"></tbody></table>
<p id="limits"></p>
<p id="by-class"></p>
<h3>两张照片的变化方向</h3>
<p>单张模型和对照模型分别训练。两图对照先检查取景、明暗轮廓、纹理和噪声。满足条件后，比较同一采样尺度下的亮度和边缘，从变化不明显、边缘细节增多或减少、变亮或变暗中选择。分值低于 0.63 或领先不足 0.25 时不作判断。上方差值由两张单图显示的亮度和细节保留比直接相减。两图模型另取 96 × 96 的灰度样本，比较相邻与跨三个采样点的灰度差等特征。数值变化不能证明构件发生变化。</p>
<table><thead><tr><th>留出建筑与加工</th><th>两图规则</th><th>两图模型</th><th>模型拒判</th></tr></thead><tbody>@@pair_audit@@</tbody></table>
<p>公开原片共三张。每组每格有 7 对，含一次变化不明显的对照，加上模糊、变暗、变亮各交换一次顺序。压力组增加轻微平移与 JPEG 压缩。规则与模型共用同一画面检查，拒判也计入总数。正向用祈年殿训练，反向重新拟合后在两张祈年殿原片上核查。反向的轻度和压力组规则命中更多。切格与倒序不能当成独立现场采样。</p>
<div class="proof">
<h3>把 96 项成绩拆回一张老屋照片</h3>
<p>先看左上角的 00 号格。它没有经过亮度加工，为什么模型仍给出了很高的偏亮分？切换加工强度，在同一格比较两种判断。</p>
<div class="proof-controls">
<label>测试组 <select id="proof-level"><option value="0">标准加工</option><option value="1">轻度加工</option></select></label>
<label>输入状态 <select id="proof-target"><option value="reference">原样</option><option value="blur">模糊</option><option value="dark">偏暗</option><option value="bright">偏亮</option></select></label>
<button type="button" id="proof-next">下一处未命中</button>
</div>
<div class="proof-layout">
<div><div role="group" aria-label="金塘岛老屋的 24 个留出区域" id="proof-board"></div>
<p id="proof-total"></p><p>格子标记为学习模型的结果。中为命中，误为误判，待为拒判。黄框表示当前区域。</p></div>
<div class="proof-result" aria-live="polite"><b id="proof-id"></b>
<div class="proof-views"><figure><img id="proof-ref" alt="未经二次加工的原图区域"><figcaption>原样</figcaption></figure><figure><img id="proof-input" alt="本次送入模型的样本缩略图"><figcaption>所测输入</figcaption></figure></div>
<dl><div><dt>加工标签</dt><dd id="proof-trial"></dd></div><div><dt>学习模型</dt><dd id="proof-calc"></dd></div><div><dt>固定阈值</dt><dd id="proof-rule"></dd></div></dl>
<p id="proof-facts"></p><p id="proof-why"></p>
</div></div><p>小图为压缩预览。两种方法均用原始处理流程提取的特征在本页逐格复算。原样代表未经本实验加工，不代表曝光一定合适。</p>
</div>
<p>两组复用同一张老屋照片及 24 个区域，不能累加为独立照片数。样本标签由加工方式给出。原样图也可能过暗或失焦。上面八组仅用于回放与对照，包含一张合成纯灰图，不另计分。</p>
<p>网页用模型原始权重实时计算。内置样例使用程序提取的亮度、明暗起伏、深暗及高亮像素占比、细节强度、细节保留比。自选照片和重新框选的局部使用浏览器近似采样，色彩、缩放和模糊算法的差异可能改变类别。请在工作台选择相同区域复核。</p>
<p>执行 <code>python scripts/train_capture_quality.py</code> 可离线复算，逐项记录在 <code>docs/capture-quality.json</code>。模型文件摘要 <code id="hash"></code>。</p>
<p>祈年殿由 Fong Chen（2010，公有领域）、Gary Todd（2008，CC0）拍摄。金塘岛老屋由 Sixian Yu（2015，CC BY-SA 4.0，https://creativecommons.org/licenses/by-sa/4.0/）拍摄。老屋局部图经裁剪，以相同许可分享。原图和出处见源码 frontend/public/examples 下的 retake 与 jintang 说明。</p>
</details>
<footer>拍摄质量无法证明构件是否存在病害、损坏成因或结构安全。打印前请确认有权分享所选照片。</footer>
</main>
<script>
const data=@@payload@@;
@@script@@
</script></body></html>"""

SCRIPT = r"""
const $=id=>document.getElementById(id), model=data.model, names=['原样参考','模糊','偏暗','偏亮'];
const canvas=$('preview'), nav=document.querySelector('nav');
let request=0;
const infer = metrics => captureInference(metrics,data);
function show(img,plate,m){
  const result=infer(m);
  if(plate&&(result.label!==plate.expected||Math.abs(result.score-plate.score)>.000001)){
    throw new Error('内置样例与程序结果不同，请使用工作台复核。');
  }
  const scale=Math.min(1,1360/Math.max(m.width,m.height));
  canvas.width=Math.max(1,Math.round(m.width*scale));canvas.height=Math.max(1,Math.round(m.height*scale));
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
  const name=plate?plate.name:'本机自选照片';
  current={name,m,title:result.title,readings:displayedReadings(m)};
  compareSelection();
  canvas.setAttribute('aria-label',name);
  for(const btn of nav.children)btn.setAttribute('aria-pressed',String(plate?.key===btn.dataset.key));
  $('attribution').textContent=plate?plate.source:'本机照片 · 浏览器整图自检';
  $('dims').textContent=m.width+' × '+m.height+' 像素'+(plate?'　选区 ['+plate.box.join(', ')+']':'');
  $('case').textContent=name+'　 /　 '+model.version;
  $('title').textContent=result.title;$('advice').textContent=result.advice;
  $('result').dataset.label=result.label;
  $('result').dataset.score=String(result.score);
  $('bars').replaceChildren();
  if(result.values)result.values.forEach((v,i)=>{
    const row=document.createElement('div'),track=document.createElement('div');
    const title=document.createElement('span'),bar=document.createElement('i'),value=document.createElement('strong');
    row.className='score'+(result.label===model.labels[i]?' best':'');
    title.textContent=names[i];track.className='track';bar.style.width=100*v+'%';value.textContent=v.toFixed(3);
    track.append(bar);row.append(title,track,value);$('bars').append(row);
  });
  $('legend').textContent=result.values?'模型分值仅用于排序，不能视为拍摄成功率。首位低于 0.60 或领先不足 0.20 时交给人核查。':'样本不满足判读条件，已跳过评分。';
  $('brightness').textContent=current.readings.light+' / 255';
  $('contrast').textContent=m.contrast.toFixed(1);
  $('detail').textContent=current.readings.detail;
  $('explain').textContent=result.explain||'请结合目标边缘和现场光照核实。';
  $('note').textContent=plate?'内置特征由工作台提取，网页实时算分。':'浏览器近似采样，分值可能与工作台不同。请回到工作台核对原图选区。';
  $('error').textContent='';
}
const features = image => captureFeatures(image,data.side);
async function select(plate){
  const token=++request;
  try{
    const img=new Image();img.src=plate.src;await img.decode();
    if(token===request)activate(img,plate);
  }catch(e){if(token===request)$('error').textContent='内置样例校验失败，请检查文件是否完整。'}
}
for(const p of data.plates){
  const btn=document.createElement('button');
  btn.textContent=p.name;btn.dataset.key=p.key;
  btn.onclick=()=>select(p);nav.append(btn);
}
$('file').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  const token=++request;
  let image;
  try{
    if(file.size>10*1024*1024 || !['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error();
    const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
    const sig=String.fromCharCode(...bytes);
    if(!(sig.startsWith('\xff\xd8\xff')||sig.startsWith('\x89PNG\r\n\x1a\n')||
        sig.startsWith('RIFF')&&sig.slice(8)==='WEBP'))throw new Error();
    image=await createImageBitmap(file,{imageOrientation:'from-image'});
    if(image.width*image.height>24000000)throw new Error();
    if(token===request){activate(image,null);image=null;}
  }catch(e){if(token===request)$('error').textContent='未切换照片，请检查格式、大小和像素数。仍显示上一张的结果。'}
  finally{image?.close()}
};
$('choose').onclick=()=>$('file').click();
$('print').onclick=()=>window.print();
for(const group of data.groups){
  const row=document.createElement('tr');
  for(const value of [group.name,group.base.correct+' / '+group.base.total,group.fit.correct+' / '+group.fit.total,group.fit.uncertain]){
    const td=document.createElement('td');td.textContent=value;row.append(td);
  }
  $('summary').append(row);
}
const first=data.groups[0];
$('limits').textContent='拒判也计入总数，按未命中统计。标准组 72 张加工图中，固定阈值把 '+first.base.changed_as_reference+' 张判为原样，模型把 '+first.fit.changed_as_reference+' 张判为原样。24 张原样图中，模型将 '+first.fit.reference_as_changed+' 张误分到退化类别。轻度加工下模型的命中数低于固定阈值。';
const diagonal=(group,k,i)=>group[k].confusion[i][i];
const breakdown=(i)=>diagonal(first,'fit',i)+' 对 '+diagonal(first,'base',i);
const rest=k=>first[k].correct-diagonal(first,k,2);
$('by-class').textContent='分开看每类 24 张，学习模型与固定阈值命中数依次为原样 '+breakdown(0)+'、模糊 '+breakdown(1)+'、偏暗 '+breakdown(2)+'、偏亮 '+breakdown(3)+'。扣除偏暗类，另外三类合计 '+rest('fit')+'/72 对 '+rest('base')+'/72。轻度偏暗只有 '+diagonal(data.groups[1],'fit',2)+'/24 命中。';
$('hash').textContent=data.hash;
select(data.plates[0]);
"""


def generate():
    model, report = training.build()
    for path, content in ((qc.MODEL_PATH, model), (training.REPORT, report)):
        if path.read_text("utf-8") != training.serialize(content):
            raise ValueError(f"请核对训练输出 {path.name}")
    groups = [dict(name=name, base=report[key]["baseline"], fit=report[key]["model"])
              for name, key in (("标准加工", "holdout"), ("轻度加工", "mild_stress"))]
    pair_path = ROOT / "frontend/src/features/desk/offline/pairModel.json"
    pair_report = json.loads((ROOT / "docs/capture-pairs.json").read_text("utf8"))
    if sha256(pair_path.read_text("utf8").encode()).hexdigest() != pair_report["model_sha256"]:
        raise ValueError("对照参数与记录不一致，请复算 scripts/train_capture_pair.py")
    pair = json.loads(pair_path.read_text("utf8"))
    rows = []
    for direction, label in (("forward", "老屋"), ("reverse", "祈年殿")):
        for key, group in (("standard", "标准"), ("mild", "轻度"), ("stress", "压力")):
            r = pair_report[direction][key]
            b, m = r["baseline"], r["model"]
            rows.append(f'<tr><td>{label} · {group}</td><td>{b["correct"]}/{b["total"]}</td>'
                        f'<td>{m["correct"]}/{m["total"]}</td><td>{m["deferred"]}</td></tr>')
    data = dict(model=model, pair=pair, hints=qc.HINTS, fields=qc.DISPLAY, minScore=qc.MIN_SCORE, minMargin=qc.MIN_MARGIN,
                side=qc.SIDE, plates=list(plates()), groups=groups, hash=report["model_sha256"], review=proof_tiles(report))
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    engine = (ROOT / "frontend/src/features/desk/offline/captureEngine.js").read_text("utf8")
    engine += "\n" + (ROOT / "frontend/src/features/desk/offline/pairQuality.js").read_text("utf8")
    script = engine.replace("export function ", "function ") + "\n" + SCRIPT
    tools = Path(__file__).with_name("capture_pair.js").read_text("utf8")
    tools += "\n" + Path(__file__).with_name("capture_region.js").read_text("utf8")
    tools += "\n" + Path(__file__).with_name("capture_proof.js").read_text("utf8")
    style = Path(__file__).with_name("quality-page.css").read_text("utf8")
    html = HTML.replace("@@PAGE_STYLE@@", style).replace("@@pair_audit@@", "".join(rows))
    return html.replace("@@payload@@", payload).replace("@@script@@", script + "\n" + tools)


if __name__ == "__main__":
    dest = ROOT / "work/round3/补拍自检.html"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(generate(), encoding="utf-8", newline="\n")
    print(dest, dest.stat().st_size)

