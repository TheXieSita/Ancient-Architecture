"""消解用户追问，核实具体对象和操作。对话只决定查什么，不参与证明。"""
from __future__ import annotations

from dataclasses import dataclass
import re

from . import answer_support, fact_requirements, grounded_answer as ground, handbook
from . import gallery_evidence, handbook_evidence, handbook_focus, handbook_support, lingling_phrase, semantic_support
from . import workbench_reference as ref


_GALLERY = {"听雨轩", "灰瓦屋"}
_VIEWER = re.compile(r"展厅|模型查看器|三维视角|当前视角|视角.{0,6}(?:图|参数)|模型截图|快速截图|截图与导出|建筑视角")
_RESET = re.compile(r"另问|换个(?:话题|问题)|改问|不谈|先不说|无关|顺便问")
_FOLLOW = re.compile(r"^(?:那|这|它|其|该|刚才|接着|上述|前面|如果|要是|还|又|也)|呢[?。!]*$")
_ONLY_NAME = re.compile(r"(?:那|这|如果|改成|再?换[成到回]|切到|选|再看|在|看|呢|吗|的|也|一样|的话|怎么样|如何|[?。!,]){0,12}")
_MODEL = re.compile(r"模型|这个建筑|这[座栋幢]|^(?:那)?它|原型|展厅|观察点|热点|揭顶|分层|精度|定位构件")
_OTHER = re.compile(r"设置页|灵灵|助手|天气|数字档案|会勘报告|旧照|上传|复拍单|聊天|对话|观察卡|补拍|复拍|建模任务")
_SWITCH = re.compile(r"(?:那|换成|换到|改成)(?!它|这个|这座).{1,12}呢[?。!]*")
_UNNAMED = re.compile(r"(?:其[余他]|另[外一]?|别的|剩下的)(?:[一两]?[座个幢栋])?(?:建筑|模型|房子|古建|示例|展品)")

# 同一项操作可以用几种说法，交给正文核对其余限制。
_IMAGE = re.compile(r"截图|截屏|截.{0,4}图|视角.{0,5}(?:图|照片)|(?:保存|导出|下载).{0,5}(?:画面|图片)|透明(?:背景|底色)|背景透明")
_PARAMETERS = re.compile(r"(?:视角|机位|镜头)参数")
_FORMAT = re.compile(r"格式|文件类型|后缀|扩展名|文件名|png|jpe?g|底色|透明")
_RECEIPT = re.compile(r"复拍(?:单|记录|回执)|交接副本|无图json|核对页|接收页|核对记录|现场.{0,8}(?:勾|编号|回传)|"
                      r"有编号.{0,3}未勾|勾选.{0,12}(?:回执|已拍)|已拍.{0,12}勾选")
_CORRECT = re.compile(r"漏[填勾记选]|[勾填选]错|忘.{0,4}[勾填]|缺编号|未勾|没勾|补[勾填记选]|修改|编辑|"
                      r"改[了完好动正错]|改.{0,4}(?:勾选|编号|记录|备注)|更正")
_CARD = re.compile(r"观察卡|已清除的卡|清除此卡|局部观察的?卡")
_VISIBILITY = re.compile(r"删|清除|清掉|清空|收起|隐藏|不见|没了|找不到|恢复|还原|撤[销回]|找回|重现|移除")
_PHOTO = re.compile(r"照[片相]|图片|相片|原片|两[张幅]图|拍[摄照过了的]|补[图拍照]|复拍|重拍|前图|新图|角度|机位")
_ALIGN = re.compile(r"找位|试填(?:参考位|候选)|两张原片校准|展开比对")
_POSITION = re.compile(r"同一(?:个|个的)?(?:处|块|部位|位置|地方|地点|构件|区域)|同处|是不是一处|"
                       r"位置.{0,3}(?:一致|相同|对上)|对齐|对应.{0,4}(?:位置|部位|选区)|"
                       r"(?:原来|之前|相同|对应)的?(?:位置|部位|地方)|重新定位|找位|校准|试填")
_MERGE = re.compile(r"合并|并[入进到]|更新判断|没[法有]?确认|无法确认|不确定|拿不准|分不清|对不上")
_ORIGIN = re.compile(r"原型|取材|取意|仿照|来源|怎么来的|原物|照哪.{0,10}照片|对应.{0,6}(?:实物|建筑|古建|房|屋|原址)|"
                     r"(?:真[实的]|现实|实拍|实景|实物|实地).{0,5}(?:建筑|房|原型|还原|重建)|"
                     r"(?:照片|实拍|测绘).{0,5}(?:建模|还原|复原|重建|生成)|原创|虚构|图生3d")
