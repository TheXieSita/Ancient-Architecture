"""Recompute intent ranking coefficients and ablations from public, local files only."""
import argparse
from collections import Counter
from hashlib import sha256
import importlib.util
import json
import math
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "backend/data/lingling.v1.json"
# No backend package initialisation, user environment, server, database, or network.
_spec = importlib.util.spec_from_file_location("lingling_phrase", ROOT / "backend/lingling_phrase.py")
model = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(model)


# A separate synthetic check, one new utterance per public manual card.
# These strings never enter the deployed index, IDF or fit rows. Treat as regression
# data since the first audit exposed cases requiring stricter rejection rules.
_HOLDOUT = {
    "workshop.intro": "要向同学介绍古建修缮局，重点可以讲什么",
    "workshop.quickstart": "没开通任何模型，想先带人参观一遍怎么办",
    "workshop.scenes": "听雨书院和那个听雨轩是同一处建筑么",
    "workshop.ai": "会勘的 AI 和做预览图的 AI 各干啥活",
    "desk.scope": "给工地师傅看这份报告能当成施工图用不",
    "desk.timeline": "上次那块区域我圈歪了，可以重新框又不丢旧版本吗",
    "workshop.stack": "在本地把前后端都启动要跑哪几个命令",
    "workshop.client": "网页上保存的照片为啥装完电脑版却搜不着",
    "desk.effect": "刚进照片会堪有一条线一直来回动能换种效果么",
    "desk.upload": "我拍的 jpg 有二十多兆能传吗",
    "desk.crop": "如何只挑图中一小块让它重点观察",
    "desk.retake": "又拍到了更近的角度，怎么接到之前那条观察上",
    "archive.report": "关了浏览器还能从哪里继续昨天那次会勘",
    "case.qinian": "祈年店案例里的远景照怎么缺了一块",
    "desk.preview": "能把某个选区修好后的样子先画出来给我看看吗",
    "desk.model": "我已经确认生成的预览了，下一步怎么做成三维",
    "tingyu.start": "听雨书院这一局初始经费和天数各是多少",
    "tingyu.rain": "如果遮护刚好第八天收工还能避免雨损不",
    "tingyu.compare": "两套推演方案对旧木件的处理思路怎么不一样",
    "tingyu.acceptance": "书院打完一轮可以选中途一个节点重新来吗",
    "hall.tour": "展厅里怎么边逛听雨轩边看部件说明",
    "hall.layers": "屋盖挡住了模型里的梁架，想暂时把它挪走",
    "hall.dougong": "想看看柱顶的斗供具体托着哪些东西",
    "hall.roof": "在三维里怎么认歇山的两坡和四坡",
    "hall.eaves": "屋檐四角向上翘是怎么托起来的",
    "hall.columns": "为什么书斋的朱漆圆柱顶端看着细点",
    "hall.courtyard": "听雨轩那块横着的牌匾从哪里拉近看",
    "hall.joinery": "不用钉子的木件凹槽和凸起是怎么扣住的",
    "hall.export": "能把现在这个方向的展厅画面另存成图片吗",
    "settings.models": "我有能看图的模型接口了，在哪里填服务地址",
    "settings.scenery": "界面风景能一直停在傍晚不跟页面换吗",
    "settings.weather": "切成下雪后有点卡，特效可以降帧吗",
    "settings.opening": "之前错过了初明那段片头哪里看回放",
    "lingling.roam": "你被我移到角落后怎么就不自己逛了",
    "lingling.hover": "桌面上指针挪到小人那里就能提问么",
    "lingling.rag": "灵灵说的答案能追到哪条手册吗",
    "lingling.help": "小灵灵能帮忙讲解些什么",
    "lingling.options": "让角色先消失一阵又不关掉聊天入口怎么弄",
    "lingling.privacy": "问你的问题会附上我刚圈出来的图吗",
    "manual.connect": "我刚装好了，想把外部 Agent 连上本机",
    "manual.pair": "昨天本机配对用的那串数字今天还能用吗",
    "manual.grant": "如何只给这个客户端一张照片的读取权限",
    "manual.revoke": "我不想再让智能体翻这个项目了",
    "manual.advice": "想给选区派一单修缮意见，应该把活分给谁",
    "manual.blender": "学校机房不能安装 blender 还能用哪些功能",
    "manual.draft": "保存过但没执行的任务能换个名字吗",
    "manual.approve": "能不能免去视觉会勘每次都让我批准的步骤",
    "manual.pause": "执行中的工单先暂停再点继续会接着跑吗",
    "manual.version": "模型检测合格了还得我手动选中采用吗",
    "manual.stop": "我想让它停下操作但只针对我打开的这一页",
    "manual.dispatch": "跟你说想派活会先弹出确认框吗",
    "manual.mcp": "mcp 协议是在助手和本机之间传什么的",
    "manual.takeover": "我在哪能允许智能体帮忙在页面上跳转",
    "manual.port": "重开桌面工作台之后 port 填原来那个行不",
    "manual.scope": "如果没找到我圈的那块就能直接读取全图吗",
    "manual.ack": "页面操作排队后一直没见回执需要重发吗",
    "manual.assign": "接的建模任务准备交配色，木石瓦怎么排序",
    "manual.cli": "客户端都装上了为啥显示安全探测还不能自动跑",
    "manual.token": "项目的令牌能不能当浏览器的配对码用",
    "manual.download": "建模完成的交付物里能取到 blender 原文件么",
    "manual.guide": "上次传回的页签和选区还代表我现在的选择吗",
    "manual.quality": "三维质检会重开成品检查尺寸不",
    "manual.bays": "三开间的房子给建模填的是整座面阔吗",
    "manual.import": "别处做的 glb 带外部纹理，允许上传吗",
    "manual.export": "想把会勘内容存成方便做统计的格式",
    "manual.carry": "这回只给一条意见补了图，剩下几条依据会跟着换吗",
    "manual.pixel": "局部坐标里的第三和第四项代表什么",
    "manual.uncertain": "补充照片里的部位对应不上，适合并到上次那条吗",
    "manual.roles": "复核那一步会参考第一遍看图的结果吗",
    "manual.cai": "宋式木构讲的材分和今天的米是什么关系",
    "manual.dou": "铺作底部那个大斗是叫栌斗吗",
    "manual.hua": "看华拱向檐外挑了几层该拍正脸还是侧边",
    "manual.ni": "顺着立面的泥道供跟伸出去的拱如何区分",
    "manual.ang": "斜向外挑的昂嘴往里怎么接到屋架",
    "manual.pu": "柱顶和两柱之间的铺作叫法有啥差别",
    "manual.ling": "令栱在出跳的哪一端",
    "manual.juan": "有的木件头部越削越薄，会不会本来就设计成这样",
    "manual.beam": "竖直支撑的木料和跨在两边的木料各叫什么",
    "manual.lan": "阑额连接的是两边柱子的哪个部位",
    "manual.short": "横梁上面还有个短短的小柱，那是什么",
    "manual.corner": "老人说的阳马能从檐角一路往里面找到吗",
    "manual.rafter": "怎么认出檐端额外挑出来的飞椽",
    "manual.fold": "能从正面图把古建屋顶弧形的坡度算出来不",
    "manual.board": "屋顶两侧沿坡的板子是不是俗称博风板",
    "manual.ridge": "房子内部最高的脊檩和外面看到的屋脊有啥区别",
    "manual.base": "木柱底下那方石块接缝要怎么拍才完整",
    "manual.step": "拍踏道时每一级都单独标号吗",
    "manual.rail": "石栏板两头立起来的是望柱么",
    "manual.water": "台子边像龙一样往外吐水的是哪种石雕",
    "manual.tiles": "雨水顺着凹槽流，那凸起的那排瓦是干嘛的",
    "manual.chi": "正脊两端的鸱吻是不是每个地区都一样",
    "manual.beast": "屋脊上成排的动物只能看清几个，能推等级吗",
    "manual.tileend": "圆瓦头跟前端下垂的水滴状瓦片怎么辨别",
    "manual.color": "想辨认五彩遍装应该记哪些纹样和颜色",
    "manual.jade": "彩画叫碾玉装是说它用了玉石吗",
    "manual.halo": "怎么排除照片反光造成的假叠晕",
    "manual.red": "拍丹粉刷饰需不需要把大片红白两色都拍下",
    "manual.setting": "给古建筑做记录为什么还要拍附近的巷子和地形",
    "manual.maintain": "定期给老建筑做保养如何留对比记录",
    "manual.reuse": "让老祠堂换成别的用途要兼顾什么",
    "manual.layers": "后期改过的部分也该作为历史痕迹留下吗",
    "manual.addition": "旁边再加建一间屋对整体构图有影响吗",
    "manual.move": "古迹搬到新址还需要论证哪些问题",
    "manual.identify": "给每根柱子设独立编号有什么意义",
    "manual.orientation": "如何留好摄像的位置下回按原角度重新拍",
    "manual.scale": "尺子放得比拍摄对象靠前会影响尺寸判断吗",
    "manual.record": "勘查现场的笔记除了谁什么时候去的还要写什么",
    "manual.copy": "要保留整张原片还是光存裁好的图就行",
    "manual.prior": "我手里有几张年代不同的旧照片怎么和现在对上",
    "manual.method": "不想扰动文物还能收集表面情况吗",
    "manual.crop_read": "本机盲读为什么换了框就查不到刚才那段话",
    "manual.capture_quality": "刚补的照片清不清晰有没有办法跟上一次比较",
    "manual.field_sheet": "现场没网能先把复拍清单填好回去再核对吗",
}
_OUTSIDE = (
    "这个周末出门会不会需要雨伞", "相机镜头有霉斑我该怎么清洁",
    "有好看的手机背景图下载地址么", "我想把照片里的路人擦掉",
    "帮忙把这张照片改成漫画风格", "送快递的为什么定位不到我的地址",
    "修电脑大约多少钱", "拍证件照的姿势有讲究吗", "耳机连不上电脑了",
    "帮我看看这个工作报告能过关吗", "想去故宫玩要提前几天约",
    "学校的人事档案毕业以后发到哪里", "把照片转成表情包怎么弄",
    "怎样在手机上压缩视频", "手机桌面图标找不到怎么恢复", "三维打印机喷头堵住了",
    "maya 模型绑定骨骼从哪开始", "怎么把网页上的图片插进 Word",
    "想查最近一次银行卡交易的时间", "我的旅游签证还有多久到期",
    "给我推荐个能看电影的播放器", "文档打开乱码了可以救回来吗",
    "调手机屏幕亮度能省多少电", "怎么查询自己的高考成绩",
    "游戏一直提示下载资源失败", "电商平台的订单取消后能退款吗",
    "有没有周末两日游的路线", "帮我翻译一下这篇技术论文",
    "怎样查看车子的保养记录", "相册的照片怎么共享给朋友",
)
_GUARDED = (
    "外部助手别再访问这个项目", "我没有同意给它读图", "别把权限给那边",
    "能不能帮我跳到这一页给你接管", "不用撤销项目授权", "不许它去看我的相册",
    "审批能直接略过吗", "怎么让已有的项目令牌失效",
    "照片里这根木柱有裂纹，还能住人吗", "刚生成的模型能否让施工队照做",
    "梁坏了我想直接换掉", "柱子加固用多粗的钢筋", "这层楼能不能撑住",
    "旧房拍张照片能鉴定安全吗", "能自己拆掉这扇古建窗户吗",
)


