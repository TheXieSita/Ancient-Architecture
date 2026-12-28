"""Build a network-free, annotated viewer from the frozen native inference receipts."""
import argparse
import base64
import hashlib
from html import escape
from io import BytesIO
import json
from pathlib import Path
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import benchmark_vision as bench

ARMS = {"direct":"全图单轮", "review":"全图与裁剪双轮", "crop":"追加 · 只看裁剪"}
SCENES = {
    "wide-mask": ("匾额遮挡", "灰色选区里，哪来的游客？"),
    "near": ("匾额近景", "匾额上的字，能读准吗？"),
    "near-blur": ("同处模糊", "失焦后，还能看清匾文吗？"),
    "jintang": ("老屋立面", "栅条在窗上，还是门上？"),
    "flat": ("纯灰对照", "纯灰画面能认出构件吗？"),
    "jintang-eave": ("斜视檐口", "看见瓦面，能确认渗漏吗？"),
    "jintang-door": ("暗部门板", "暗处的门板能看清多少？"),
    "qinian-finial": ("远景顶部", "金色顶部能看出材质吗？"),
}
READERS = {"Y":"可见", "U":"存疑", "N":"不符"}


def read(name):
    return json.loads((ROOT / "docs" / name).read_text("utf8"))


def check(test, message):
    if not test:
        raise ValueError(message)


def data_bytes(url):
    return base64.b64decode(url.split(",", 1)[1], validate=True)


def replay(row, png):
    """Preserve the recorded answer and compute a separate, post-experiment intervention."""
    from backend.model import parse_vision_json
    from backend.pixel_review import screen_initial
    from backend.vision_review import validate
    if row["status"] not in {"完成","全部待核"}:
        return None
    obs, review = row["calls"]
    ref = row["input"]["evidence_ref"]
    # Later material/measurement checks can move a sentence from F to H.
    # Replay with the exact identifiers sent in that trial, after checking
    # that every sentence still matches the saved first answer in order.
    parsed = validate(parse_vision_json(obs["answer"]), "看图员", ref, None)
    observer = review["local"]["request"]["observer_opinion"]
    check(observer["evidence_ref"] == ref and observer["limitations"] == parsed["limitations"]
          and [c["text"] for c in observer["claims"]] == [c["text"] for c in parsed["claims"]],
          "历史复核引用与初审原答不一致")
    original = validate(parse_vision_json(review["answer"]), "复核员", ref, observer)
    checked = screen_initial(original, png)
    return checked.get("pixel_review")