_FROM_PHOTO = re.compile(r"((?:照片|实拍|原片|测绘).{0,4})(?:还原|复原|重建)")
_RESTORE = re.compile(r"恢复|找回|还原|撤销|撤回")
_ORIGINAL = re.compile(r"原图|原片|照片")
_DELETED_MEDIA = re.compile(r"删(?:了|掉|除|的|过|错|被){0,4}(?:原图|原片|照片)|(?:原图|原片|照片)(?:被|遭|误){1,3}删")
_MEDIA_PROOF = re.compile(r"(?:恢复|找回|还原)(?:已|被|误|删|除|掉|的){0,6}(?:原图|原片|照片)(?!编号|记录)")
_SITE_USE = re.compile(r"施工依据|直接施工|指导施工|开工|下料|安全鉴定|结构安全")
_VERSIONS = re.compile(r"版本|几版|在哪|如何看|怎么(?:看|切换|打开)|入口|介绍|是什么(?:模型)?[?。!]*$|什么模型")
_HOTSPOT = re.compile(r"观察点|热点|标注点|交互点|构件点|可点.{0,4}构件")
_CONTROL = re.compile(r"分层|揭顶|拆顶|结构分解|独看斗拱|定位构件|精度")
_SHARED = re.compile(r"截图|视角|下载|导出|glb|透明背景|底色")
_NUMBER = r"[0-9零一二三四五六七八九十百千万两]+"
_QUANTITY = re.compile(rf"多少|数目|数量|总数|(?:观察点|热点|标注点)数|(?:几|(?<!第){_NUMBER})[个根座条件架扇组处排块片道层间]")
_MEASURE = re.compile(r"多[高宽深厚粗长]|几根|几层|几排|几片|几扇|几条|几间")

# 量词必须修饰对应构件。“12 个观察点”与“12 根柱子”互不作证。
_PARTS = (
    (r"立柱|木柱|圆柱|柱子|柱(?![础脚头身])", "根排个"),
    (r"柱础|石础", "座个块"),
    (r"斗拱|铺作", "个组处朵攒"),
    (r"梁架|横梁|木梁|梁", "根架道条"),
    (r"屋脊|正脊|垂脊|戗脊", "条道"),
    (r"檩条?|椽子?", "根条"),
    (r"窗户?|门扇?|隔扇", "扇道个"),
    (r"瓦片?|瓦当", "块片个"),
)


def _part_patterns(noun, units):
    # “拍一根立柱”里的数量修饰拍摄范围。“立柱多少钱”问的是费用。
    item = rf"[{units}][的红朱漆木石大小色]{{0,4}}(?:{noun})"
    predicate = r"(?:有|共|为|是|合计|一共|总共|用了|使用|需要|各){0,3}"
    ask = (rf"(?:几|多少){item}|多少(?:{noun})|{_NUMBER}{item}(?:吗|吧|对吗|对不对)|"
           rf"(?:共|有|用了|是){_NUMBER}{item}[?。!]*$|"
           rf"(?:{noun}){predicate}(?:几[{units}]|多少(?=[{units}呢啊?。!,]|$)|数量|数目|总数|[{units}]数)")
    proof = rf"{_NUMBER}{item}|(?:{noun}){predicate}{_NUMBER}[{units}]"
    return re.compile(ask), re.compile(proof)


_COUNTS = tuple(_part_patterns(*part) for part in _PARTS)
_TARGETS = (("camera", _PARAMETERS), ("capture", _IMAGE), ("card", _CARD), ("receipt", _RECEIPT),
            ("alignment", _ALIGN), ("photo", _PHOTO), ("points", _HOTSPOT), ("versions", re.compile("版本")))


@dataclass(frozen=True)
class Focus:
    question: str = ""
    owners: frozenset[str] = frozenset()
    target: str = ""
    gallery: bool = False


def _without_names(text):
    for _, pattern in ground.SUBJECTS:
        text = pattern.sub("", text)
    return text


