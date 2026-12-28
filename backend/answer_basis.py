"""Grounding policy for the local handbook and the project's optional text chat.

Never turn a handbook miss into an action. Each successful branch returns existing
public passages. It does not compose or remember free-form answers. Retrieval-only
experiments can still be run on the unmodified upstream rankers.
"""
from __future__ import annotations

from functools import lru_cache
import re
from . import handbook
from . import lingling_knowledge as kb


# The cards describe operations, components and observation methods. Named sites
# and generic words such as “屋顶” do not substantiate travel, dates, prices or
# statements about a particular building. Patterns cover question types, not a
# list of sites, other programs, or responses to particular questions.
_VISIT = re.compile(
    r"门票|票价|价格表|全票|通票|联票|半价|打折|购票|景区|闭园|入园|开园|入场|"
    r"几点|营业|开门|开放时间|节假日|预约参观|大巴|地铁|车站|高铁|酒店|公交|"
    r"旅游|住宿|交通|参观路线|自驾|路费|怎么走|怎么去|游览|途经")
_HISTORY = re.compile(
    r"哪个?(?:一|几)?(?:年|朝|代|皇帝)|多少年(?:前|历史)|何时(?:建|修|造)|"
    r"(?:谁|何人).{0,6}(?:修建|编|著|颁|建|设计)|"
    r"(?:建造者|建于|始建|重建|作者|颁布者|皇帝|建成|朝代|园主|设计师)|"
    r"(?:多少|共几)(?:个|种|座|根|块|层|间).{0,4}(?:柱|斗[拱栱]|雕像|窗|塔|瓦|梁)")
_OTHER = re.compile(
    r"翻译|外语|怎么念|造句|作诗|写(?:一|个|首|段|篇|几)?(?:副|诗|对联|句|词|文案|故事|小说|首歌|散文|下联)|续写|怎么读音|排版|"
    r"参考文献|作业格式|国标格式|快捷键|按哪个键|自动目录|页码|动画制作|关键帧|"
    r"推荐.{0,12}(?:买|书|教材|品牌|设备|型号)|选购|选哪款|买哪|"
    r"相机参数|快门|单反|调白平衡|焦距|光圈|镜头型号|长焦镜头|"
    r"用什么软件|申请表|资格证|报名|官网|报考|上牌|报批|投票")
_DATE = re.compile(r"昨[日天]|[今明后]早|[今明后]天|最近几天|这两天|这周|下周|[周礼拜星期][一二三四五六日天]")
_WEATHER = re.compile(r"适合|出门|能去|出行|拍照|天气|冷暖|日出|日落|下雨|晴天|阴天|大风")
_COMPARE = re.compile(r"(?:区别|比较|有什么不同|差别|区分|分辨|辨别|怎么分)")
_PAIR = re.compile(r"[\u3400-\u9fff]{2,}(?:和|跟|还是|以及|与)[\u3400-\u9fff]{2,}")
_DEICTIC = re.compile(
    r"^(?:那|它|再|如果|要是|接着|后来|这[样个时候些]|他[们会]|她[们会]|"
    r"上[一回]|换成|然后|所以|其中|第[一二三两\d]|剩下|能从哪|刚才|带回来|照这么说)|"
    r"(?:刚才|那个|那张|原先|之前的|也会|能接着|也跟着|这个[位置角度])")
