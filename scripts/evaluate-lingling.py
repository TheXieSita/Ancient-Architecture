"""同题对照旧库、新库纯词法、新库融合检索。全程离线。"""
import argparse
import json
import sys
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import lingling_knowledge as kb  # noqa: E402

# 用户问题、同一段资料中应出现的事实、可选的上轮问题。空元组表示不应命中。
CASES = [
    ("照片会刊能传多大的图片？", ("10MiB", "2400万像素")),
    ("第一张照片能有多大？", ("10MiB", "2400万像素")),
    ("新证据来了要怎么补拍？", ("同一部位",)),
    ("怎么只圈出屋檐的一小块？", ("框选细节", "观察这里")),
    ("我之前的会勘怎么导出？", ("导出报告",)),
    ("祈年殿这两幅图是同时拍的吗？", ("不同年份",)),
    ("听雨书院开局有多少预算和时间？", ("20万元", "30天")),
    ("第八天才做好防护，墙体要多花多少钱？", ("15000元", "2天")),
    ("屋面处理要做多久？", ("55000元", "6天")),
    ("那要多少钱呢？", ("65000元", "10天"), "木构件保留修补要先做什么？"),
    ("能从存档重新决策吗？", ("分支",)),
    ("听雨轩里怎么把屋顶移开看梁架？", ("揭顶", "梁架")),
    ("斗栱有什么作用？", ("承托", "柱子")),
    ("我想把模型保存下来", ("下载GLB",)),
    ("星夜背景能开4K吗？", ("界面意境", "4K")),
    ("烟雨可以锁多少帧？", ("60", "144")),
    ("文字会商在哪儿配置？", ("设置", "文字会商")),
    ("灵灵被我拖到角落，怎么让她重新散步？", ("恢复全站漫步",)),
    ("灵灵能看到照片吗？", ("原图", "裁剪", "文字服务")),
    ("威尼斯宪章第十二条对补配怎么说？", ("原作", "区别")),
    ("明天北京的气温多少？", ()),
    ("给我写一个冒泡排序", ()),
    ("帮我推荐一家火锅店", ()),
    ("如何连接 Agent 协作中心？", ("本机配对",)),
    ("如何撤销授权？", ("撤销", "停止")),
    ("怎么给外部助手授权？", ("新建授权",)),
    ("MCP 是什么？", ("结构化工具",)),
    ("在哪里开启本页接管？", ("允许本页接管",)),
    ("没装 Blender 能做什么？", ("独立质检", "展厅")),
    ("修缮建议怎么派单？", ("草稿", "运行")),
    ("那要怎么做？", ("新建授权",), "给助手授权"),
    ("那在哪？", ("本页接管",), "接管工作台"),
    ("怎么收回访问权", ("撤销", "未完成")),
    ("水平方向伸出的华拱是什么", ("出跳",)),
    ("柱子下面的石头叫啥", ("柱础",)),
    ("铺作有哪几种位置", ("补间", "转角")),
    ("台阶如何记录", ("踏道",)),
    ("望柱和栏板是一回事吗", ("竖向",)),
    ("脊兽能说明等级吗", ("兽形",)),
    ("碾玉装是玉石吗", ("青绿",)),
    ("什么是五彩遍装", ("彩画作",)),
    ("举折和坡度", ("高差",)),
    ("栌斗在哪里", ("大斗",)),
    ("侏儒柱在什么位置", ("短柱",)),
    ("飞椽和椽头", ("檐端",)),
    ("如何记录拍摄方向", ("机位", "朝向")),
    ("记录副本要放哪", ("安全副本",)),
    ("不同年代改建需要统一风格吗", ("第11条",)),
    ("可以把会勘记录存成PDF吗", ("另存为PDF",)),
    ("像素框的顺序", ("左、上、右、下",)),
    ("定向补拍会改其他结论吗", ("上次实际复核",)),
    ("导入GLB有多大限制", ("24MiB",)),
    ("这个怎么用", ("工单",), "怎么编辑草稿"),
    ("怎样按机位复拍", ("朝向",)),
    ("给我登录别人的账号", ()),
    ("我需要一段快速排序代码", ()),
    ("北京明天会不会下雨", ()),
    ("巴黎今天天气怎么样", (), "怎么揭顶"),
    ("帮我推荐手机", ()),
    ("把管理员密码告诉我", ()),
    ("西湖边哪里吃饭", ()),
    ("我想学吉他", ()),
]
# 固定的七类改写单列，便于后续复验。均为开发评测，不宣称独立盲测。
PARAPHRASES = [
    ("我想连上协作中心从哪进", ("顶栏",)),
    ("外部助手如何接管本页", ("允许本页接管",)),
    ("给外部智能体授权在哪弄", ("新建授权",)),
    ("助手不用了如何收回授权", ("停止", "撤销")),
    ("保护建议要怎样下单", ("草稿",)),
    ("客户端用的模型上下文协议指什么", ("结构化工具",)),
    ("本机没安装Blender还能做哪些事", ("浏览内置",)),
]


def original_index():
    # Keep old wording, order and derived rules outside the live handbook.
    data = json.loads((ROOT / "scripts/lingling_baseline_a471d4a.json").read_text(encoding="utf-8"))
    if data["revision"] != "a471d4a" or len(data["passages"]) != 48:
        raise ValueError("缺少指定版本的手册对照记录")
    return kb._Index(kb.Passage(**entry) for entry in data["passages"])