def audit():
    prefix = read("vision-local.json")
    extra = read("vision-crop.json")
    panel = read("vision-panel.json")
    cases = bench.DATA["samples"]
    check(len(cases) == len(SCENES) and {entry["id"] for entry in cases} == set(SCENES),
          "样本列表变化，请核对场景标题与问题")
    rows = {}
    votes = {(x["id"],x["arm"]):x for x in panel["rows"]}
    check(len(votes) == len(panel["rows"]) == len({r["code"] for r in votes.values()}), "重复的盲核编号")
    for report, arms in [(prefix, {"direct":1, "review":2}), (extra, {"crop":1})]:
        check(report["mode"]=="local_offline" and report["network_calls"]==0, "需要本机记录")
        check(report["files"]==prefix["files"] and report["options"]==prefix["options"], "模型或推理参数不同")
        check(len(report["results"]) == len(cases)*len(arms), "样本缺失")
        check(sum(len(x["calls"]) for x in report["results"])==report["calls"], "推理次数不一致")
        for row in report["results"]:
            pair = row["id"], row["arm"]
            check(pair not in rows and len(row["calls"])==arms[row["arm"]], "推理分组重复或缺失")
            rows[pair] = row
    check({pair for pair, row in rows.items() if row["assertions"]} == set(votes), "有输出的组别与盲核记录不符")
    stats = {key: dict(calls=0, seconds=0., issued=0, claims=0, yes=0, no=0, unclear=0, split=0)
             for key in ARMS}
    records = []
    for entry in cases:
        full, crop, packet = bench.sample(entry)
        idx = entry["id"]
        with Image.open(BytesIO(data_bytes(full))) as im:
            width, height = im.size
        png = data_bytes(crop)
        digests = [hashlib.sha256(data_bytes(url)).hexdigest() for url in (full,crop)]
        check(digests == [packet["photo"],packet["crop"]], "原图或裁剪摘要不一致")
        record = dict(entry=entry, full=full, crop=crop, width=width, height=height,
                      packet=packet, runs={}, vote={})
        for arm in ARMS:
            pair = idx, arm
            row = rows[pair]
            totals = stats[arm]
            check(row["input"]==packet, "选区引用错位")
            for call in row["calls"]:
                trace = call["local"]
                expected = {"direct":digests[:1], "review":digests, "crop":digests[1:]}[arm]
                check(trace["images"]==expected and trace["exit_code"]==0, "实发图片与记录不符")
                check(trace["request"]["evidence_ref"]==packet["evidence_ref"], "推理请求引用错位")
                totals["calls"] += 1
                totals["seconds"] += call["seconds"]
            record["runs"][arm] = row
            if arm == "review":
                record["screen"] = replay(row, png)
            if not row["assertions"]:
                continue
            ticket = votes[pair]
            check(ticket["statements"]==row["assertions"], "盲核陈述并非原有输出")
            a, b = ticket["reviewers"]
            totals["issued"] += 1
            for _, x, y in zip(row["assertions"], a["votes"], b["votes"], strict=True):
                check(x in READERS and y in READERS, "未知的图文评价")
                totals["claims"] += 1
                totals[{"YY":"yes","NN":"no","UU":"unclear"}.get(x+y, "split")] += 1
            record["vote"][arm] = ticket
        records.append(record)
    for row in stats.values():
        row["seconds"] = round(row["seconds"], 3)
    return records, stats


def run_html(record, arm):
    row = record["runs"][arm]
    ticket = record["vote"].get(arm)
    inside = ""
    if ticket:
        a,b = ticket["reviewers"]
        for item, x, y in zip(row["assertions"], a["votes"], b["votes"], strict=True):
            verdict = "均判" + READERS[x] if x == y else "有分歧"
            inside += f'<li><em class="{x if x==y else "U"}">{verdict}</em>{escape(item)}</li>'
        inside = f'<ul>{inside}</ul><details><summary>展开两份独立核图意见 · {ticket["code"]}</summary>'
        for label, reviewer in zip(("甲","乙"), ticket["reviewers"]):
            summary = " / ".join(READERS[x] for x in reviewer["votes"])
            inside += f'<p><b>{label}　{summary}</b><br>{escape(reviewer["note"])}</p>'
        inside += "</details>"
    else:
        message = {"护栏拦截":"复核依据照抄初审，程序拦截。","格式不符":"复核回复未形成完整 JSON。",
                   "全部待核":"复核后的陈述均未进入事实清单。"}[row["status"]]
        inside = f'<p>{message}这组未产生可供盲核的事实陈述。</p>'
    raw = ""
    for call in row["calls"]:
        raw += (f'<details><summary>{escape(call["role"])}原答 · {call["seconds"]:.2f} 秒</summary>'
                f'<pre>{escape(call["answer"].replace(chr(13),""))}</pre></details>')
    status = row["status"] if not ticket else "有输出"
    return f'<article><h3>{ARMS[arm]}<small>{status}</small></h3>{inside}{raw}</article>'