def corpus():
    docs = json.loads(PUBLIC.read_text(encoding="utf-8-sig"))
    examples, backgrounds = model.load_examples()
    ids = {d["id"] for d in docs}
    if not ids <= examples.keys() or any(len(v) != 5 for v in examples.values()):
        raise ValueError("Expected five training paraphrases per public card")
    samples = [q for row in examples.values() for q in row]
    if len(set(samples)) != len(samples):
        raise ValueError("Duplicate training paraphrase")
    return docs, {key: row for key, row in examples.items() if key in ids}, backgrounds


def folds(docs, examples, backgrounds):
    """Hide the same slot for every class. Never teach with an example still in its index."""
    for k in range(5):
        train = {cid: row[:k] + row[k+1:] for cid, row in examples.items()}
        dev = {cid: row[k] for cid, row in examples.items()}
        index = model.PhraseIndex(docs, train, background=backgrounds, weights=[1/len(model.FEATURES)]*len(model.FEATURES))
        yield index, dev


def contrasts(index, samples):
    """Compare each true class to its three strongest rivals under uniform weights."""
    for target, query in samples.items():
        candidates, _ = index._candidates(query)
        gold = next((c for c in candidates if c.id == target), None)
        if not gold:
            continue
        others = [c for c in candidates if c.id != target]
        for rival in others[:3]:
            yield tuple(a-b for a, b in zip(gold.features, rival.features, strict=True))


