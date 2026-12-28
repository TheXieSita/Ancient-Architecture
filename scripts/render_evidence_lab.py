"""Build the offline evidence lab from public fixtures and the actual follow-up validator."""
from base64 import b64encode
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import benchmark_vision as benchmark

OUTPUT = ROOT / "work/round2/证据对照实验.html"
ASSETS = ROOT / "frontend/public/examples/retake"


def photo_pair(images, hashes):
    plates, crops = [], []
    for i, image in enumerate(images):
        urls = []
        for j, key in enumerate(("original", "crop")):
            source = (ROOT / "frontend/public" / image[key].lstrip("/")).resolve()
            if source.parent != ASSETS.resolve():
                raise ValueError("仅允许补拍教学素材")
            data = source.read_bytes()
            if sha256(data).hexdigest() != hashes[2*i+j]:
                raise ValueError("四图摘要不匹配")
            if key == "crop":
                crops.append(data)
            urls.append("data:image/" + ("png" if j else "jpeg") + ";base64," + b64encode(data).decode())
        box = image["box"]
        position = ";".join(f"{name}:{value*100:.4f}%" for name, value in (
            ("left", box["left"]), ("top", box["top"]),
            ("width", box["right"]-box["left"]), ("height", box["bottom"]-box["top"])))
        title = ("图2 · 初图人工遮挡", "图4 · 补图蓝底金字")[i]
        plates.append(f"""
          <figure><figcaption>{title}</figcaption>
          <button class="plate" aria-label="放大核对{title}">
            <span class="whole"><img src="{urls[0]}" alt="图{2*i+1} 现场全图"><i style="{position}"></i></span>
            <img class="crop" src="{urls[1]}" alt="图{2*i+2} 匾额裁剪">
          </button>
          <div class="measure"><span>低纹理灰色格</span><b>@@cells{i}@@ / @@total@@</b>
          <meter min="0" max="@@total@@" value="@@cells{i}@@" aria-label="{title}低纹理灰色格数"></meter></div>
          <small>像素框 {escape(str(image['pixels']))}</small></figure>""")
    return "".join(plates), crops


def experiments(call, crops):
    from backend.followup import validate_reply
    from backend.model import ModelError
    from backend.pixel_review import screen_retake

    context = call["request"]["input"]
    prior = [next(c for c in context["previous"] if c["id"] == "F1")]
    raw = call["response"]
    base = raw["changes"]["F1"]
    if base["evidence"] != prior[0]["evidence"] or base["judgment"] != prior[0]["judgment"]:
        raise ValueError("存档内容变化，请重新核对实验")
    cases = [
        ("否定遮挡", "只换依据", dict(evidence="图4匾额中央没有任何灰块。"), "证据不足",
         "转待核", "依据否定了灰块，判断却保留遮挡。请核对补图，重新描述匾额中央。"),
        ("肯定遮挡", "只换依据", dict(evidence="图4匾额中央仍有明显灰块。"), "支持",
         "转待核", "文字一致却与图像冲突。图4露出了金色字形，像素预警把文字核查漏掉的错误转回人工。"),
        ("原样照搬", "存档原答", {}, "拒绝",
         "核对旧版", "本次回放拒绝照搬初图依据的回复。保留旧版待核，存档中的“支持”原话不变。"),
        ("局部修正", "同时改依据、判断、状态和理由",
         dict(evidence="图4匾额中央可见蓝底金字，未见灰块。", judgment="匾额中央未见灰块。",
              reason="原图含有灰色遮挡。", status="修正"), "修正",
         "待签认", "保留局部修正。只描述这张补图里的匾额中央，不能推断整座建筑或其他部位的情况。"),
    ]
    controls, panels, counts = [], [], None
    for idx, (label, description, edit, expected, decision, explanation) in enumerate(cases):
        candidate = dict(base, **edit)
        reply = dict(raw, changes={"F1": candidate})
        try:
            items, _ = validate_reply(reply, context["evidence_ref"], prior)
            item = items[0]
            status, note = item["status"], item.get("review_note", "")
        except ModelError as exc:
            items, status, note = [], "拒绝", str(exc)
        if status != expected:
            raise ValueError(f"实验 {label} 的处理结果改变，需复查说明。")
        stage, final, flagged = "文字已退回", status, False
        if items:
            checked = screen_retake(items, *crops)[0]
            final = checked["status"]
            pixels = checked.get("pixel_review")
            if pixels:
                measured = (pixels["before"], pixels["after"], pixels["total"])
                if counts and measured != counts:
                    raise ValueError("同组输入的像素计数不一致")
                counts, flagged = measured, pixels["flagged"]
            if flagged:
                stage = "触发预警"
                note = checked["review_note"]
            elif status == "修正":
                stage = "未触发"
        if flagged != (idx == 1) or final != ("证据不足" if idx == 1 else expected):
            raise ValueError(f"实验 {label} 的像素预警行为改变，需复查说明。")
        print(label, status, stage, final, decision)
        controls.append(f'<button aria-pressed="{str(idx == 1).lower()}" aria-controls="case{idx}">{label}</button>')
        source = "人工构造 · " + description if edit else "历史模型原答 · 未改动"
        panels.append(f"""
          <section id="case{idx}" {"hidden" if idx != 1 else ""}>
            <h2>{source}</h2>
            <h3>送审依据</h3><p>{escape(candidate['evidence'])}</p>
            <h3>送审判断 · {escape(candidate['status'])} / F1</h3>
            <p>{escape(candidate['judgment'])}</p>
            <div class="result">
              <ol aria-label="复核路径">
                <li>文字核对<strong>{escape(status)}</strong></li>
                <li>像素检查<b>{stage}</b></li>
                <li>人工复核<b>{decision}</b></li>
              </ol>
              <h3>最终处理 · {escape(final)}</h3>
              <p>{explanation}</p>
            </div>
            <details><summary>查看送审理由与程序回执</summary>
              <p>送审理由　{escape(candidate['reason'])}</p>
              <p>程序附注　{escape(note or '未附加拦截说明')}</p>
            </details>
          </section>""")
    print("低纹理灰色格数（初图、补图、总格数）", counts)
    return "".join(controls), "".join(panels), counts


