"""Compose the versioned handbook retriever and the optional spoken-intent index.

The published baseline stays directly replayable. Only verified public passages are
returned to the application. No question history is retained in the shared index.
"""
from functools import lru_cache
import re

from . import lingling_knowledge as kb
from .lingling_phrase import PhraseIndex

_RETAIN = re.compile(
    r"(?:不想|不愿|不要|不希望|不打算|别|不能)(?:再|把|将|让)?"
    r"(?:这次|这个|所有|全部|现有|已有|之前的|任何|全部的|所有的|目前的|当前的|项目的|页面的){0,3}"
    r"(?:访问权|权限|授权|接管权|控制权|许可|令牌)(?:都|全部|给|全都|也){0,2}"
    r"(?:收回|撤销|取消|关闭|关掉|撤掉|撤回|停用|停止|收走)"
)


# An unsupported credential request or weather query must not be rescued by
# an isolated match on “登录” or “天气”. The atmosphere settings remain searchable.
_UNRELATED = re.compile(r"登录别人|他人账号|他人帐号|别人的?(?:账户|账号|帐号|密码)|"
                       r"代登|破解|共享密码|验证码|他人的?(?:账号|帐号)")
_FORECAST = re.compile(r"今天|明天|后天|未来几天|下周|预报|当地|气温")
_CLIMATE = re.compile(r"气温|天气|降温|下雨|下雪|台风|降雨")
_IN_PROJECT = re.compile(r"书院|游戏|界面|背景|画卷|工作台|设置|特效|场景|切换")


@lru_cache(maxsize=1)
def intent_index():
    return PhraseIndex(kb._index().docs)


def search(query, previous="", scene="", *, phrasing=True, limit=3):
    cards = kb.retrieve(query, previous, scene, limit)
    text = kb._topic(query, previous, kb._normalize(scene.partition("当前可选操作")[0]))
    if _RETAIN.search(text) or _UNRELATED.search(text):
        return []
    if _FORECAST.search(text) and _CLIMATE.search(text) and not _IN_PROJECT.search(text):
        return []
    if not phrasing or kb._policy(text) is not None or kb._restrict_access(text) is not None:
        return cards
    if kb.separate_control(query) or kb.needs_scope_note(query, previous):
        return cards
    channel = intent_index()
    fused = channel.fuse(cards, query, previous, limit=limit)
    if fused and not cards:
        # When neither the official index nor its tags found a card, one
        # generic fragment alone cannot justify introducing a new answer.
        leaders = channel.explain(query, previous)["leaders"]
        if not leaders:
            return []
        lead = leaders[0]
        if len(lead["evidence"]) < 2 and lead["nearest_example"] < .15 and lead["repeated"] < .1:
            return []
    return fused
