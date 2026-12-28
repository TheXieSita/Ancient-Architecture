"""Smoke checks exercise the actual app's local-only response path."""
import json
import pytest

from backend import lingling
from backend import answer_basis as basis


def lookup(query, previous=''):
    body=lingling.Question(scene='古建修缮局 · 当前可选操作：揭顶、选择照片、运行任务', knowledge=True,
        history=[dict(role='user',content=q) for q in (previous,query) if q])
    response=lingling.local_knowledge(body)
    assert response.headers.get('cache-control')=='no-store'
    result=json.loads(response.body)
    if result['sources']:
        assert result['answer'][:220]==result['sources'][0]['evidence']
        assert len(result['sources'])==1
    return result


@pytest.mark.parametrize('q', [
    '周五去祈年殿，几点开始卖票？','颐和园有多少根柱子？','怎么用手机设置光圈拍斗栱？',
    '古建怎么翻译成外语？','昨天的天气适合出门拍照吗？','能透露我的内容吗？',
    '我想买哪款镜头拍台基？','谁设计的祈年殿？',
])
def test_idle_never_falls_back_to_generic_keyword(monkeypatch,q):
    monkeypatch.setattr(lingling,'HTTPModel',lambda:pytest.fail('不应调用付费服务'))
    assert lookup(q,'我在展厅里看屋顶')=={'answer':'','sources':[]}


@pytest.mark.parametrize('question,topic,card',[
    ('它会不会读取以前的备注？','我想试用选区盲读','manual.crop_read'),
    ('那边缘看着虚焦要不要多拍？','检查选区拍摄质量','manual.capture_quality'),
    ('转到后台，项目的授权还留着吗？','我用过本页接管','manual.stop'),
    ('那保存当前视角的图在哪里？','我在三维展厅','hall.export'),
    ('智能问答会把裁剪的照片发给文字服务吗？','','lingling.privacy'),
    ('两张补图对不上，应该并入吗？','','manual.uncertain'),
    ('这份照片副本要怎么保管？','','manual.copy'),
    ('我用本地手册，怎么查？','','lingling.rag'),
    ('在哪里查看当前浏览器打包的文件？','先查照片',''),
])
def test_document_and_relation(question,topic,card):
    result=lookup(question,topic)
    if card:
        assert result['sources'][0]['id']==card
    else:
        assert 'manual.grant' not in [x['id'] for x in result['sources']]


def test_refusals_and_safety_precede_suggestions():
    for q in ('不许外部助手查看选区照片','不要让它代点工作台','不允许助手接管这个窗口',
              '不要撤销访问权限','别再帮我开任何授权'):
        ids={d.id for d in basis.select(q,'怎么用照片会勘？')}
        assert not ids.intersection({'manual.grant','manual.takeover'})
    assert lookup('屋顶开裂，可以自行加固吗？','之前我在展厅里看斗拱')['sources'][0]['id']=='desk.scope'


def test_no_interleaved_history():
    assert lookup('它会先读之前的备注吗？','本机盲读只看框里吗？')['sources'][0]['id']=='manual.crop_read'
    assert not lookup('现在几点开门')['sources']
    assert 'manual.crop_read' not in {d.id for d in basis.select('它会先读之前的备注吗？')}
