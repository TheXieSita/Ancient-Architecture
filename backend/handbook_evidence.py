"""Proof obligations for fine-grained questions and unambiguous follow-ups.

Retrieval uses titles, examples and tags. These checks only use the body that
the user will actually receive. An absent field cannot be inferred from a tag.
"""
from functools import lru_cache
import re

from . import grounded_answer as ground, handbook
from .fact_requirements import need


_FIELDS = (
    need("计数起点", r"(?:从[上下左右东西南北].{0,6}(?:开始|数|编)|(?:从哪|哪[个一]?[端边头]).{0,6}(?:起算|数起|编号))",
         r"从[上下左右东西南北].{0,10}(?:起|数|编)|自[上下左右东西南北]向"),
    need("裁剪端点", r"(?:最[下右]|末|最后)(?:边|面)?[一1]?[行列].{0,12}(?:含|算|包|计|在内)",
         r"[开闭]区间|右开|不含|包括|算入|计入|排除"),
    need("排布顺序", r"排序|按.{0,9}(?:时间|先后|编号|顺序).{0,4}排|插回原位|排在[前后]",
         r"排序|[升降倒]序|排在|原位置|恢复到原位|按.{0,8}排列"),
    need("编号格式", r"分隔符|(?:字段|编号|编码).{0,14}(?:隔开|格式|命名规则|先写|分隔)",
         r"分隔符|字段.{0,6}顺序|编号格式|编码规则|用.{0,3}隔开"),
    need("优先级", r"(?:[哪何](?:种|类|份|张)|谁).{0,10}(?:优先|为准)|证据.{0,4}(?:顺序|优先级)",
         r"优先|为准|无先后|不得.{0,6}取舍"),
    need("屏幕与输出尺寸", r"(?:导出|截图|图片|输出|画面).{0,12}(?:宽高|多大尺寸|几乘几|分辨率|像素数)|随屏幕.{0,6}(?:变|走)",
         r"(?:导出|截图|输出|图片).{0,18}(?:高宽|宽高|像素|尺寸|分辨率)|[0-9]{2,}[×x][0-9]{2,}"),
    need("键位", r"键盘|按键|组合键|按哪.{0,3}键|快捷键", r"键盘|按键|[回车方向空格]键|tab键|快捷键"),
    need("白平衡", r"白平衡|灰卡.{0,10}(?:校|调|平衡)", r"白平衡|校正色温|灰卡"),
    need("细分类别", r"细分.{0,12}(?:哪些|哪几|种|类|分支)|有哪几种.{0,8}(?:类型|样式|叫法)",
         r"分成|分为|分作|细分|常见.{0,8}(?:包括|类型|种类)"),
    need("材分尺寸", r"几分(?:厚|高|宽|广)?[?。!]*$|(?:广|宽|高|厚|截面).{0,16}多少分",
         r"[0-9一二三四五六七八九十百]+分(?!钟|数|别|辨|析)"),
    need("铺作计数", r"几铺作|多少铺作|跳数.{0,8}(?:推|算|换|得)", r"[0-9一二三四五六七八九十]+铺作|跳数.{0,6}[加减]"),
    need("校验样本", r"测试图|测试样本|校验图|自检图|(?:校验|自测|自检).{0,10}(?:图片|阈值|标准)",
         r"测试图|校验图|自检图|测试样本|阈值"),
    need("持续与续期", r"撑几天|管几天|能维持|持续多久|有效多久|续费|续期|到期.{0,6}(?:钱|费)",
         r"有效期|有效时间|可维持|能维持|持续|到期|续[费期]"),
    need("分支合并", r"分支.{0,15}(?:合回|合并|并回|冲突)|冲突.{0,10}(?:以谁|按哪|选哪)",
         r"合并|并回|合回|冲突处理"),
    need("并行动作", r"同一天.{0,6}(?:做|开工|启动|执行)|(?:并行|同时开工|重叠的?(?:天数|工期|日子))",
         r"重叠|同时开工|并行|不能同时|逐个|依次执行|一次只能"),
    need("最低预留", r"(?:应急|预留).{0,10}(?:最低|至少|下限)|(?:最低|至少).{0,6}(?:应急|预留)",
         r"(?:预留|应急).{0,10}(?:最低|至少|下限)|不要求预留"),
    need("抽取规则", r"抽签|随机|概率|几率|每局.{0,8}(?:一样|固定)", r"随机|概率|几率|每局|固定不变"),
)


def missing(q, body):
    """Return the first requested attribute for which no proof was found."""
    return next((rule.field for rule in _FIELDS
                 if rule.request.search(q) and not rule.evidence.search(body)), "")


# Two independent concepts must appear together in the *same body*. A prior
# turn can resolve a missing topic, never supply the property under discussion.
_PAIRS = tuple((re.compile(topic), re.compile(detail)) for topic, detail in (
    (r"原片|原件|原图", r"另留|备份|安全副本|处理[后过]|裁掉|模糊处理|分开存"),
    (r"标尺|参照物|比例尺|参照尺", r"同一平面|不同平面|透视|前景|离.{0,5}远|[几十两三四五六七八九]步远|待实测"),
    (r"补配|补缺|修补缺|补齐缺|补上缺", r"协调|混淆|区分|辨认|认错|分辨|分清"),
    (r"年代|不同时期|后加|改建|多次改|几次改", r"应拆|拆掉|拆除|去掉|新旧痕迹"),
    (r"智能问答|文字服务|聊天|会话", r"发[送出]|传给|送出|附[带上]|发给"),
    (r"源文件|分片|模型文件|模型版本", r"拼完|拼好|校验|组装|对长度|文件完整|缺一块"),
    (r"拍摄质量|对照两次拍摄|检查清晰", r"分数|分值|得分|分高|打分"),
    (r"配对码|项目令牌", r"过期|失效|配对码和|本人浏览器"),
))


@lru_cache(maxsize=1)
def _unique_bodies():
    docs = list(handbook.intent_index().docs.values())
    found = []
    for topic, detail in _PAIRS:
        matches = [doc for doc in docs if topic.search(doc.text) and detail.search(doc.text)]
        if len(matches) == 1:
            found.append((topic, detail, matches[0]))
    return found


def candidate(q, prior):
    """No ties, no merging of different cards, no decision from a topic alone."""
    matches = {doc.id: doc for topic, detail, doc in _unique_bodies()
               if detail.search(q) and (topic.search(q) or prior and topic.search(prior))}
    return next(iter(matches.values())) if len(matches) == 1 else None


def referenced_action(q, previous):
    """Distinguish a named task from the actions completed as prerequisites."""
    if (not previous or not re.search(r"这[个项步]|该[项步]|那[个项步]|前面|它", q)
            or not re.search(r"条件|前提|几天|多少钱|费用|工期|多少[元天]|能做|能选", q)
            or re.search(r"改[成为]|换[成为]|另一|这两|还是|对比|比较|一共做", q)):
        return None
    # An explicitly requested new action is more specific than the reference.
    remaining = re.sub(r"[^。,;?]*(?:做完|完成|做过|还没|没做)[^。,;?]*", "", q)
    if any(pattern.search(remaining) for _, pattern in ground.ACTIONS):
        return None
    titles = [title for title, pattern in ground.ACTIONS if pattern.search(previous)]
    if len(titles) != 1:
        return None
    return next((card for card in handbook.intent_index().docs.values()
                 if card.id.startswith("tingyu.action.") and card.title == titles[0]), None)