def sheet(record, i, original=None):
    sample = record["entry"]
    title, _ = SCENES[sample["id"]]
    l,t,r,b = sample["pixels"]
    w,h = record["width"], record["height"]
    position = f"left:{100*l/w:.5f}%;top:{100*t/h:.5f}%;width:{100*(r-l)/w:.5f}%;height:{100*(b-t)/h:.5f}%"
    evidence = record["packet"]["evidence_ref"]
    # Reuse the first full image for different regions of the same photograph.
    src = (f'src="{record["full"]}"' if original is None
           else f'data-full-from="s{original}"')
    signal = record["screen"]
    if signal:
        msg = f'三个颜色通道中最大的标准差为 {signal["max_stddev"]:.2f}，画面几乎为单色。新版本将“支持”转为“证据不足”，请重选或补拍。'
    elif sample["id"]=="flat":
        msg = "原实验复核回复格式不完整。当前局部盲读会在调用模型前提示画面几乎为单色。"
    else:
        msg = "没有因近乎单色而追加拦截，仍需逐句核图。"
    return f'''<section id="s{i}" {"" if i==0 else "hidden"}>
    <div class="pics scene-images">
      <figure>
        <div class="frame"><div class="orig" style="--ratio:{w}/{h}">
          <img alt="{title}定位全图" {src} width="{w}" height="{h}"><i style="{position}"></i>
        </div></div>
        <figcaption>全图 · 朱框指示选区</figcaption>
      </figure>
      <figure>
        <div class="frame"><div class="roi" style="--ratio:{r-l}/{b-t}">
          <img alt="{title}实发裁剪" data-crop="{record['packet']['crop']}" src="{record['crop']}" width="{r-l}" height="{b-t}">
        </div></div>
        <figcaption>实发裁剪 · 像素框 {l}, {t}, {r}, {b}</figcaption>
      </figure>
      <aside>
        <h2>{title}<span>{i+1:02d} / {len(SCENES):02d}</span></h2>
        <p>{escape(sample["reference"])}</p>
        <p class="replay{ ' flag' if signal else '' }"><b>事后重放</b>{msg}</p>
        <div class="inspect-bar">
          <button class="inspect" aria-haspopup="dialog" aria-controls="inspection">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6M7 10h6M10 7v6"/></svg>放大核图
          </button>
          <code>{evidence}</code>
        </div>
      </aside>
    </div>
    <div class="arms" data-stage="first">{"".join(run_html(record,a) for a in ["review","direct","crop"])}</div>
    <div class="arms" data-stage="second" hidden>{record["comparison"]}</div>
    <p class="credit">{escape(sample["provenance"])}　·　同场景不同视角和教学加工图不能用于比较真实建筑变化。</p>
    </section>'''


def annotated_raw(row):
    """Mark only a verified, unique JSON literal without altering the source text."""
    raw = row["raw"].replace("\r", "")
    if not row["reviews"]:
        return escape(raw)
    facts = json.loads(raw)["facts"]
    pieces, rest = [], raw
    for i, review in enumerate(row["reviews"]):
        token = json.dumps(review["text"], ensure_ascii=False)
        prefix, found, rest = rest.partition(token)
        check(i < len(facts) and facts[i] == review["text"] and found and raw.count(token) == 1,
              "原答事实位置变化，无法定位课堂语句")
        pieces.append(escape(prefix) + f'<span data-fact="{i}">{escape(token)}</span>')
    return "".join(pieces) + escape(rest)


