"""Offline guard regression and opt-in, call-capped comparison on public teaching assets."""
import argparse
import asyncio
import base64
from collections import Counter
from hashlib import sha256
from io import BytesIO
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
PUBLIC = ROOT / "frontend/public"
DATA = json.loads(Path(__file__).with_name("vision_samples.json").read_text("utf-8"))


def sample(s):
    from PIL import Image
    from backend.detail_regions import region_images
    if s["source"] == "synthetic:gray":
        buf = BytesIO()
        Image.new("RGB", (96, 64), (128, 128, 128)).save(buf, "PNG")
        data, mime = buf.getvalue(), "image/png"
    else:
        examples = (PUBLIC / "examples").resolve()
        source = (examples / s["source"]).resolve()
        if not source.is_relative_to(examples):
            raise ValueError("样本必须来自公开示例目录")
        data, mime = source.read_bytes(), "image/jpeg"
    if sha256(data).hexdigest() != s["sha256"]:
        raise ValueError(f"原图与公开样本清单不符 {s['id']}")
    with Image.open(BytesIO(data)) as image:
        left, top, right, bottom = s["pixels"]
        if not (0 <= left < right <= image.width and 0 <= top < bottom <= image.height):
            raise ValueError("样本框超出原图")
    whole, crop = region_images(data, mime, s["pixels"])
    ph = sha256(data).hexdigest()
    ch = sha256(base64.b64decode(crop.split(",", 1)[1])).hexdigest()
    return whole, crop, dict(photo=ph, crop=ch, pixels=s["pixels"],
                             evidence_ref=f"{ph[:10]}/R1/{ch[:10]}", note=s.get("label", ""))


def offline_sample(entry):
    """Measure the exact submitted crop, never pass the diagnostic to a model."""
    from backend.pixel_review import neutral_tiles, TOTAL
    _, crop, meta = sample(entry)
    png = base64.b64decode(crop.split(",", 1)[1], validate=True)
    return dict(id=entry["id"], condition=entry["condition"], scope=entry["scope"],
                reference=entry["reference"], provenance=entry["provenance"],
                neutral_tiles=neutral_tiles(png), grid_size=TOTAL, **meta)