def _resolve(questions, scene):
    """只继承缺失的对象，只有单独换对象时才继承属性。遇到歧义或换题不回溯。"""
    frame = Focus()
    for raw in questions[-3:]:
        if len(raw) > 200 or _RESET.search(raw) or _OTHER.search(raw):
            frame = Focus()
        if len(raw) > 200:
            continue
        q = ground.normal(raw)
        names = frozenset(ground.owners(q))
        if (len(names) == len(frame.owners) == 1 and _ONLY_NAME.fullmatch(_without_names(q))
                and not handbook_focus._risk(frame.question)):
            q = next(iter(names)) + _without_names(frame.question)
        target = next((key for key, pattern in _TARGETS if pattern.search(q)), "")
        if (frame.gallery or _VIEWER.search(q) or names & _GALLERY) and re.search(r"存参数|参数文件|导出参数|参数.{0,10}曝光", q):
            target = "camera"
        elif "灰瓦屋" in (names or frame.owners) and re.search(r"几版|同一机位|版本切换|示例版本", q):
            target = "versions"
        elif "听雨轩" in (names or frame.owners) and "定位构件" in q:
            target = "points"
        detail = bool(_FOLLOW.search(q) or _FORMAT.search(q) or _ORIGIN.search(q) or
                      _QUANTITY.search(q) or _HOTSPOT.search(q) or _CONTROL.search(q)
                      or target == "versions" and re.search(r"几版|窄屏|小屏", q))
        if not names:
            if (detail or target and target == frame.target) and (target not in {"receipt", "card", "photo", "alignment"}
                                                                   or _ORIGIN.search(q)):
                names = frame.owners
            if frame.target == "card" and re.search(r"(?:原图|档案|原片).{0,5}(?:还在|保留|删)", q):
                target = "card"
            elif frame.target == "receipt" and _CORRECT.search(q):
                target = "receipt"
            elif not target and (detail or _VISIBILITY.search(q) or _POSITION.search(q)):
                target = frame.target
        if target == "photo" and _POSITION.search(q):
            target = "alignment"
        gallery = bool(_VIEWER.search(q) or names & _GALLERY or
                       frame.gallery and target in {"camera", "capture"})
        frame = Focus(q, names, target, gallery)
    # 场景仅消解当前查看器指代。忽略命令列表、屏幕数值及助手上一轮的说法。
    if not frame.owners and re.match(r"^(?:三维展厅|听雨轩|灰瓦屋)(?:\s*·|$)", scene):
        names = (frozenset(ground.owners(scene.split("·", 1)[0]))
                 if _MODEL.search(frame.question) and not _OTHER.search(frame.question) else frozenset())
        return Focus(frame.question, names, frame.target, True)
    return frame


def _checked(q, card):
    """新引文也须通过原有的正文、单位、动作及额外条件校验。"""
    if (card and handbook_support.allow(q, "", card) and ground.investigate(q, "", card.text).allowed
            and not fact_requirements.missing(q, card.text) and not handbook_focus.missing(q, "", card.text)
            and not semantic_support.missing(q, ground.normal(card.text))):
        return [card]
    return []