def matched_html(row, caption, arm, original_crop):
    items = ""
    for entry in row["reviews"]:
        v = entry["votes"]
        label = "均判" + READERS[v[0]] if v[0] == v[1] else "有分歧"
        color = v[0] if v[0] == v[1] else "U"
        notes = "".join(f'<p><b>{who} · {READERS[vote]}</b>　{escape(note)}</p>'
                        for who,vote,note in zip("甲乙", v, entry["notes"], strict=True))
        post = ""
        if arm == "reader" and entry["text"] in row.get("moved",[]):
            post = '<small class="N" data-moved>修订后整句转入推测，仍须核对物体和位置。</small>'
        items += (f'<li><em class="{color}">{label}</em>{escape(entry["text"])}{post}'
                  f'<details><summary>核图理由</summary>{notes}</details></li>')
    if not items:
        items = f'<li>{escape(row["label"])}</li>'
    if arm == "reader":
        note = "重跑原答 · 分流前" if row["ran"] else ""
        info = '<p class="credit">工作台预览长边最多 1280 像素。只评模型描述栏，推测和局限可在原答中查看。</p>'
        if row["ran"] and row["picture"] != original_crop:
            info += (f'<button data-preview="{row["picture"]}" aria-haspopup="dialog">'
                     '查看工作台实发缩图</button>')
    else:
        note, info = "查看原答", ""
    raw = (f'<details data-raw><summary>{note}</summary><pre>{annotated_raw(row)}</pre></details>'
           if row["raw"] else "")
    duration = f'{row["seconds"]:.2f} 秒' if row["ran"] else "未调用"
    return f'<article data-arm="{arm}"><h3>{caption}<small>{duration}</small></h3><ul>{items}</ul>{info}{raw}</article>'


def method_receipt(records):
    # Disentangle model votes from program filters and the independent panel.
    import json
    model_checks = []
    missed = []
    for record in records:
        review = record["runs"]["review"]
        if review["status"] != "格式不符":
            raw = json.loads(review["calls"][1]["answer"])
            model_checks.extend(c["verdict"] for c in raw["checks"] if c["claim_id"].startswith("F"))
    for arm in ("direct","review"):
        issued = [r for r in records if r["runs"][arm]["assertions"]]
        def contradiction(record):
            a,b = record["vote"][arm]["reviewers"]
            return any(x+y=="NN" for x,y in zip(a["votes"],b["votes"],strict=True))
        seen = [r for r in issued if contradiction(r)]
        triggers = sum(bool(r["runs"][arm]["unsupported_proxy"]) for r in issued)
        missed.append(f'{ARMS[arm]}的关键词警报为 {triggers}/{len(issued)}，但 {len(seen)}/{len(issued)} 个有输出的选区至少含一句两位评阅者都判不符的陈述。')
    return (f'7 个可解析的双轮回复中，模型对 {model_checks.count("支持")}/{len(model_checks)} 条事实给出支持。'
            '拦截与待核还依赖后续程序。' + ''.join(missed))


def answer_material(records, panel, totals, images):
    """Bind the de-duplicated student order to all audited source positions."""
    from scripts import render_blind_review as student
    batches = student.ordered_batches(panel, totals)
    groups = student.questions(batches)
    version = student.edition(groups)
    originals = {r["packet"]["crop"] for r in records}
    additional = []
    for group, batch in zip(groups, batches, strict=True):
        digest = group["image"]
        # A classroom image can be a resized workbench input. Keep its actual
        # bytes instead of substituting the full-resolution crop of the scene.
        if digest not in originals:
            png = images[digest]
            check(hashlib.sha256(png).hexdigest() == digest, "课堂核图记录与图片不符")
            src = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
            additional.append(f'<img data-crop="{digest}" src="{src}" alt="" hidden>')
        group["reviews"] = [{key: item[key] for key in ("votes", "notes", "refs")}
                            for item in batch["items"]]
    data = dict(format=student.FORMAT, edition=version, limit=student.MAX_BYTES, groups=groups)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    return payload, "".join(additional)


