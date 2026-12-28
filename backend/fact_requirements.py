"""Differentiate the requested fact from a topic match in the public handbook.

A card may list a total, mention the title of a book, or state a size limit.
These are not evidence of the line items, a verbatim quotation or the actual
output size. Check only explicitly requested detail. Do not infer the answer.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from . import answer_support, lingling_knowledge as kb, lingling_phrase
from .grounded_answer import GROUPS, normal, owners, relevant_text


@dataclass(frozen=True)
class Requirement:
    field: str
    request: re.Pattern
    evidence: re.Pattern


def need(field: str, request: str, evidence: str) -> Requirement:
    return Requirement(field, re.compile(request), re.compile(evidence))


# Evidence patterns are matched against body text, never labels/tags or user input.
# An explicit limitation stated in the body can itself answer a question.
_REQUIREMENTS = (
    need("逐字原文", r"原话|原句|原文.{0,6}(?:是|写|怎|抄|读|内容)|逐字|照录|摘录|引用.{0,4}原文",
         r"原文[为是]|原话[为是]|写道|原句|[“「][^”」]{5,}[”」]"),
    need("分项金额", r"(?:其中|包括|拆开|分项|[元块万千]里[面头]?).{0,12}(?:占多少|多少钱|多少是|多少[元块])|有多少是.{1,7}(?:钱|费)|"
                   r"(?:人工|材料|工时|运费|瓦料|木料)(?:费|单价|成本|占比)|费用明细|报价明细",
         r"其中.{0,12}\d+元|(?:人工|材料|工时|运费|瓦料|木料).{0,8}(?:元|%|另计)|未列.{0,3}明细"),
    need("比例尺", r"比例尺|图纸比例|图上.{0,5}(?:相当于|代表)",
         r"比例尺|图纸比例|1[:比]\d+"),
    need("误差范围", r"容差|公差|误差(?:限|范围|允许|标准|不超)|允许.{0,6}(?:偏差|误差)|超差",
         r"容差|公差|误差|允许偏差|精度.{0,6}(?:米|%|度)"),
    need("结果分辨率", r"(?:缩[放小略]|压缩|导出|重采样|处理后).{0,20}(?:分辨率|像素|多宽|多高|长边)|"
                         r"(?:分辨率|像素|长边).{0,6}(?:保留|缩到|压到).{0,3}(?:多少|几|多大|什么)",
         r"(?:缩[放小略]|压缩|导出|重采样|处理后).{0,24}(?:像素|分辨率|[0-9]px|原尺寸)"),
    need("端点是否计入", r"(?:边界|边缘|端点|起点|终点|最后一[行列]).{0,14}(?:含|包括|计入|算|排除)|"
                       r"(?:含|包含|算上|包括|计入).{0,5}(?:边界|端点|终点|起点)|(?:闭区间|开区间|左闭右开)",
         r"包含边界|包含在内|不含|计入|算入|排除.{0,4}(?:边|列|行)|[开闭]区间|[闭开]右[开闭]"),
    need("材料品种", r"树种|木种|什么木[头材]|哪种木[料材]|用.{0,5}(?:颜料|矿物)|(?:材料|颜料)成分|配方",
         r"树种|木种|[松柏杉楠榆樟]木|颜料|矿物|材料成分|配方|无法确定.{0,5}(?:木材|材质)"),
    need("产品型号", r"哪[一几]?[款台型]|具体型号|设备型号|品牌|(?:什么|哪个|哪家)牌子",
         r"型号|品牌|推荐设备|未指定|[a-z]{2,}[-_]?[0-9]"),
    need("正式名称", r"学名|(?:正式|规范|标准|专业).{0,5}(?:叫|名称|称呼)|术语.{0,6}(?:叫|怎么说)",
         r"又称|称作|称为|叫作|叫做|学名|[是为]指|^[\u4e00-\u9fff]{1,6}(?:是|指)"),
    need("自动裁决", r"(?:自动|系统).{0,8}(?:采[纳用]|裁定|定夺|判[定给]|选谁)|(?:听|以)谁(?:的|为准)",
         r"自动.{0,6}(?:采[纳用]|裁定|决定)|(?:由人|本人|人工|使用者).{0,6}(?:确认|决[定策]|选择|采用)|无优先"),
)

# A general sentence about style varying with age cannot explain how two
# specified periods differ. Do not conflate an architectural style with a date.
_COUNT = re.compile(r"[0-9一二三四五六七八九十百千万两]+(?:个|处|条|件|座|根|组|位|次)")
_PERIOD = re.compile(r"(?:西周|东周|东汉|西汉|南北朝|北宋|南宋|明清|清末|民国|[秦汉晋隋唐宋元明清][代朝])")
_COMPARE = re.compile(r"区别|差异|不同|变化|演变|各自|分别|怎么分|对[比照]")


def missing(query: str, body: str) -> str:
    question, text = normal(query), normal(body)
    # A value asserted by the question is still a request for evidence.
    # Reuse the same unit checks even without an interrogative ("几"/"多少").
    if _COUNT.search(question):
        names = owners(question)
        scoped = relevant_text(text, next(iter(names))) if len(names) == 1 else text
        for ask, evidence, name in GROUPS["quantities"]:
            if ask.search(question) and not evidence.search(scoped):
                return name
    for rule in _REQUIREMENTS:
        if rule.request.search(question) and not rule.evidence.search(text):
            return rule.field
    if _COMPARE.search(question):
        periods = set(_PERIOD.findall(question))
        if len(periods) >= 2 and not periods.issubset(set(_PERIOD.findall(text))):
            return "所比较的年代"
    return ""


def protected(query: str, card_id: str) -> bool:
    return (card_id.startswith("policy.") or card_id in lingling_phrase._PROTECTED
            or card_id in answer_support._KEEP or card_id in kb._PERMISSION_CARDS
            or kb._policy(kb._normalize(query)) is not None)


def select(query: str, cards):
    if not cards or len(query) > 200 or protected(query, cards[0].id):
        return cards
    return [] if missing(query, cards[0].text) else cards