def _resolve_card(questions, scene, cards):
    query = questions[-1]
    current = cards[0].id if cards else ""
    if len(query) > 200 or fact_requirements.protected(query, current):
        return cards
    frame = _resolve(questions, scene)
    q, names, target = frame.question, frame.owners, frame.target
    owner = next(iter(names)) if len(names) == 1 else ""
    body = ground.relevant_text(ground.normal(cards[0].text), owner) if cards else ""
    # “按照片还原”询问建模输入，不等于恢复已删除的照片或历史重建年代。
    if owner in _GALLERY:
        q = _FROM_PHOTO.sub(r"\1建模", q)
    if _SITE_USE.search(q) and (frame.gallery or current.startswith("hall.")) and not answer_support._ACCESS.search(q):
        return [handbook.intent_index().docs["desk.scope"]]
    if frame.gallery and not handbook_focus._risk(q) and not answer_support._UNRELATED.search(q):
        measured = gallery_evidence.match(q, names)
        if measured is not None:
            return measured
    if _RESTORE.search(q) and _ORIGINAL.search(q) and "删" in q and (target != "card" or _DELETED_MEDIA.search(q)):
        # “按照片编号检索，恢复记录”不能用来承诺能找回照片文件。
        return cards if _MEDIA_PROOF.search(body) else []
    relation = _without_names(q)
    for ask, proof in _COUNTS:
        if ask.search(relation) and (len(names) > 1 or not proof.search(body)):
            return []

    # 撤销一次卡片清除与收回访问权是两件事。保护分支始终优先。
    risk_text = q.replace("撤销", "") if target == "card" and _VISIBILITY.search(q) else q
    if (handbook_focus._risk(risk_text) or answer_support._UNRELATED.search(q)
            or handbook._UNRELATED.search(q) or lingling_phrase._FOREIGN.search(q)):
        return cards
    # History may identify the subject of a follow-up. Only the new question
    # can request a property. Never consult earlier answers as evidence.
    previous = ground.normal(questions[-2]) if len(questions) > 1 and len(questions[-2]) <= 200 else ""
    if _RESET.search(q) or ground.owners(q) - ground.owners(previous):
        previous = ""
    if owner == "听雨书院" or current.startswith("tingyu."):
        action = handbook_evidence.referenced_action(q, previous)
        if action and not answer_support._LIVE.search(q) and not answer_support._PHYSICAL.search(q):
            return _checked(q, action)
    if not names and not current.startswith("gallery."):
        match = handbook_evidence.candidate(q, previous)
        if match and match.id != current:
            verified = _checked(q, match)
            if verified:
                return verified
    if target == "card" and (_VISIBILITY.search(q) or re.search(r"还在|保留", q)):
        if names or re.search(r"重新创建|重建|备份|同步|批量恢复", q):
            return []
        return _checked(q, ref.CARDS)
    if target == "receipt" and _CORRECT.search(q):
        if re.search(r"改.{0,4}(?:选区|任务|版号)|合并|上传", q):
            return cards
        return _checked(q, ref.RECEIPT)
    if (target == "alignment" and (_ALIGN.search(q) or _POSITION.search(q)
                                   or re.search(r"提交|重画|确认|改框", q)) and not _MERGE.search(q)):
        return _checked(q, ref.MATCH)
    if frame.gallery and target == "camera":
        return _checked(q, ref.CAMERA)
    if frame.gallery and target == "capture" and _FORMAT.search(q):
        return _checked(q, ref.CAPTURE)
    if target in {"points", "versions"} and not ground.owners(q) and _UNNAMED.search(q):
        return []
    if (current == "hall.tour" and _SWITCH.fullmatch(q) and not ground.owners(q)
            and not (_MODEL.search(q) or _QUANTITY.search(q) or _ORIGIN.search(q) or _CONTROL.search(q))):
        return []
    if len(names) > 1:
        if _QUANTITY.search(q) and _HOTSPOT.search(q):
            return []
        if names == _GALLERY and (re.search(r"区别|差[异别]|不同|对比|一样|哪个|分别|共同", q)
                                  or _CONTROL.search(q) or _SHARED.search(q)):
            return _checked(q, ref.EXHIBITS)
        if names == {"灰瓦屋", "祈年殿"} and re.search(r"对应|原型|是不是|就是|重建|复原|关系|关联", q):
            return _checked(q, ref.HOUSE_SOURCE)
        return cards
    if owner in _GALLERY and _MEASURE.search(q) and not re.search(rf"{_NUMBER}(?:[根层排片扇条间]|[厘毫]?米)", body):
        return []
    if owner and target == "points" and _QUANTITY.search(q):
        # 不能拿同一引文里另一个模型的数量作答。仅在主体对应的句子内找数量。
        _, evidence, _ = ground.GROUPS["quantities"][0]
        matches = [d for d in handbook.intent_index().docs.values()
                   if evidence.search(ground.relevant_text(ground.normal(d.text), owner))]
        return _checked(q, matches[0]) if len(matches) == 1 else []
    if owner in _GALLERY and _ORIGIN.search(q):
        return _checked(q, ref.HOUSE_SOURCE if owner == "灰瓦屋" else ref.HALL_SOURCE)
    if (owner == "听雨轩" and (target == "points" or "定位" in q and "构件" in q)
            and re.search(r"哪些|哪几个|都有啥|都有什么|分别|列出|列举|都.{0,6}(?:选|定位)", q)):
        return _checked(q, ref.OBSERVATIONS)
    if owner == "灰瓦屋":
        if _HOTSPOT.search(q) or _CONTROL.search(q):
            return _checked(q, ref.HOUSE_CONTROLS)
        if _SHARED.search(q):
            return _checked(q, handbook.intent_index().docs.get("hall.export"))
        if target == "versions" or _VERSIONS.search(q) or _ONLY_NAME.fullmatch(relation):
            return _checked(q, ref.HOUSE_VERSIONS)
    if owner and current.startswith("hall.") and current != "hall.export" and owner != "听雨轩":
        return []
    return cards


def select(questions, scene, cards):
    # A follow-up about the consequences of stopping page control must not
    # direct the user to revoke an unrelated project grant.
    query = ground.normal(questions[-1])
    if (len(questions) > 1 and len(query) <= 100 and len(questions[-2]) <= 200
            and re.search(r"接管|页面控制|代为操作", questions[-2])
            and not re.search(r"全部停止|所有授权|撤销项目|撤掉项目|我想|帮我|请撤", query)
            and re.search(r"只(?:是)?(?:停[掉止]?|结束|关闭)(?:这|它|当前页|本页|接管)", query)
            and re.search(r"会|还保留|还有效|仍然", query)
            and re.search(r"项目(?:的)?(?:授权|权限|令牌)|访问权", query)):
        return [handbook.intent_index().docs["manual.stop"]]
    result = _resolve_card(questions, scene, cards)
    if not result or len(questions[-1]) > 200 or fact_requirements.protected(questions[-1], result[0].id):
        return result
    if handbook_evidence.missing(query, ground.normal(result[0].text)):
        return []
    return result
