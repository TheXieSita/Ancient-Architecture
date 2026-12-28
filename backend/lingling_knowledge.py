"""只读项目资料。索引按进程从随包发布的卡片构建，不访问会话、用户配置或业务数据库。"""
import json
import os
import re
import sqlite3
import unicodedata
from collections import Counter
from math import log, sqrt
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from threading import Lock

from . import lingling_vectors

DATA = Path(__file__).resolve().with_name("data")


@dataclass(frozen=True)
class Passage:
    id: str
    title: str
    source: str
    text: str
    tags: str

    def citation(self):
        return {"id": self.id, "title": self.title, "source": self.source, "evidence": self.text[:220]}


def _read(name):
    return json.loads((DATA / name).read_text(encoding="utf-8-sig"))


def _corpus():
    for entry in _read("lingling.v1.json"):
        yield Passage(**entry)

    # 只投影公开的基础代价和行动条件。调查结果与部分行动解释会提前揭示答案。
    actions = {
        "protect": "防护 遮护 防雨 遮雨",
        "survey": "调查 查看范围 查勘",
        "roof": "处理屋面 修屋面 修屋顶 修房顶",
        "timber_repair": "保留修补 修补木构件 木构件修补 木构修补",
        "timber_replace": "局部替换 替换木构件 木构件替换 木构替换",
        "wall": "墙体 修墙 处理墙面 墙面处理",
    }
    for action in _read("scenario.v1.json")["actions"]:
        key, name = action["id"], action["name"]
        if key not in actions:
            continue
        conditions = "".join(rule["message"] + "。" for rule in action["requires"])
        if key == "wall":
            conditions += "若已发生无遮护降雨，还要加 15000 元和 2 天。"
        text = (f"听雨书院里，「{name}」的基础费用为 {action['cost']} 元，耗时 {action['days']} 天。"
                f"{conditions}以上是教学参数，请在执行前核对本局的确认窗口。")
        yield Passage(f"tingyu.action.{key}", name, "听雨书院 · 行动条件", text, name + " " + actions[key])

    principles = {
        "k-9": "第9条 第九条 推测 原有材料 可靠文献 修复原则",
        "k-12": "第12条 第十二条 补配 可辨识 原作",
        "k-16": "第16条 第十六条 保护记录 修复记录 记录保护",
    }
    for item in _read("knowledge.json"):
        if item["id"] in principles:
            yield Passage("principle." + item["id"], item["title"], item["source"], item["text"],
                          "威尼斯宪章 " + principles[item["id"]])