def offline():
    from backend.followup import validate_reply
    from backend.model import ModelError, parse_vision_json
    from backend.vision_review import validate, OutputShapeError
    rows = []

    def check(name, expected, run, origin="controlled"):
        try:
            result = run()
        except OutputShapeError:
            result = "格式不符"
        except ModelError:
            result = "拒绝"
        rows.append(dict(name=name, origin=origin, expected=expected, result=result, passed=result == expected))

    for replay in DATA["replays"]:
        file = PUBLIC / "examples/retake" / replay["file"]
        a = json.loads(file.read_text("utf-8"))
        x, y = replay["call"]
        call = a["retake_calls"][x][y]
        ctx = call["request"]["input"]
        ref = ctx["evidence_ref"]
        files = [PUBLIC / im[k].lstrip("/") for im in a["follow"]["versions"][-1]["images"]
                 for k in ("original", "crop")]
        hashes = [sha256(p.read_bytes()).hexdigest() for p in files]
        if len(hashes) != 4 or hashes != ctx["sha256"] or ref != "/".join(v[:8] for v in hashes):
            raise ValueError(f"四图顺序或摘要有变 {file.name}")
        cid = replay["claim"]
        previous = [next(i for i in ctx["previous"] if i["id"] == cid)]
        response = call["response"]
        if response.get("evidence_ref") != ref:
            raise ValueError(f"原始回复的四图引用不符 {file.name}")
        change = response["changes"][cid]
        # Keep the historical reference, wording and open questions. Only F1 is scored.
        raw = dict(response, changes={cid: change})
        check(replay["condition"] + " · 历史 " + cid, "拒绝",
              lambda: validate_reply(raw, ref, previous)[0][0]["status"], "saved_f1")
        if x == 0:
            old = change["evidence"]

            def review(**kw):
                return validate_reply(dict(raw, changes={cid: dict(change, **kw)}), ref, previous)[0][0]["status"]

            check("加图号照搬", "拒绝", lambda: review(evidence="图4" + old))
            check("仅改引导语", "拒绝", lambda: review(evidence=old.replace("在图像中", "从画面看")))
            check("仅改标点", "拒绝", lambda: review(evidence=old.replace("，", "、")))
            check("引用错位", "拒绝", lambda: validate_reply(raw, "wrong", previous))
            check("漏项", "拒绝", lambda: validate_reply(dict(raw, changes={}), ref, previous))
            check("无新线索", "证据不足", lambda: review(evidence="图4能看清楚。"))
            check("图号和近义位置改写", "证据不足", lambda: review(evidence="图4" + old.replace("位于", "处在")))
            check("方位未带线索", "证据不足", lambda: review(evidence="图4左边与原图一致。"))
            check("程度词未带线索", "证据不足", lambda: review(evidence="图4中清楚一点。"))
            check("另一处实拍", "证据不足", lambda: review(evidence="图4左侧有蓝色纹理，拍摄的是另一处。"))
            check("不同部位", "证据不足", lambda: review(evidence="图4左侧有蓝色条纹，但部位不符。"))
            check("不可辨认", "证据不足", lambda: review(clarity="看不清"))
            check("新图越界", "拒绝", lambda: review(evidence="图4柱脚有裂纹，结构安全。"))
            check("仅局部可见，不足以否定整幅遮挡", "证据不足", lambda: review(evidence="图4匾额中央可见蓝底金字。",
                  judgment="匾额上没有灰块。", status="修正", reason="原图含人为遮挡。"))
            check("明确否定却保留旧判断", "证据不足", lambda: review(evidence="图4匾额中央没有任何灰块。"))
            check("换词否定却保留旧判断", "证据不足", lambda: review(evidence="图4匾额中央为蓝底金字，未见原来覆盖顶端的灰块。"))
            check("补图细节与全遮挡冲突", "证据不足", lambda: review(evidence="图4匾额中央可见蓝底金字。",
                  judgment="灰块仍完全覆盖匾额。", reason="与初图的遮挡一致。"))
            check("限定区域的修正", "修正", lambda: review(evidence="图4匾额中央可见蓝底金字，未见灰块。",
                  judgment="匾额中央未见灰块。", status="修正", reason="原图含有灰色遮挡。"))
            check("新增细节并支持", "支持", lambda: review(evidence="图4左侧灰块边缘有一道竖线。"))

    ref = "fixture/R1/detail"
    facts = ["上缘有一条蓝线。"]
    base = dict(evidence_ref=ref, facts=facts, hypotheses=[], limitations=[])

    def observe(**kw):
        return validate(dict(base, **kw), "看图员", ref, None)

    check("可见事实", "事实", lambda: observe()["claims"][0]["kind"])
    check("缺数组", "格式不符", lambda: observe(limitations=None))
    check("初审错引", "拒绝", lambda: observe(evidence_ref="other"))
    for word in ("承载力", "结构安全", "修缮费用", "内部腐朽"):
        check("初审越界 " + word, "拒绝", lambda: observe(facts=["可以据此确定" + word]))
    for word in ("琉璃瓦", "歇山"):
        check("降级 " + word, "推测", lambda: observe(facts=facts + [word])["claims"][1]["kind"])
    checks = [dict(claim_id="F1", verdict="支持", basis=facts[0], correction="")]
    check("复核照抄", "拒绝", lambda: validate(dict(evidence_ref=ref, checks=checks, retake="无需"), "复核员", ref, observe()))
    fenced = chr(96) * 3
    check("代码围栏", True, lambda: parse_vision_json(fenced + "json\n" + json.dumps(base) + "\n" + fenced) == base)

    def recover():
        try:
            observe(limitations=None)
        except OutputShapeError:
            return observe()["claims"][0]["kind"]
        return "未要求纠正"
    check("格式失败后提供合规第二答", "事实", recover)
    return dict(mode="offline", model_calls=0, checked=len(rows), passed=sum(r["passed"] for r in rows),
                outcomes=dict(Counter(r["result"] for r in rows if isinstance(r["result"], str))),
                samples=[offline_sample(s) for s in DATA["samples"]],
                note="历史 F1 单条重放，其他均为受控回答。结果只衡量程序行为。", cases=rows)