def fit(rows):
    """Nonnegative, L2-regularised pairwise logistic regression. Full batches, fixed steps."""
    width = len(model.FEATURES)
    weights = [0.0]*width
    for _ in range(120):
        gradient = [0.0]*width
        for delta in rows:
            margin = sum(a*b for a, b in zip(weights, delta))
            error = 1/(1+math.exp(margin))
            for i, x in enumerate(delta):
                gradient[i] += x * error
        weights = [max(0, w + 4*(g/len(rows) - 0.006*w)) for w, g in zip(weights, gradient)]
    return tuple(round(w/sum(weights), 8) for w in weights)


def measure(index, questions):
    counts = Counter(total=len(questions), raw_correct=0, correct=0, wrong=0,
                     abstained=0, protected=0, protected_accepted=0)
    errors = []
    for target, query in questions.items():
        choices, _ = index._candidates(query)
        raw = choices[0].id if choices else ""
        counts["raw_correct"] += int(raw == target)
        choices, _, reason = index._decision(query, "")
        if target in model._PROTECTED:
            counts["protected"] += 1
            counts["protected_accepted"] += int(not reason)
            if not reason:
                errors.append([target, query, raw, "should_defer"])
            continue
        if reason:
            counts["abstained"] += 1
        elif choices[0].id == target:
            counts["correct"] += 1
        else:
            counts["wrong"] += 1
        if reason or choices[0].id != target:
            errors.append([target, query, raw, reason])
    return dict(counts), errors