PAGE = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>祈年殿匾额 · 证据对照实验</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f8f5;color:#193933;font:16px/1.68 "Microsoft YaHei",sans-serif}
main{max-width:1190px;padding:0 5%;margin:auto}header,.top,footer{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{border-bottom:2px solid #11655a;height:68px;color:#11655a;font-size:14px}
header b{font:700 19px SimSun,serif;letter-spacing:.1em}
button{font:inherit;background:none;border:0;cursor:pointer;color:inherit;padding:0}
button:focus-visible,summary:focus-visible{outline:3px solid #af5326;outline-offset:3px}
header button{padding:8px 12px;border:1px solid #8eb6ad;border-radius:4px}button:hover,summary:hover{background:#deeee9}
.top{margin:25px 0 22px;align-items:baseline;flex-wrap:wrap}
h1,h2,h3,p,figure{margin:0}h1{font:700 clamp(26px,3vw,40px)/1.3 SimSun,"Songti SC",serif}
.top p{font-size:15px;color:#385c55}
.experiment{display:grid;grid-template-columns:1fr 1.04fr;gap:4%}
figure+figure{margin-top:14px}figcaption{font-weight:700;padding-bottom:6px;display:flex;align-items:center;justify-content:space-between}
figcaption:after{content:'放大核对　⤢';font-size:13px;color:#11655a;font-weight:400}
.plate{display:grid;grid-template-columns:39% 1fr;width:100%;align-items:center;gap:5px;background:#17332f;padding:6px}
.whole{position:relative;display:block}.whole i{position:absolute;border:2px solid #ffdf65;box-shadow:0 0 0 1px #131717}
img{width:100%;display:block}.crop{aspect-ratio:1.8;object-fit:contain}
small,footer,details{font-size:13px;color:#47655f}small{display:block;margin-top:4px}
.measure{display:grid;grid-template-columns:auto auto 1fr;align-items:center;gap:9px;font-size:14px;color:#11655a;margin-top:6px}
.measure b{font-variant-numeric:tabular-nums}.measure meter{width:100%;height:12px;min-width:0}
meter::-webkit-meter-optimum-value{background:#11655a}
.choices{display:grid;grid-template-columns:repeat(4,1fr);border-bottom:2px solid #11655a}
.choices button{font-size:15px;min-height:46px;color:#11655a;font-weight:bold}
.choices [aria-pressed=true]{background:#11655a;color:white}
section{padding:16px 22px;background:white;border-bottom:1px solid #cfdcd6}
h2{font-size:14px;color:#a04228}h3{font-size:13px;color:#46665e;margin:13px 0 2px}
.result{background:#f9f1ea;border-left:4px solid #a04228;padding:10px 15px 13px;margin:16px 0 8px}
.result h3{margin:8px 0 2px;color:#87351f;font-size:15px}
.result ol{list-style:none;display:grid;grid-template-columns:repeat(3,1fr);margin:0;padding:0 0 8px;border-bottom:1px solid #dfc5ae}
.result li{font-size:13px;color:#713e2d;position:relative;text-align:center}
.result li+li:before{content:'→';position:absolute;left:-8px;top:24%;font-size:17px}
.result b,.result strong{display:block;font-size:16px;color:#87351f}
.result p{font-size:15px}summary{cursor:pointer;padding:7px 0;color:#11655a}
footer{margin:19px 0 4px;border-top:1px solid #afc6bd;padding-top:12px;flex-wrap:wrap}
footer b{color:#92351f;font-size:15px}details p{margin:4px 0;overflow-wrap:anywhere}
main>details{margin-bottom:24px}code{overflow-wrap:anywhere}
dialog{width:min(1040px,96vw);border:0;background:#17332f;color:white;padding:16px}
dialog::backdrop{background:#081c18cf}dialog div{display:grid;grid-template-columns:1.3fr 1fr;gap:10px;align-items:center}
dialog button{display:block;margin:0 0 10px auto;padding:6px 12px;background:white;color:#17332f}
dialog img{max-height:68vh;object-fit:contain}dialog .whole i{display:none}
@media(max-width:900px){main{padding:0 3%}.experiment{gap:2%}.plate{grid-template-columns:1fr}.plate .whole{display:none}
.top{gap:4px}.top p{font-size:14px}.choices button{font-size:14px}section{padding:13px 15px}}
@media(max-width:710px){body{font-size:15px}header{height:56px}header b{font-size:16px}header button{padding:6px}
.experiment{display:block}.top{margin:14px 0}h1{font-size:clamp(21px,6.4vw,30px)}
.photos{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:10px}
figure+figure{margin:0}figcaption{font-size:13px}figcaption:after{content:'⤢'}figure small{display:none}
.plate{padding:3px}dialog div{grid-template-columns:1fr}dialog img{max-height:38vh}
.measure{font-size:12px;grid-template-columns:1fr auto;gap:0 4px}.measure meter{grid-column:1/-1}
footer{gap:4px}.result{padding:8px 8px}h3{margin-top:9px}.result b,.result strong{font-size:14px}
.result li{font-size:12px}.result li+li:before{font-size:12px;left:-6px}}
.print-only{display:none}
@media print{@page{size:A4;margin:13mm}body{font-size:10pt;color:#193933;background:white;print-color-adjust:exact}
.top p{display:none}.print-only{display:block;font-size:9pt;margin-top:3mm}
main{padding:0}header{height:9mm}.top{margin:5mm 0}h1{font-size:20pt}.experiment{display:block}
.photos{display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-bottom:3mm}
.plate{display:block}.plate .whole,header button,dialog,.choices button[aria-pressed=false],main>details,summary,figcaption:after{display:none}
figure+figure{margin:0}figure small{display:block;font-size:8pt}.choices{display:block}.choices button{padding:0 12px;min-height:8mm}
.measure{display:flex;gap:5px}.measure meter{display:none}
section{padding:2mm 0}.result{margin:3mm 0}.result p{font-size:10pt}.result b{font-size:13pt}h3{margin-top:3mm}
footer{margin-top:3mm;padding-top:2mm}details{font-size:9pt}}
</style></head><body><main>
<header><b>古建修缮局　/　证据对照</b><button id="print">打印 / 另存 PDF</button></header>
<div class="top"><h1>补图里，灰块还在吗？</h1><p>先看祈年殿匾额，再切换四条回复。前两项只改依据，判断不变。</p></div>
<div class="experiment"><div class="photos">@@plates@@</div>
<div><div class="choices" role="group" aria-label="切换送审回复">@@controls@@</div>
<div aria-live="polite" aria-atomic="true">@@panels@@</div></div></div>
<footer><b>灰格变化仅提示核图，无法认定遮挡消失或建筑状态。</b><span>由本地复核程序预先计算，切换时不调用模型。</span></footer>
<p class="print-only">祈年殿匾额 F1 · Qwen3-VL-2B 补图存档与人工对照。初图为 Fong Chen 2010 年公有领域照片，灰块为教学加工。补图为 Gary Todd 2008 年 CC0 照片。两次拍摄年份与机位不同。</p>
<details><summary>查看灰格算法、照片授权与复验方法</summary>
<p>两张裁剪分别缩放为 128 × 128 像素，各分为 8 × 8 格。每格红、绿、蓝三通道的均值均介于 32 与 224 之间，均值极差不超过 16，各通道标准差不超过 6，计为一个低纹理灰色格。</p>
<p>图2 至少 48 格、图4 至多 4 格，且文字仍肯定灰色遮挡、结果为支持或修正时，转人工复核。机位、框选与光照都能影响结果。规则不做几何配准，也不会因未触发而提高可信度。</p>
<p>初图为 Fong Chen 2010 年公有领域远景，添加灰块模拟遮挡。补图为 Gary Todd 2008 年 CC0 近景。图序为会勘输入顺序，拍摄年份和机位不同。</p>
<p>来源见 frontend/public/examples/retake/SOURCE.md。选区坐标依次为左、上、右、下。下列 SHA-256 文件摘要按初图、初图裁剪、补图、补图裁剪排列。</p>
@@hashes@@
<p>retake-clear.json 中的 Qwen3-VL-2B 原答与三条人工改写均取 F1。用项目 Python 执行 scripts/render_evidence_lab.py 可复算，调用 backend.followup.validate_reply，保留原四图引用与待核问题。</p>
<p>生成时已核对 docs/vision-offline.json 的 @@count@@ 项本地规则检查。图2、图4的裁剪另交 backend.pixel_review.screen_retake 检查。四组教学对照不另外计分，无法据此估计模型准确率。</p>
</details></main>
<dialog aria-label="核对全图与裁剪"><button>关闭</button><div></div></dialog>
<script>
const all=s=>Array.from(document.querySelectorAll(s)),select=s=>document.querySelector(s);
for(const b of all('.choices button')) b.onclick=()=>{
  for(const x of all('.choices button')) x.setAttribute('aria-pressed',x===b);
  for(const s of all('section')) s.hidden=s.id!==b.getAttribute('aria-controls');
};
const dialog=select('dialog');
for(const b of all('.plate')) b.onclick=()=>{
  select('dialog div').replaceChildren(...Array.from(b.children,x=>x.cloneNode(true)));
  dialog.showModal();
};
select('dialog button').onclick=()=>dialog.close();
let detail,opened;
window.onbeforeprint=()=>{detail=select('section:not([hidden]) details');opened=detail.open;detail.open=true};
window.onafterprint=()=>{if(detail)detail.open=opened};
select('#print').onclick=()=>window.print();
</script></body></html>"""


def build():
    report = benchmark.offline()
    if report != json.loads((ROOT / "docs/vision-offline.json").read_text("utf-8")) or report["checked"] != report["passed"]:
        raise ValueError("离线复验与记录不一致")
    fixture = json.loads((ASSETS / "retake-clear.json").read_text("utf-8"))
    call = fixture["retake_calls"][0][1]
    hashes = call["request"]["input"]["sha256"]
    plates, crops = photo_pair(fixture["follow"]["versions"][-1]["images"], hashes)
    controls, panels, (before, after, total) = experiments(call, crops)
    html = (PAGE.replace("@@count@@", str(report["checked"]))
            .replace("@@hashes@@", "".join(f"<p><code>{h}</code></p>" for h in hashes))
            .replace("@@plates@@", plates).replace("@@controls@@", controls).replace("@@panels@@", panels)
            .replace("@@cells0@@", str(before)).replace("@@cells1@@", str(after)).replace("@@total@@", str(total)))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(html, encoding="utf-8", newline="\n")
    print(OUTPUT, OUTPUT.stat().st_size)


if __name__ == "__main__":
    with benchmark.isolated_database(True):
        build()