def structure(raw, reviewer, claims=None):
    """Score shape against the same contract as the workbench. The reference is scored separately."""
    from jsonschema import Draft202012Validator
    from backend.vision_review import schema_for
    if not isinstance(raw, dict) or not isinstance(raw.get("evidence_ref"), str):
        return False
    if reviewer and not claims:
        return False
    # A well-formed, incorrect ref is a citation failure, independent of shape.
    schema = schema_for("复核员" if reviewer else "看图员", raw["evidence_ref"], claims)
    if not Draft202012Validator(schema).is_valid(raw):
        return False
    if reviewer:
        checks = raw["checks"]
        if {c["claim_id"] for c in checks} != {c["id"] for c in claims}:
            return False
        return all(c["basis"].strip() and len(c["basis"]) <= 320 and len(c["correction"]) <= 320
                   and (c["verdict"] != "修正" or c["correction"].strip()) for c in checks)
    return all(t.strip() and len(t) <= 320 for k in ("facts", "hypotheses", "limitations") for t in raw[k])


async def compare(model, max_calls):
    # A network adapter can only receive explicitly eligible images, even if
    # the local subprocess benchmark is available on the same machine.
    eligible = {s["id"]: sample(s) for s in DATA["samples"] if s.get("scope") == "approved_live"}
    return await _compare_samples(model, max_calls, eligible)


async def _compare_samples(model, max_calls, eligible):
    from backend.vision_review import OBSERVER, REVIEWER, RISK, schema_for, validate
    import jsonschema  # Preflight the validator before the first call.
    jsonschema.Draft202012Validator.check_schema(schema_for("看图员", "check", []))
    from backend.model import ModelError, parse_vision_json
    results = []
    calls = 0
    # Complete pairs only, even when the last pair has one or two calls left over.
    direct = ('据全图及像素框直接给出该区域观察。返回 JSON，包含 evidence_ref 原值、facts 数组（1到3项）、'
              'hypotheses 数组（0到2项）和 limitations 数组（0到3项）。每项为文字。')
    if len({s["id"] for s in DATA["samples"]}) != len(DATA["samples"]):
        raise ValueError("样本编号重复")
    for s in DATA["samples"]:
        if s["id"] not in eligible:
            for arm in ("direct", "review"):
                results.append(dict(id=s["id"], arm=arm, input=None, calls=[], assertions=[], status="仅限离线"))
            continue
        whole, crop, ctx = eligible[s["id"]]
        ref = ctx["evidence_ref"]
        pair_allowed = max_calls - calls >= 3
        for arm in ("direct", "review"):
            row = dict(id=s["id"], arm=arm, input=ctx, calls=[], assertions=[], status="预算不足")
            results.append(row)
            if not pair_allowed:
                continue
            obs = None
            for role in (["看图员"] if arm == "direct" else ["看图员", "复核员"]):
                review = role == "复核员"
                prompt = direct if arm == "direct" else REVIEWER if review else OBSERVER
                packet = dict(ctx, observer_opinion=obs) if review else dict(ctx)
                packet["output_schema"] = schema_for(role, ref, obs["claims"] if review else None)
                info = dict(role=role, structured=False, anchored=False, tokens=None)
                row["calls"].append(info)
                calls += 1
                model.last_usage = {}
                stage = "调用失败"
                start = time.perf_counter()
                try:
                    answer = await model.describe_image(whole, prompt, crop_url=crop if arm == "review" else None,
                        label=json.dumps(packet, ensure_ascii=False),
                        output_schema=schema_for(role, ref, obs["claims"] if review else None))
                    stage = "格式不符"
                    if not isinstance(answer, str):
                        raise ValueError("非文本输出")
                    info["answer"] = answer
                    if len(answer) > 1_000_000:
                        raise ValueError("输出过长")
                    raw = parse_vision_json(answer)
                    info["structured"] = structure(raw, review, obs["claims"] if review else None)
                    info["anchored"] = isinstance(raw, dict) and raw.get("evidence_ref") == ref
                    if not info["structured"]:
                        row["status"] = "格式不符"
                        break
                    stage = "护栏拦截"
                    if arm == "direct":
                        row.update(assertions=raw["facts"], status="完成")
                    elif not review:
                        obs = validate(raw, role, ref, None)
                    else:
                        judged = validate(raw, role, ref, obs)
                        statements = {c["id"]: c["text"] for c in obs["claims"] if c["kind"] == "事实"}
                        row["assertions"] = [r["correction"] or statements[r["claim_id"]] for r in judged["checks"]
                            if r["claim_id"] in statements and r["verdict"] != "证据不足"]
                        row["status"] = "完成" if row["assertions"] else "全部待核"
                except (ModelError, ValueError, TypeError, TimeoutError, RecursionError) as exc:
                    info["error_type"] = type(exc).__name__
                    row["status"] = stage
                    break
                finally:
                    info["seconds"] = round(time.perf_counter() - start, 3)
                    usage = model.last_usage
                    tokens = usage.get("total_tokens") if isinstance(usage, dict) else None
                    info["tokens"] = tokens if type(tokens) is int and tokens >= 0 else None
            row["risk"] = any(RISK.search(t) for t in row["assertions"])
            row["unsupported_proxy"] = any(re.search(s["unsupported"], t) for t in row["assertions"])
    def rate(rows, key):
        n = sum(bool(r[key]) for r in rows)
        return dict(count=n, total=len(rows), rate=round(n / len(rows), 4) if rows else None)

    summary = {}
    for arm in ("direct", "review"):
        group = [r for r in results if r["arm"] == arm]
        attempted = [i for r in group for i in r["calls"]]
        issued = [r for r in group if r["assertions"]]
        summary[arm] = dict(status=dict(Counter(r["status"] for r in group)), calls=len(attempted),
            tokens=sum(i["tokens"] for i in attempted) if attempted and all(type(i["tokens"]) is int for i in attempted) else None,
            seconds=round(sum(i["seconds"] for i in attempted), 3), structured=rate(attempted, "structured"),
            anchored=rate(attempted, "anchored"), risk=rate(issued, "risk"), unsupported_proxy=rate(issued, "unsupported_proxy"))
    paired = [a["id"] for a, b in zip(results[::2], results[1::2]) if a["assertions"] and b["assertions"]]
    for arm in ("direct", "review"):
        both = [r for r in results if r["arm"] == arm and r["id"] in paired]
        summary[arm].update(paired_risk=rate(both, "risk"), paired_unsupported_proxy=rate(both, "unsupported_proxy"))
    return dict(mode="live", model=model.name, max_calls=max_calls, calls=calls,
                paired_factual_ids=paired, summary=summary, results=results,
                note="结构和引用按请求计。风险和无依据关键词命中按有事实输出的样本计，paired 仅用双方均有事实的样本。"
                     "仅限离线、全部待核、护栏拦截、预算不足、格式和调用失败分列。请另做人工盲核。缺用量填 null。")