_USER_DATA = re.compile(r"隐私|透露|泄[漏露]|外传|发给|发出去|传走|外面|发过|外发|传给|上传|发到|看得到|自动附|发送|转发")
_CHAT = re.compile(r"灵灵|问答|问你|对话|聊天|文字服务|文字模型")
_VISUAL = re.compile(r"照片|图片|原图|选区|小图|裁[剪图]|备注|图像|相片|我.{0,6}内容")
_SENSITIVE = re.compile(r"授权|令牌|项目权限|配对|接管|访问权|撤销|取消|退出|助手|账号|审批|密钥|密码|凭据|mcp")
_STOP_PAGE = re.compile(r"(?:别|不要|不想|停止|不用|不让).{0,10}(?:再点|再动|操作|接管|控制|代点|切换).{0,7}(?:页|屏幕|窗口)")
_KEEP_ACCESS = re.compile(r"保留|留着|还(?:要|能|想)|仍然|继续|不要撤销")
_OPERATIONS = re.compile(r"教程|工作台|案例|章节|手册|会勘|选区|工单|展厅|书院|操作|设置|动效|意境|漫步|恢复|修缮局|预算|费用|工期|模型|密钥|例子|体验")
# Broader language for canonical facets already present in handbook titles. A
# compound needs evidence for BOTH the topic and the requested relation.
_FACETS = (
    (r"照片|相片|图片|原图|主图", r"发出去|发给|才传|开始传|什么时候传|哪一步.{0,6}传", "desk.upload"),
    (r"盲读|只看局部|只看选区", r"整[张幅图]|全图|备注|以前|之前|旧|外发|先看|历史", "manual.crop_read"),
    (r"照片|现场|拍摄|选区|拍照|刚框|对焦|曝光", r"拍糊|虚焦|合焦|拍摄质量|清晰度|偏[亮暗]|对照.{0,5}拍摄", "manual.capture_quality"),
    (r"框|选区|圈[得了进]|圈错|会勘|复核|补拍", r"原来.{0,7}框|错框|重新框|老框|旧框|改口|历史版本|为什么变|之前的判断|改小|改大", "desk.timeline"),
    (r"补图|复拍|补拍|对照[照片图]|重拍", r"剩下|另外.{0,3}条|其余|沿用|其他意见|没复核", "manual.carry"),
    (r"补图|复拍|补拍|照片|重拍", r"不确定.{0,7}(?:处|位置)|对不上|合并|并进|并入|分不出|辨不出", "manual.uncertain"),
    (r"照片|原图|会勘|圈[好出]|局部|原片|这块|选区", r"怎么圈|如何圈|圈好|再核|只[看核]局部|先.{0,4}存.{0,3}来|框选细节", "desk.crop"),
    (r"裁剪|裁过|处理过|压缩过|原片|原件|模糊处理|副本|编辑过", r"留底|留档|归档|存放|怎么留|保存|备份|保管", "manual.copy"),
    (r"本机|电脑|客户端|桌面版|windows", r"存在哪|存[放档]|保存位置|存东西|文件夹|目录在哪", "workshop.client"),
    (r"源码|基础服务|后端|启动服务|部署", r"协作中心|照片会勘|开[不没]了|怎么开|看不到", "workshop.stack"),
    (r"视角|角度|展厅|三维|3d", r"保存.{0,7}图|一张图|截[图屏]|导出图片", "hall.export"),
    (r"展厅|听雨轩|梁架|房梁", r"拿掉|掀[开掉]|挪[开掉]|揭[开掉]|屋顶.{0,3}藏|隐藏屋[顶面]", "hall.layers"),
    (r"书院|祈年殿", r"听雨轩.{0,14}(?:哪个|分不清|区别|分别|两个|一样)|书院.{0,8}展厅|听雨轩和听雨书院", "workshop.scenes"),
    (r"木构|木件|书院|保留修补", r"互斥|同时.{0,5}选|再.{0,5}替换|一起.{0,5}选|都[勾选]|两种方案", "tingyu.compare"),
    (r"祈年殿", r"五章|调查题|题卡|受控遮挡|教学档案|修复[图后]|案例", "case.qinian"),
    (r"老照片|改建|改造|后加|后期|遗存", r"拆[除掉的]|后来[加建]|存留|全部[去清]|不同[年时]|保留哪", "manual.layers"),
    (r"灵灵|问答|本地手册|项目手册", r"只[用查]|仅[用查]|怎么[查搜]|不联网|本地资料|禁用模型|自带的?资料|不[用问]外[部面]", "lingling.rag"),
    (r"建模|参数|尺寸", r"开间|宽度.{0,5}填|总宽", "manual.bays"),
    (r"(?:补配|新[做增的]|新构件|新件|补[进上]去|替换件)", r"(?:区别|辨[认识]|分清|看不出|一模一样|分不[出清])", "principle.k-12"),
)
_RELATIONS = tuple((re.compile(a), re.compile(b), key) for a, b, key in _FACETS)