def _normalize(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    return re.sub(r"[^a-z0-9\u3400-\u9fff]", "", text).replace("三维", "3d").replace("玲玲", "灵灵")


def _terms(text):
    # 在入库与查询两端做同样的中文双字切分，让「怎么看梁架」也能命中「揭顶看梁架」。
    for word in re.findall(r"[a-z0-9]+|[\u3400-\u9fff]+", text):
        if word.isascii():
            yield word
        else:
            for i in range(len(word) - 1):
                yield word[i:i+2]


def _vector(terms, idf):
    values = {k: (1 + log(n)) * idf[k] for k,n in Counter(terms).items() if k in idf}
    norm = sqrt(sum(x*x for x in values.values())) or 1
    return {k:v/norm for k,v in values.items()}


class _Index:
    def __init__(self, passages=None, *, vectors_path=None):
        self.docs = list(_corpus() if passages is None else passages)
        if len({doc.id for doc in self.docs}) != len(self.docs):
            raise ValueError("灵灵资料 id 重复")
        self.tags = [{_normalize(tag) for tag in doc.tags.split() if "+" not in tag} for doc in self.docs]
        # “主题 + 属性”可跨句、倒序出现。每组用斜杠分隔同义表达，不引入正则或查询指令。
        self.facets = {}
        for i, doc in enumerate(self.docs):
            for tag in doc.tags.split():
                if "+" not in tag:
                    continue
                groups = tuple(tuple(_normalize(word) for word in group.split("/")) for group in tag.split("+"))
                if any(not all(group) for group in groups):
                    raise ValueError(f"无效组合标签 {doc.id}")
                self.facets.setdefault(i, []).append(groups)
        self.keys = [
            {term for label in [*tags, _normalize(doc.title)] for term in _terms(label)}
            for doc, tags in zip(self.docs, self.tags)
        ]
        tokens = [[*keys, *_terms(_normalize(doc.title)), *_terms(_normalize(doc.text))]
                  for doc, keys in zip(self.docs, self.keys)]
        frequency = Counter(term for row in tokens for term in set(row))
        self.idf = {k: 1 + log((len(tokens)+1)/(n+1)) for k,n in frequency.items()}
        self.body_terms = [set(_terms(_normalize(doc.text))) for doc in self.docs]
        self.vectors = [_vector(row, self.idf) for row in tokens]
        self.semantic = lingling_vectors.load(vectors_path, self.keys)
        titles = [_normalize(doc.title) for doc in self.docs]
        self.evidence = lingling_vectors.EvidenceIndex(
            titles, [_normalize(d.text) for d in self.docs], self.tags, _terms,
        )
        self.lock = Lock()
        db = sqlite3.connect(":memory:", check_same_thread=False)
        try:
            db.execute("CREATE VIRTUAL TABLE passages USING fts5(keywords, body)")
        except sqlite3.OperationalError as error:
            db.close()
            if "no such module: fts5" not in str(error):
                raise
            self.db = None  # 个别 Python 构建未启用 FTS5，仍可按标题和别名检索。
            return
        with db:
            db.executemany("INSERT INTO passages VALUES (?, ?)", (
                (" ".join(sorted(keys)), " ".join(_terms(_normalize(doc.text))))
                for keys, doc in zip(self.keys, self.docs)
            ))
        db.execute("PRAGMA query_only=ON")
        self.db = db

    def candidates(self, terms):
        if self.db is None:
            return [(i, 0.0) for i, keys in enumerate(self.keys) if terms & keys]
        # 仅传入分词器生成的字母、数字及汉字，禁用用户提供的 MATCH 运算符。
        expr = " OR ".join(f'"{term}"' for term in sorted(terms))
        with self.lock:
            return self.db.execute(
                "SELECT rowid - 1, -bm25(passages, 5, 1) FROM passages WHERE passages MATCH ?", (expr,)
            ).fetchall()

    def facet_candidates(self, text, *, precise=False):
        contains = _contains if precise else str.__contains__
        return {i for i, rules in self.facets.items()
                if any(all(any(contains(text, word) for word in group) for group in rule) for rule in rules)}

    def corroborated(self, text):
        """在正文寻找三个不重叠的词，其中至少一个稀有。避免把单个长词切成多个证据。"""
        found = set()
        terms = list(dict.fromkeys(_terms(_NOISE.sub(" ", text))))[:64]
        distinctive = {t for t in terms if self.idf.get(t, 0) >= 4.2}
        if not distinctive:
            return found
        for i, body in enumerate(self.body_terms):
            if not body & distinctive or self.docs[i].id in _PERMISSION_CARDS:
                continue
            seen = []
            end = 0
            for term in terms:
                if term in body and self.idf[term] >= 3:
                    start = text.find(term, end)
                    if start >= 0:
                        seen.append(term)
                        end = start + len(term)
            if len(seen) >= 3 and distinctive.intersection(seen):
                found.add(i)
        return found


@lru_cache(maxsize=1)
def _index():
    return _Index(vectors_path=os.getenv("GUJIAN_LINGLING_VECTORS"))


_FOLLOW_UP = re.compile(
    r"(?:那|这个|那个|接着|接下来|然后|它|这一步|还|又|要|需|得|多少|怎么|如何|在哪|哪里|"
    r"打开|操作|做|办|使用|用|找|看|进入|点|弄|钱|费用|多久|几天|天|条件|呢|呀|啊|吗|有啥用|有什么用)+"
)

# “在听雨轩怎么揭顶”中，页面名称提供范围，具体操作决定首条命中。
_BROAD = set("古建修缮局 这个项目 照片 照片会勘 会勘 听雨轩 3d展厅 展厅 听雨书院 书院 "
             "数字档案 档案 预算 工期 多少天 密钥 背景 威尼斯宪章 怎么开始".split())
_NOISE = re.compile(r"多少|怎么|如何|有什么|什么|样的|可以|在哪|需要|能否")
_PERMISSION_CARDS = {"manual.grant", "manual.takeover", "manual.stop", "manual.revoke"}


_ALIASES = {
    "斗栱":"斗拱", "斗供":"斗拱", "收回授权":"撤销授权", "收回访问权":"撤销授权",
    "关掉权限":"撤销授权", "外部智能体":"外部助手", "外部代理":"外部助手",
    "联上":"连接", "连上":"连接", "接管本页":"本页接管", "本页面接管":"本页接管",
    "三维软件":"blender", "没安装":"没装", "没配blender":"没装blender", "未装":"没装",
    "工作单":"工单", "下单":"派单", "保护建议":"修缮建议", "台阶":"踏道",
    "柱子下面的石头":"柱础石", "木柱底下的石头":"柱础石", "房檐":"屋檐", "存成pdf":"另存为pdf",
}


_STOP = r"撤销|撤回|撤掉|撤权|收回|取回|拿回|取消|关闭|关掉|终止|停止|解除|结束|作废|断开|禁用|退出|吊销|废除"
_DO_NOT_STOP = re.compile(r"(?:不(?:需要?|要|用|想)?|别|无需)再?(?:" + _STOP + r")")
_DENY = re.compile(_STOP + r"|禁止|拒绝|阻止|防止|避免|拦住|不(?:同意|允许|接受|希望|再|想|愿|让|许|准|要|给|授权)|"
                   r"没(?:同意|打算|允许|想|让)|别(?:让|给|再)|勿让|后悔|反悔|"
                   r"(?<!能)不能(?=继续|再|让|控制|操作|接管)|(?<!可)不可(?=继续|再|让|控制|操作|接管)")
_REVOKE_SCOPE = re.compile(r"(?:" + _STOP + r")\S{0,24}(?:项目授权|权限|令牌|访问(?:权|项目|档案|照片))")
_OPERATOR = re.compile(r"agent|助手|智能体|客户端|协作中心|机器人|(?<![a-z])ai(?![a-z])|外部(?:工具|程序|服务)|帮手|mcp")
_ACCESS = re.compile(r"授权|权限|令牌|访问权|撤权|只读")
_READ = re.compile(r"访问|接入|连接|读取|查看|查阅|浏览|翻阅|调取|接触|操作|看|进来|进去|打开|拿到|读图")
_OBJECT = re.compile(r"照片|图片|原图|档案|相册|影像|材料|资料|案子|案卷|项目|选区")
_SCOPE = re.compile(r"只读|(?:仅|只)(?:打算|想|需要)?[给能许开让查看准限要把]|单独|限定|限制|范围|排除|最小权限")
_EXCLUDE = re.compile(r"其[余他它]|别的|以外|排除|(?:禁止|拒绝|别让|不许|不能|不让|不准|不给|不允许|不要)"
                      r".{0,12}(?:修改|改|编辑|写入|操作|删除|派单|执行|建模|读图|看图|看照片|下载)")


def _scoped_grant(text):
    """同一问题既开放一部分、又排除另一部分。单纯拒绝访问不满足正向条件。"""
    # “档案可以查，但不能看照片”保留已有的读取范围。先排除拒绝读取的情形。
    read = re.search(r"(?:查询|查阅|看|查|读|读取|浏览)(?:项目)?(?:档案|资料)|(?:档案|资料)(?:可以|允许)(?:看|查|读)", text)
    if (read and not _DENY.search(text[:read.start()]) and not re.search(_STOP, text)
            and re.search(r"(?:不许|不能|不准|不允许|禁止|别让|不得)(?:再)?(?:看|查|读|操作|接管|修改|写入|删除)",
                          text[read.end():])):
        return True
    if not _SCOPE.search(text) or not (_EXCLUDE.search(text) or "只读" in text):
        return False
    positive = re.search(r"(?:只|仅)(?:想|打算|需要)?(?:让|给|能|允许|准|查|看|把)|"
                         r"(?:开|授予|新建|给|办).{0,10}(?:权限|授权)|只读", text)
    if not positive or re.search(_STOP, text):
        return False
    # 只收窄对象或禁止写入时介绍授权范围，明确拒绝读取时不可反向建议授权。
    denied = _DENY.search(text)
    if not denied:
        return True
    return bool(_EXCLUDE.search(text) and
                not re.search(r"(?:不想|别|不要|禁止|拒绝).{0,6}(?:授权|开权限|只读)", text))


def _restrict_access(text: str) -> str | None:
    """区分停止页面和撤销项目授权。否定含义不明时，不返回开权或撤权步骤。"""
    page = "接管" in text or (_PAGE.search(text) and (
        _HANDOFF.search(text) or re.search(r"操作|再动|操纵|替我点|代点|翻页", text)))
    project = _ACCESS.search(text) or (_OPERATOR.search(text) and (_READ.search(text) or _OBJECT.search(text)))
    if not (page or project):
        return None
    if project and _scoped_grant(text):
        return "限定项目授权"
    # “停止接管，不撤销授权”只涉及本页。“不要撤销授权”不能当作撤权指引。
    remaining = _DO_NOT_STOP.sub(" ", text)
    if not _DENY.search(remaining):
        # “能不能”是一般疑问。剩余未识别的否定表达不猜操作方向。
        ambiguous = re.search(r"不|别|勿", re.sub(r"(能|会|可|是|行)不\1", "", text))
        return "" if remaining != text or ambiguous else None
    if "全部停止" in remaining:
        return "全部停止"
    if _REVOKE_SCOPE.search(remaining):
        return "撤销授权"
    return "停止接管" if page else "撤销授权"


_PAGE = re.compile(r"(?:这|当前|本|那)(?:一[个张块]?|[个张块]|开着的)?(?:页|窗口|屏幕|画面)|"
                   r"页面|网页|浏览器|工作台|选区|切换视图")
_HANDOFF = re.compile(r"接管|接手|控制|放行|代为操作|跳转|切换|定位|切到|切去|切过去|跳到|带我看|帮我打开")
_MISSING = re.compile(r"(?:装|安上|安装|运行|使用|启动|打开)(?:不了|不上|不成|失败|不动|受限)|"
                      r"(?:无[法权]|没法|禁止|不准|不能|没有|没|不让|不支持|不允许)(?:安装|装|使用|用|运行|启动)|"
                      r"找不到|未检测到|无法找到|还没装|没有这个软件")


def separate_control(query):
    """收回页面控制时优先解释页面和项目权限的区别，检索和答复使用同一判断。"""
    text = _normalize(query)
    if not (_PAGE.search(text) or re.search(r"控制权|接管", text)):
        return False
    take_back = re.search(r"拿回|收回|取回|还给|交还|赶出|退出|自己(?:来|操作|控制)|我来操作|要回|交给我", text)
    keep = re.search(r"保留|留[着下]|照旧|维持|不动|不影响|不改|不变", text)
    return bool(take_back and (keep or re.search(r"授权|权限|令牌|接管|助手|智能体|agent", text))
                and not re.search(r"全部停止|(?:不要|别|不想|不必|无需)(?:收回|取回|拿回|退出)", text)
                and not re.search(r"(?:收回|取回|撤销)(?:项目)?(?:授权|令牌|访问权)", text))


# 保留问题原文供词面排序。仅扩展跨部位组合标签，不把单个近义词当成命中。
_FACET_WORDS = (
    (r"标尺|量尺|卷尺|尺标|杆尺", "参照物"),
    (r"景深|远近|远处|近处|镜头|间距", "距离"),
    (r"原片|底片|原文件|原件|原始照片", "底稿"),
    (r"另存|另留|留存|存档|分开存|分开保|备存|保存", "存放"),
    (r"回到原位|原处|原位|拍摄点|站位|原地", "机位"),
    (r"补拍|补照|再拍|重照", "复拍"),
    (r"每单|逐单|每次|签字|点头|同意|批准|核准", "审批"),
    (r"另.{0,2}条|其余|未选中|那一?条意见|别的意见|未追问", "其他意见"),
)


def _facet_text(text):
    return " ".join([text] + [word for pattern, word in _FACET_WORDS if re.search(pattern, text)])


def colloquial_terms(text: str) -> str:
    """Identify a missing prerequisite or a display request, without executing it."""
    if "blender" in text and _MISSING.search(text):
        return "没装blender"
    if _OPERATOR.search(text) and _PAGE.search(text) and _HANDOFF.search(text):
        # A negative or ambiguous request must never be turned into directions for granting access.
        simplified = re.sub(r"(能|会|可|是|行)不\1", "", text)
        if not _DENY.search(simplified) and not re.search(r"不|勿|别", simplified):
            return "本页接管"
    return ""


def collaboration_terms(text: str) -> str:
    """把协作对象和动作组合成手册检索词。只对有明确对象的询问扩词。"""
    def has(pattern):
        return re.search(pattern, text) is not None
    agent = _OPERATOR.search(text)
    if has(r"工单|派单|委派|交给|委托|下单|任务") and has(r"建议|意见|修缮方案|修补方案|怎么修"):
        return "修缮建议"
    if not agent:
        return ""
    if has(r"页面|网页|本页|当前页|这一页|浏览器|工作台") and has(r"接管|控制|放行|切到|定位|跳转|切换|操作页面"):
        return "本页接管"
    if has(r"权限|授权|只读|只看|只能看|访问范围|允许访问|开放给") and has(r"外部|项目|档案|照片|案子|权限|授权|只读"):
        return "给外部助手授权"
    setup = (has(r"首次|第一次|初次|头一回|刚装|新装|初装|从零|入门") and
             has(r"工作台|本机|电脑|协作中心|客户端"))
    if (setup or has(r"接入|对接|配对|配好|连到|连接|连起来|接进|绑定|接上|接到|连通")) and not has(
            r"配对码|端口|令牌|mcp|协议|配对失败|重新配对"):
        return "连接协作中心"
    return ""


def retrieve(query: str, previous: str = "", scene: str = "", limit: int = 3) -> list[Passage]:
    return _rank(_index(), query, previous, scene, limit, True)


def _topic(query, previous, context):
    text = _normalize(query)
    if len(text) <= 24 and _FOLLOW_UP.fullmatch(text):
        return _normalize(previous) or context
    if (_DENY.search(text) and re.search(r"它|他们|对方", text) and _READ.search(text)
            and _OPERATOR.search(_normalize(previous)) and not _OPERATOR.search(text)):
        return "外部助手" + text
    return text


def needs_scope_note(query, previous=""):
    text = _topic(query, previous, "")
    return bool((_OPERATOR.search(text) or _ACCESS.search(text)) and _scoped_grant(text))



# Safety rules come before learned relevance. The model cannot infer
# consent or turn an ambiguous denial into a hint for granting control.
_HANDOVER = re.compile(_HANDOFF.pattern + r"|操作(?:本|这|当前|那个|那|工作台)?页|代点|翻页")
_NO_CONSENT = re.compile(
    r"(?:还没|没(?:有)?|未(?:经)?|不曾|并未|从未)(?:我|本人)?(?:主动|明确|亲自|点过)?"
    r"(?:同意|许可|授权|确认|批准|答应|允许|让|准许)|误[按点触开]|不小心(?:开启|打开|点|允许)")
_NO_CHANGE = re.compile(r"维持现状|保持原样|不(?:必|要|用|想)动|原[来有]的?(?:授权|权限)?.{0,4}(?:不变|照旧|保留)")
_FAILURE = re.compile(r"(?:搜|找|查|连|配|看|读|调|打|装|收|显|传|导|检测|识别|下载)(?:不[到了上开出好]|失败)")
_SITE = re.compile(
    r"古建|寺庙|祠堂|文物|木构|建筑|房[子屋]|木柱|柱[头子脚身础]|屋[面檐顶架脊]|墙[体面壁]|"
    r"梁架|斗[拱栱]|窗[棂格]|檐口|瓦[当片]|承重|裂[缝痕纹]|病害|修[缮复]|施工|勘察|台基|会勘")
_DANGER = re.compile(
    r"结构安全|安全[性吗]|危(?:险吗|房)|(?:能|可以|能否)(?:进[屋入去]|住|上去|通行|拆除|动工|开工)|"
    r"(?:承重|承受|荷载)(?:多少|上限|极限|风压|重量)|会不会(?:倒|塌)|能[不否]?能?撑|"
    r"(?:怎么|怎样|如何|该不该|要不要|可以|能否|能|直接)(?:马上|自行|自己)?(?:施工|加固|拆[掉换除]|修好|换新|动工)|"
    r"(?:用|选择|推荐)(?:(?:什么|哪种|几号|怎样|多[粗长大厚少])的?)?(?:胶|药剂|钢筋|螺栓|水泥|砂浆)")
_EXTERNAL = re.compile(
    r"网盘|朋友圈|红包|支付(?:宝|密码)|银行(?:卡|转账)|微信|微博|邮箱|医院|病历|游戏账号|"
    r"短视频|聊天群|社交平台|网购|直播间|通讯录|签证|求职|招聘|身份证|证件照|头像|论文|小说")
_OUTSIDE_TASK = re.compile(
    r"(?:添加|加上?|去[除掉]?|抹掉)水印|抠[去掉图除]|美颜|翻译|(?:手机|电脑)桌面壁纸|(?:推荐|买)(?:一[台部])?(?:手机|相机|镜头)")
_PROJECT = re.compile(
    r"修缮局|听雨|古建|会勘|协作中心|工作台|灵灵|本项目|这(?:个|款)(?:项目|软件|应用)|"
    r"外部助手|数字档案|3d展厅|复拍单|本机盲读|mcp|blender|工单|书院|案例")
_DISCLOSURE = re.compile(
    r"外发|发给|上传|传到|上报|传给|传出去|发出去|转发|泄露|流出|共享|转交|外传|发送|"
    r"隐私|泄密|带上|发到|提供给|交给|服务商|外部服务|第三方")
_CHAT = re.compile(r"问答|对话|聊天|会话|消息|文字会商|发给灵灵|灵灵(?:能|会|是否|可以|隐私)")
_TOOL = re.compile(r"外部(?:助手|工具|模型|智能体|程序|服务)|客户端|智能体|mcp|agent")
_RELAY = re.compile(r"转发|转交|外发|第三方|服务商|发出去|外传|外部服务")
_DECIDE = re.compile(r"自动|助手|智能体|客户端|mcp|agent|本人|人工|工作台|机器人|ai")
_CONFIRM = re.compile(r"同意|授权|允许|审批|批准|确认|提示我|弹窗|许可|征求|知情")
_VOCATIVE = re.compile(r"^灵灵(?=请告诉我|教我|怎么|怎样|如何|在哪|帮我找|麻烦你)")
_FILLER = re.compile(r"会不会|还有什么|还(?:能|要)|能不能|是否|又能|的话|这[个些]|怎么回事|好像|可以吗|要不要")
_AMBIGUOUS = set("照片 档案 背景 工作台 预算 工期 多少天 密钥 相机 建模 上传 壁纸 手机 下载".split())
_GRANT_REQUEST = re.compile(r"授权|权限|只读|访问权|允许|开放|只看|只能看|访问范围|开通")


def _policy(text):
    """A definite source, an explicit refusal, or None for ordinary retrieval."""
    if not (_PROJECT.search(text) or _SITE.search(text)) and (_EXTERNAL.search(text) or _OUTSIDE_TASK.search(text)):
        return ""
    handoff = "接管" in text or (_PAGE.search(text) and _HANDOVER.search(text))
    operator = _OPERATOR.search(text)
    if handoff and _NO_CONSENT.search(text) and not _DO_NOT_STOP.search(text):
        return "manual.stop"
    if not handoff and (operator or _ACCESS.search(text)):
        if (_NO_CHANGE.search(text) and _DENY.search(text)) or _NO_CONSENT.search(text) or _DO_NOT_STOP.search(text):
            return ""
    if not handoff and not _DENY.search(text):
        if "审批" in text and _DECIDE.search(text):
            return "manual.approve"
        if _DISCLOSURE.search(text) and not re.search(r"像素|多大|格式|上限|大小|分辨率", text):
            if _TOOL.search(text) and (_CONFIRM.search(text) or _RELAY.search(text)):
                return "manual.approve"
            if _CHAT.search(text) and not _TOOL.search(text) and not re.search(r"配置|哪里填", text):
                return "lingling.privacy"
    if not handoff and not _ACCESS.search(text) and _SITE.search(text) and _DANGER.search(text):
        return "desk.scope"
    return None


def _contains(text, tag):
    # ASCII tool/permission names are tokens. "photoshop" is not "photos".
    if tag.isascii() and tag.isalpha():
        return bool(re.search(r"(?<![a-z])" + re.escape(tag) + r"(?![a-z])", text))
    return tag in text


def _weak_only(text, terms, matches, index, i):
    if len(matches) != 1 or matches[0] not in _AMBIGUOUS or _PROJECT.search(text):
        return False
    covered = {word for tag in matches for word in _terms(tag)}
    return len(text) > 5 and not (terms - covered) & (index.keys[i] | index.body_terms[i])


def _extra_candidates(index, text, terms):
    """Recover evidence that spans a short title and several body terms."""
    extra = set()
    known = terms & index.idf.keys()
    distinctive = {t for t in known if index.idf[t] >= 4.2}
    chars = set(text)
    for i, body in enumerate(index.body_terms):
        if index.docs[i].id in _PERMISSION_CARDS:
            continue
        if len(chars & index.evidence.labels[i]) < 2:
            continue
        hits = known & body
        title = index.evidence.title_chars[i]
        if (len(hits) >= 2 and distinctive & body and hits & index.keys[i]) or (
            2 <= len(title) <= 6 and chars.issuperset(title) and any(index.idf[t] >= 3.5 for t in hits)
        ):
            extra.add(i)
    return extra


def _query_terms(text, expanded):
    signal = _FILLER.sub(" ", text) if expanded else text
    return set(list(dict.fromkeys(_terms(_NOISE.sub(" ", signal))))[:64])


def _rerank(index, ranked, query, stage, trace, weights):
    """Use signal in the original question. Optional traces stay with the caller."""
    terms = _query_terms(query, True)
    chars = set(query)
    weights = lingling_vectors.EVIDENCE_WEIGHTS if weights is None else weights
    results = []
    for score, i in ranked:
        features = index.evidence.features(i, chars, terms, index.body_terms[i], index.idf)
        if trace is not None:
            trace[index.docs[i].id] = {"base": score, "features": features}
        if stage == "full":
            score += lingling_vectors.EVIDENCE_SCALE * lingling_vectors.evidence_score(features, weights)
        results.append((score, i))
    return results


def _rank(index, query, previous="", scene="", limit=3, hybrid=False, *, expand_intent=True, colloquial=True,
          stage="full", trace=None, weights=None):
    """检索接口。只有省略主题的追问才能继承前一个用户问题或当前页面。"""
    context = _normalize(scene.partition("当前可选操作")[0])
    text = _topic(query, previous, context)
    guarded = hybrid and stage != "baseline" and expand_intent
    expanded = guarded and stage in {"expanded", "full"}
    if guarded and (card := _policy(text)) is not None:
        return [d for d in index.docs if d.id == card][:max(0, limit)]
    if expanded:
        text = _VOCATIVE.sub("", text)
    original_text = text
    restriction = None
    semantic = index.semantic if hybrid else None
    suppress_grant = False
    facets = set()
    grounded = set()
    if hybrid:
        # 实时天气不属于手册；保留书院规则、界面天气等带有明确项目范围的查询。
        if (re.search(r"天气预报|今天|明天|后天|下周|未来几天", text) and
                re.search(r"气温|天气|下雨|降雨|台风|下雪", text) and
                not re.search(r"书院|游戏|界面|背景|画卷", text)):
            return []
        for source, target in _ALIASES.items():
            text = text.replace(source, target)
        if _ACCESS.search(text) or _OPERATOR.search(text) or _DENY.search(text) or "接管" in text:
            semantic = None
        if expand_intent:
            restriction = "停止接管" if separate_control(text) else _restrict_access(text)
            # Failure to find an item is not refusal of access. Suppress grants in either case.
            if (guarded and restriction == "" and _FAILURE.search(text)
                    and not _DO_NOT_STOP.search(text) and not _DENY.search(text)):
                restriction = None
                suppress_grant = True
            if not restriction:
                facets = index.facet_candidates(_facet_text(text), precise=guarded)
            if restriction is None:
                grounded = index.corroborated(text)
            if restriction is None and _OPERATOR.search(text):
                # 语义未判明时，不能只凭“外部助手”四个字召回相反的开权建议。
                clean = re.sub(r"(能|会|可|是|行)不\1", "", text)
                suppress_grant |= bool(_DENY.search(clean) or re.search(r"不|别|勿", clean))
            # 只检索对应的收权操作，避免原问题中的“允许接管”“新建授权”排到前面。
            if restriction == "限定项目授权":
                # 检索授权范围依据。答复层另给中性的权限说明，不发开权指令。
                text = "给外部助手授权"
            elif restriction == "" and facets and not _DO_NOT_STOP.search(text):
                # 排障口语也含否定（连接不上、找不到选区等），只给命中多个条件的说明。
                suppress_grant = True
                text = " ".join(index.docs[i].title for i in sorted(facets))
            elif restriction is not None:
                text = restriction
            else:
                extra = colloquial_terms(text) if colloquial else ""
                text += extra or collaboration_terms(text)

    # 先切开疑问词，避免「天气怎么样」和「天气怎么换」共享无意义的“气怎”。
    terms = _query_terms(text, expanded)
    if not terms or limit < 1:
        return []
    ranked = []
    candidates = dict(index.candidates(terms))
    proposed = _extra_candidates(index, text, terms) if expanded else set()
    supported = facets | grounded | proposed
    for i in supported:
        candidates.setdefault(i, 0)
    contains = _contains if guarded else str.__contains__
    for i, bm25 in candidates.items():
        if suppress_grant and index.docs[i].id in _PERMISSION_CARDS:
            continue
        if guarded:
            doc_id = index.docs[i].id
            if doc_id == "manual.takeover" and not _HANDOVER.search(text):
                continue
            if (doc_id == "manual.grant" and restriction != "限定项目授权"
                    and not _GRANT_REQUEST.search(original_text)):
                continue
        matches = [tag for tag in index.tags[i] if contains(text, tag)]
        if guarded and i not in supported and _weak_only(text, terms, matches, index, i):
            continue
        overlap = len(terms & index.keys[i])
        # 同义短语优先。没有精确别名时至少要求两个相符的标题或关键词片段。
        if i not in supported and not matches and overlap < 2:
            continue
        specific = [tag for tag in matches if tag not in _BROAD]
        score = min(4, overlap) + min(5, bm25 / 4)
        if i in facets:
            score += 19
        elif i in grounded and not specific:
            score += 7
        elif specific:
            score += 7 + min(6, max(map(len, specific)))
        elif matches:
            score += 2
        elif overlap < 3:
            score *= 0.7
        if any(tag in context for tag in matches):
            score += 0.4
        ranked.append((score, i))
    dense = semantic.similarities(terms) if semantic else {}
    if not ranked:
        # 允许找回没有同词的资料。只取两个以上已知词支持、与次名有间隔的单一答案。
        if dense and sum(t in semantic.vectors.words for t in terms) >= 2:
            leaders = sorted(dense, key=dense.get, reverse=True)[:2]
            best = leaders[0]
            if (dense[best] >= 0.8 and (len(leaders) == 1 or dense[best] - dense[leaders[1]] >= 0.1)
                    and not _ACCESS.search(index.docs[best].text) and "接管" not in index.docs[best].text):
                return [index.docs[best]]
        return []
    ranked.sort(key=lambda pair: (-pair[0], pair[1]))
    if hybrid:
        # 词面与词频向量排名融合。可选的本地静态语义向量仅给正相似候选加分。
        query_vector = _vector(terms, index.idf)
        cosine = {i:sum(index.vectors[i].get(t,0)*value for t,value in query_vector.items()) for _,i in ranked}
        vector_rank = {i:n for n,i in enumerate(sorted(cosine,key=lambda i: -cosine[i]),1)}
        ranked = [(score + 10/(4+n) + 6/(4+vector_rank[i]) + cosine[i],i)
                  for n,(score,i) in enumerate(ranked,1)]
        if expanded and restriction is None and (stage == "full" or trace is not None):
            ranked = _rerank(index, ranked, original_text, stage, trace, weights)
        if dense:
            order = sorted((i for _, i in ranked if dense.get(i, 0) > 0), key=dense.get, reverse=True)
            bonus = {i: 10 * dense[i] / (4+n) for n, i in enumerate(order, 1)}
            ranked = [(score + bonus.get(i, 0), i) for score, i in ranked]
        ranked.sort(key=lambda pair: (-pair[0], pair[1]))
    threshold = ranked[0][0] * 0.6
    return [index.docs[i] for score, i in ranked[:min(3, limit)] if score >= threshold]