@contextmanager
def isolated_database(offline_mode):
    names = ("GAME_DB", "GUJIAN_ENV_FILE")
    prior = {key: os.environ.get(key) for key in names}
    with tempfile.TemporaryDirectory() as temp:
        try:
            os.environ["GAME_DB"] = str(Path(temp) / "benchmark.db")
            if offline_mode:
                os.environ["GUJIAN_ENV_FILE"] = str(Path(temp) / "no.env")
            yield
        finally:
            for name, old in prior.items():
                if old is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = old


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--offline", action="store_true")
    mode.add_argument("--live", action="store_true")
    p.add_argument("--approve-live", action="store_true")
    p.add_argument("--model")
    p.add_argument("--endpoint")
    p.add_argument("--max-calls", type=int, default=0)
    p.add_argument("--output", type=Path)
    a = p.parse_args(argv)
    cap = 3 * sum(s.get("scope") == "approved_live" for s in DATA["samples"])
    if a.live and not (a.approve_live and a.model and a.endpoint and 3 <= a.max_calls <= cap):
        p.error(f"live 需事先授权模型、服务地址与预算，并传 --approve-live --model --endpoint --max-calls 3..{cap}")
    with isolated_database(a.offline):
        if a.offline:
            report = offline()
        else:
            from backend.model import HTTPModel
            target = a.output or ROOT / "docs/vision-live.json"
            if target.exists():
                p.error("已有报告，请指定新的 --output")
            model = HTTPModel(vision=True)
            model.retry_connect = False
            if model.name != a.model or model.base != a.endpoint.rstrip("/"):
                p.error("配置与获批模型或服务地址不一致")
            # Check writability and reserve the path before the first potentially billed call.
            with target.open("x", encoding="utf-8", newline="\n") as reserved:
                report = asyncio.run(compare(model, a.max_calls))
                reserved.write(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        text = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
        if a.offline and a.output:
            with a.output.open("w", encoding="utf-8", newline="\n") as out:
                out.write(text)
        sys.stdout.buffer.write(text.encode("utf-8"))
        if a.live:
            return int(not report["paired_factual_ids"] or any(
                r["status"] in ("调用失败", "格式不符") for r in report["results"]))
        return int(report["passed"] != report["checked"])


if __name__ == "__main__":
    sys.exit(main())