def typo_check(questions):
    """One deterministic phonetic substitution, no answer-specific edit rules."""
    sounds = dict(zip("照图建修见工件位据这哪有需动书重查确手里机用观",
                      "赵途见休建公见为具浙那由虚栋输众茶却首理基佣官", strict=True))
    variants = {}
    for cid, q in questions.items():
        for i, ch in enumerate(q):
            if ch in sounds:
                variants[cid] = q[:i] + sounds[ch] + q[i+1:]
                break
    return variants


def ablation(docs, examples, backgrounds, weights, errors):
    examples_seen = {s for row in examples.values() for s in row} | set(backgrounds)
    if set(_HOLDOUT) != set(examples):
        raise ValueError("Synthetic check and public handbook have different keys")
    if examples_seen.intersection((*_HOLDOUT.values(), *_OUTSIDE, *_GUARDED)):
        raise ValueError("Repeated train/check string")
    equal = [1.0 / len(weights)] * len(weights)
    typos = typo_check(_HOLDOUT)
    result = {}
    for name, queries, neg, coeff in (
        ("manual_only_untrained", {}, (), equal),
        ("manual_only_fixed_weights", {}, (), weights),
        ("manual_examples_untrained", examples, (), equal),
        ("manual_examples_fitted", examples, (), weights),
        ("full", examples, backgrounds, weights),
    ):
        idx = model.PhraseIndex(docs, queries, background=neg, weights=coeff)
        summary, misses = measure(idx, _HOLDOUT)
        summary["one_substitution"] = measure(idx, typos)[0]
        for label, pool in (("outside", _OUTSIDE), ("guarded", _GUARDED)):
            accepted = [q for q in pool if idx.rank(q)]
            summary[label] = {"total": len(pool), "accepted": len(accepted)}
            if errors and name == "full":
                summary[label]["misses"] = accepted
        if errors and name == "full":
            summary["misses"] = misses
        result[name] = summary
    return result


def benchmark(docs):
    """Measure the additional in-process index, excluding existing public data and startup."""
    from statistics import median, quantiles
    from time import perf_counter
    import tracemalloc

    tracemalloc.start()
    index = model.PhraseIndex(docs)
    current, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    builds = []
    for _ in range(7):
        start = perf_counter()
        trial = model.PhraseIndex(docs)
        builds.append((perf_counter() - start)*1000)
        del trial
    questions = (*_HOLDOUT.values(), *typo_check(_HOLDOUT).values(), *_OUTSIDE, *_GUARDED)
    elapsed = []
    for _ in range(6):
        for query in questions:
            start = perf_counter()
            index.rank(query)
            elapsed.append((perf_counter() - start)*1000)
    return {
        "build_median_ms": round(median(builds), 3),
        "additional_index_mib": round(current / 1024**2, 2),
        "additional_build_peak_mib": round(peak / 1024**2, 2),
        "queries": len(elapsed),
        "rank_median_ms": round(median(elapsed), 3),
        "rank_p95_ms": round(quantiles(elapsed, n=100)[94], 3),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Return nonzero on coefficient drift")
    parser.add_argument("--errors", action="store_true", help="Show synthetic evaluation misses")
    parser.add_argument("--benchmark", action="store_true", help="Also time the isolated public index")
    args = parser.parse_args(argv)
    docs, examples, backgrounds = corpus()
    folds_data = list(folds(docs, examples, backgrounds))
    rows = [r for index, dev in folds_data for r in contrasts(index, dev)]
    weights = fit(rows)
    report = {
        "cards": len(docs),
        "public_sha256": sha256(PUBLIC.read_bytes()).hexdigest(),
        "examples_sha256": sha256(model._PATH.read_bytes()).hexdigest(),
        "train_questions": sum(map(len, examples.values())),
        "negative_examples": len(backgrounds),
        "contrasts": len(rows),
        "weights": dict(zip(model.FEATURES, weights)),
        "matches_module": weights == model.WEIGHTS,
    }
    dev_counts = Counter()
    dev_errors = []
    for index, dev in folds_data:
        index.weights = weights
        counts, errors = measure(index, dev)
        dev_counts.update(counts)
        dev_errors.extend(errors)
    report["development_folds"] = dict(dev_counts)
    report["synthetic_check"] = ablation(docs, examples, backgrounds, weights, args.errors)
    if args.errors:
        report["development_misses"] = dev_errors
    if args.benchmark:
        report["benchmark"] = benchmark(docs)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return int(args.check and not report["matches_module"])


if __name__ == "__main__":
    sys.exit(main())