@lru_cache(maxsize=1)
def _docs():
    return {card.id:card for card in kb._index().docs}


def _outside(text):
    if _VISIT.search(text) and not _OPERATIONS.search(text):
        return True
    if _HISTORY.search(text) or _OTHER.search(text):
        return True
    if _DATE.search(text) and _WEATHER.search(text) and not _OPERATIONS.search(text):
        return True
    if _COMPARE.search(text) and _PAIR.search(text):
        # A shared generic component in the question isn't evidence for both
        # compared designs. Unknown special terms need an explicit source.
        names = re.findall(r"[\u3400-\u9fff]{2}(?:式|装|法|型|制|彩画)", text)
        if len(names) >= 2 and any(not any(n in c.text+c.title+c.tags for c in _docs().values()) for n in names):
            return True
    return False


def _lookup(key):
    card = _docs().get(key)
    if not card:
        return []
    return [card]


def select(query, previous="", scene=""):
    base = handbook.search(query,previous,scene)
    raw = kb._normalize(query)
    prior = kb._normalize(previous)
    if not raw or len(raw) > 260:
        return base
    policy = kb._policy(raw)
    if policy == 'desk.scope' or kb.needs_scope_note(query, previous):
        return base
    if (_STOP_PAGE.search(raw) and _KEEP_ACCESS.search(raw) and
            re.search(r"档案|访问|资料|权限|授权", raw)):
        return _lookup('manual.stop')
    if (re.search(r"页面|标签页|浏览器|后台|窗口",raw) and re.search(r"接管",prior)
            and re.search(r"停|权限|停止|失效|授权|退出|保留",raw) and not policy):
        return _lookup('manual.stop')
    if (not policy and not _SENSITIVE.search(raw) and re.search(r"基础服务|后端|源码",raw)
            and re.search(r"协作中心|协作版|基础版",raw)):
        return _lookup('workshop.stack')
    if policy is not None or kb._restrict_access(raw) is not None:
        return base
    if (len(raw) <= 50 and _DEICTIC.search(raw) and re.search(r"权限|授权",prior)
            and kb._OPERATOR.search(prior) and not kb._DENY.search(prior+raw)
            and re.search(r"看|读|查看|调阅",raw) and _VISUAL.search(raw)
            and re.search(r"开哪|哪项|需要.{0,4}权|照片权限",raw)):
        return _lookup("manual.scope")
    if _outside(raw):
        return []
    follows = bool(prior and len(raw) <= 48 and _DEICTIC.search(raw) and
                   not _outside(prior) and not _SENSITIVE.search(raw+prior))
    text = prior+raw if follows else raw
    if (_CHAT.search(text) and _USER_DATA.search(text) and
            (_VISUAL.search(text) or re.search(r"手册|本机|本地|聊天|记录",text))
            and not _SENSITIVE.search(text)):
        return _lookup('lingling.privacy')
    if re.search(r"私密|泄[露漏]|透露",raw) and not _CHAT.search(raw):
        return []
    if _SENSITIVE.search(text) or any(p.id in kb._PERMISSION_CARDS for p in base):
        return base
    if re.search(r"blender",raw) and re.search(r"没[有装安配]|未[配装安]|没有安装|不装|没法装",raw):
        return _lookup('manual.blender')
    for subject, relation, key in _RELATIONS:
        if subject.search(text) and relation.search(text) and (subject.search(raw) or relation.search(raw)):
            return _lookup(key)
    if follows and (not base or base[0].id.startswith('tingyu.action.')):
        context = handbook.search(previous+'。'+query, '', scene)
        if context and context[0].id not in kb._PERMISSION_CARDS:
            return context
    return base
