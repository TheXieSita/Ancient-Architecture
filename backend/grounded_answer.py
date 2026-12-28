"""Check what a quoted passage supports, in addition to locating it.

Subject, attribute and unit must occur together. The permission and boundary
routes stay with the policy layer. A question cannot supply its own evidence.
The portable reader reuses the same declarative patterns, not a question list.
"""
from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
import re
import unicodedata

from . import answer_support, handbook, handbook_support, lingling_knowledge as kb
from . import lingling_phrase as phrases

RULES = json.loads((Path(__file__).parent / "data/subject_facts.v1.json").read_text("utf8"))
SUBJECTS = tuple((name, re.compile(source)) for name, source in RULES["subjects"].items())
GROUPS = {key: tuple((re.compile(ask), re.compile(need), feature)
                     for ask, need, feature in RULES[key]) for key in ("quantities", "attributes")}
ACTIONS = tuple((name, re.compile(source)) for name, source in RULES["actions"])
NAMES = re.compile(RULES["specific"])
CLAUSES = re.compile(r"[。！？；\n]")
FOLLOW = re.compile(r"^(?:那|它|这|上面|刚才|前面|其中|还有|具体|一共|是否|能否|可不可以|有几个|多少个|最多|最少|总共)")
RISK = re.compile(RULES["sensitive"])


@dataclass(frozen=True)
class Decision:
    allowed: bool
    subject: str = ""
    field: str = ""


def normal(text: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text).lower().replace("栱", "拱"))


def owners(text: str) -> set[str]:
    return {label for label, pattern in SUBJECTS if pattern.search(text)}


def relevant_text(text: str, target: str) -> str:
    """A sentence inherits the previous named location until the topic changes.

    A sentence naming different objects cannot assign a number to either.
    """
    if not target:
        return text
    scoped = []
    current = set()
    for clause in CLAUSES.split(text):
        if not clause:
            continue
        current = owners(clause) or current
        if current == {target}:
            scoped.append(clause)
    return "。".join(scoped)


def investigate(query: str, previous: str, body: str) -> Decision:
    """One check per requested unit, using the card body alone."""
    question, text = normal(query), normal(body)
    named = owners(question)
    if not named and previous and len(previous) <= 200 and FOLLOW.search(question):
        named = owners(normal(previous))
    counted = bool(re.search(RULES["quantity"], question))
    focused = re.search(RULES["scopeQuestions"], question)
    target = next(iter(named)) if len(named) == 1 and focused else ""
    if len(named) > 1 and counted and focused:
        return Decision(False, field="多个对象的数值")
    scoped = relevant_text(text, target)
    if not scoped:
        return Decision(False, target, "这个对象")
    for key, checks in GROUPS.items():
        if key == "quantities" and not counted:
            continue
        for ask, evidence, field in checks:
            if ask.search(question) and not evidence.search(scoped):
                return Decision(False, target, field)
    # A contrast between two named subtypes needs both; a generic parent
    # term (e.g. 榫卯 or 屋顶) cannot establish the named child's properties.
    for term in NAMES.findall(question):
        if term not in scoped:
            return Decision(False, target, term)
    return Decision(True, target)


def action_candidate(question: str, previous: str):
    """Select a uniquely named activity before checking costs or prerequisites."""
    if not re.search(RULES["actionTerms"], question):
        return None
    prior = previous if len(previous) <= 200 and FOLLOW.search(question) else ""
    if not re.search(RULES["actionContext"], question + prior):
        return None
    if (answer_support._PHYSICAL.search(question) or answer_support._LIVE.search(question)
            or re.search(r"合计|总共|一共|总[计额]|全局|(?:几|多少)种|方案[一二]|预留|余额|多[花掏付交出]|额外|拖几天|多几天|增加几天", question)):
        return None
    matches = [(name, pattern.search(question)) for name, pattern in ACTIONS]
    names = [name for name, match in matches if match]
    if len(names) != 1:
        return None
    index = handbook.intent_index()
    return next((doc for doc in index.docs.values()
                 if doc.id.startswith("tingyu.action.") and doc.title == names[0]), None)


def select(query: str, previous: str, cards):
    """Never promote an empty result into an answer or change a policy response."""
    if not cards or not query.strip() or len(query) > 200:
        return cards
    first = cards[0]
    raw = normal(query)
    if (first.id in phrases._PROTECTED or first.id in answer_support._KEEP
            or first.id in kb._PERMISSION_CARDS or first.id.startswith("policy.")
            or kb._policy(kb._normalize(query)) is not None):
        return cards
    # Only rerank within one family; never use action matching to overrule
    # a refusal, a change of scene, a policy question or an unrelated topic.
    if first.id.startswith("tingyu.") and not RISK.search(raw):
        alternative = action_candidate(raw, normal(previous))
        if alternative and handbook_support.allow(query, previous, alternative):
            first = alternative
    if not investigate(query, previous, first.text).allowed:
        return []
    return [first]