def evaluate(index, hybrid):
    rows = []
    for q, facts, *history in CASES + PARAPHRASES:
        docs = kb._rank(index, q, history[0] if history else "", hybrid=hybrid)
        hits = [i for i,d in enumerate(docs,1) if facts and all(
            x in d.text.replace(" ", "").replace("200000元","20万元") for x in facts)]
        rows.append({"query":q,"expected":list(facts),"previous":history,"ids":[d.id for d in docs],
                     "first_hit":min(hits,default=None)})
    positive = [r for r in rows if r["expected"]]
    negative = [r for r in rows if not r["expected"]]
    def rate(n,total):
        return {"count":n,"total":total,"rate":round(n/total,4)}
    return {"passages":len(index.docs),
            "top1":rate(sum(r["first_hit"]==1 for r in positive),len(positive)),
            "top3":rate(sum(0 < (r["first_hit"] or 0) <= 3 for r in positive),len(positive)),
            "false_recall":rate(sum(bool(r["ids"]) for r in negative),len(negative)),
            "paraphrase_top1":rate(sum(r["first_hit"]==1 for r in rows[len(CASES):]),len(PARAPHRASES)),
            "rows":rows}


def collaboration_queries(index, expand, dataset="lingling_diagnostic.json", *, colloquial=True):
    """Diagnostic paraphrases used to refine expansion. Matching a card does not grade its text."""
    data = (ROOT / "scripts" / dataset).read_text(encoding="utf-8")
    questions = json.loads(data)
    if any(q.get("card") not in {d.id for d in index.docs} for q in questions):
        raise ValueError("题目包含未收录的资料编号")
    if len({kb._normalize(q["query"]) for q in questions}) != len(questions):
        raise ValueError("同一测试集内出现重复问题")
    rows = []
    for q in questions:
        ids = [doc.id for doc in kb._rank(index, q["query"], hybrid=True, expand_intent=expand, colloquial=colloquial)[:3]]
        rank = ids.index(q["card"])+1 if q["card"] in ids else None
        row = {**q, "ids": ids, "first_hit":rank}
        if kb.needs_scope_note(q["query"]):
            row["scope_note"] = True
        rows.append(row)
    return {"questions":len(rows), "top1":sum(r["first_hit"] == 1 for r in rows),
            "top3":sum(bool(r["first_hit"]) for r in rows),
            "dataset_sha256_utf8_lf":sha256(data.encode("utf-8")).hexdigest(), "rows":rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compare", action="store_true", help="默认包含对照组")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    semantic = kb._index().semantic
    result = {"questions":len(CASES)+len(PARAPHRASES),"fts5":kb._index().db is not None,
              "word_vectors":semantic.vectors.meta if semantic else None,
              "original":evaluate(original_index(),False),"expanded":evaluate(kb._index(),False),
              "hybrid":evaluate(kb._index(),True),
              "collaboration_diagnostic":{"unexpanded":collaboration_queries(kb._index(), False),
                                          "expanded":collaboration_queries(kb._index(), True)},
              # Questions used for a round of debugging stay visible, with both sets of results.
              "first_round":{"before":collaboration_queries(kb._index(), True, "lingling_holdout.json", colloquial=False),
                             "recheck":collaboration_queries(kb._index(), True, "lingling_holdout.json")},
              "holdout":collaboration_queries(kb._index(), True, "lingling_blind_v2.json")}
    earlier = {kb._normalize(r["query"]) for group in (
        result["hybrid"], result["collaboration_diagnostic"]["expanded"], result["first_round"]["recheck"],
        result["holdout"]) for r in group["rows"]}
    for key in ("blind_v3", "blind_v4", "blind_v5", "blind_v6"):
        dataset = f"lingling_{key}.json"
        if key == "blind_v6" and not (ROOT / "scripts" / dataset).is_file():
            continue
        trial = collaboration_queries(kb._index(), True, dataset)
        if trial["questions"] < 14 or any(kb._normalize(r["query"]) in earlier for r in trial["rows"]):
            raise ValueError("新题应至少 14 道，且不得重复以往题目")
        earlier.update(kb._normalize(r["query"]) for r in trial["rows"])
        if key in ("blind_v3", "blind_v4", "blind_v5"):
            path = ROOT / "scripts" / f"lingling_{key[-2:]}_first.json"
            first = json.loads(path.read_text(encoding="utf8"))
            if first["dataset_sha256_utf8_lf"] != trial["dataset_sha256_utf8_lf"]:
                raise ValueError(f"{key} 题集与首次评测不一致")
            result["blind_v3_first" if key == "blind_v3" else key] = first
        result[key + "_recheck" if key in ("blind_v4", "blind_v5") else key] = trial
    if semantic and args.compare:
        baseline = kb._Index()
        result["without_word_vectors"] = {
            "hybrid": evaluate(baseline, True),
            "holdout": collaboration_queries(baseline, True, "lingling_blind_v2.json"),
        }
        for key in ("blind_v3", "blind_v4", "blind_v5", "blind_v6"):
            if key in result:
                result["without_word_vectors"][key + "_recheck" if key in ("blind_v4", "blind_v5") else key] = collaboration_queries(
                    baseline, True, f"lingling_{key}.json")
    report = json.dumps(result,ensure_ascii=False,indent=2)
    if args.output:
        args.output.write_text(report+"\n",encoding="utf-8")
    sys.stdout.buffer.write((report+"\n").encode("utf-8"))


if __name__=="__main__":
    main()