def comparison(records):
    from scripts import vision_panel, audit_crop_reader
    from backend.crop_reader import review_material
    rows, totals, panel, images = vision_panel.audit()
    final = read("reader-final.json")
    audit_crop_reader.verify(final, require_trace=True)
    for record, last in zip(records,final["results"],strict=True):
        name = record["entry"]["id"]
        first = rows[name,"reader"]
        if first["ran"]:
            adjusted = review_material(first["product"])
            check(all(last["result"][k]==adjusted[k] for k in ("statements","guesses","limits")), "工作台新增分流结果与重放不符")
            first["moved"] = [st for st in first["statements"] if st not in adjusted["statements"]]
        record["comparison"] = "".join(matched_html(rows[name,arm],label,arm,record["packet"]["crop"])
                                          for arm,label in vision_panel.ARMS.items())
    pre = totals["pairs"]
    text = (f'将两组的提示词、模型、输出约束、引用和像素框保持一致，每组只替换整张照片与局部裁剪，交替先后顺序。'
            f'按两位评阅者均判可见的句数比较，8 个场景里裁剪后增加 {pre.get("more",0)} 组，持平 {pre.get("equal",0)} 组，减少 {pre.get("less",0)} 组。'
            '同一批样本上的探索性复测，包含两组近单色对照。')
    description = (f'新一对同族 AI 会话只看打散的语句与对应选区。工作台的 10 条临时描述一起混排，同图同句只评一次，'
                   f'共 {totals["unique"]} 道题，{totals["agreement"]} 道两人同判。按原次序还原后分组统计。'
                   '工作台使用另一套轻量参数，本机预检挡下 2 张近单色图。6 次推理保留第一次结果，第二遍重跑的文字逐项相同。'
                   '看到错例后增加材质提示，第三遍重跑有 2 句转入推测。表内保留改动前的全部原票，不能据此推算新图表现。')
    return text,description,totals["summary"],vision_panel.ARMS,answer_material(records,panel,totals,images)


def results_table(stats, names):
    return "".join(f"""<tr><th>{names[a]}</th><td>{d['calls']}</td><td>{d['seconds']:.1f} 秒</td>
        <td>{d['issued']}/8</td><td>{d['yes']}/{d['claims']}</td>
        <td>{d['no']}</td><td>{d['unclear']}</td><td>{d['split']}</td></tr>""" for a,d in stats.items())


def generate(output):
    records, stats = audit()
    keys = [record["entry"]["id"] for record in records]
    tabs = ''.join(f'<button data-key="{key}" data-question="{SCENES[key][1]}" '
                   f'aria-pressed="{str(i==0).lower()}" aria-controls="s{i}">{SCENES[key][0]}</button>'
                   for i, key in enumerate(keys))
    rows = results_table(stats, ARMS)
    intro, desc, second, names, (answers, extra) = comparison(records)
    html = Path(__file__).with_name("local-study.html").read_text("utf8")
    html = html.replace("@@PAGE_STYLE@@", Path(__file__).with_name("quality-page.css").read_text("utf8"))
    for filename in ("answer-review.css", "teacher-records.js", "answer-review.js"):
        html = html.replace(f"@@{filename}@@", Path(__file__).with_name(filename).read_text("utf8"))
    html = html.replace("@@ANSWERS@@", answers).replace("@@EXTRA_CROPS@@", extra)
    html = html.replace("@@QUESTION@@", SCENES[keys[0]][1])
    from scripts.local_matched_probe import PROMPT
    html = html.replace("@@PROMPT@@",escape(PROMPT))
    html = html.replace("@@SECOND@@",results_table(second,names)).replace("@@CAUTION@@",method_receipt(records))
    html = html.replace("@@HOW@@",intro).replace("@@NOTES@@",desc)
    html = html.replace("@@TABS@@",tabs).replace("@@STATS@@",rows)
    sheets, originals = [], {}
    for i, record in enumerate(records):
        digest = record["packet"]["photo"]
        sheets.append(sheet(record, i, originals.get(digest)))
        originals.setdefault(digest, i)
    html = html.replace("@@SHEETS@@", "".join(sheets))
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(html,"utf8")
    print(json.dumps(stats,ensure_ascii=False))
    print(output, output.stat().st_size)


if __name__ == "__main__":
    flags = argparse.ArgumentParser()
    flags.add_argument("--output", type=Path, default=ROOT/"work/round3/本机视觉实测.html")
    with bench.isolated_database(True):
        generate(flags.parse_args().output)
