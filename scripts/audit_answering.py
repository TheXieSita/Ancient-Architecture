"""仅回放 V1 的 _passages 及 _local，核对封存结果。当前接口请用 audit_supported.py。"""
from __future__ import annotations
import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
os.environ['GUJIAN_ENV_FILE'] = str(ROOT / 'work' / 'offline-audit-no-env')
from backend import lingling, answer_basis, handbook, lingling_knowledge as kb  # noqa:E402
from scripts import audit_handbook as checks, lingling_transfer as decisions  # noqa:E402

REPORT = ROOT/'docs/handbook-service.json'
FILES = [*checks.FILES,'backend/answer_basis.py','backend/lingling.py']
V1_SHA = 'c94a1e4963624ba67bd573583829bfe28873b6d9e0d51dcaf12bf4d17fbad658'


def v1_source():
    """只剔除后来新增的核查函数、还原两个调用点。其余内容必须与原文件逐字一致。"""
    source = {f:checks.sha(ROOT/f) for f in FILES}
    key = 'backend/lingling.py'
    raw = (ROOT/key).read_text('utf8')
    start, marker, rest = raw.partition('def _supported_passages(body):')
    if marker:
        suffix = rest[rest.index('def messages(body, passages):'):]
        if suffix.count('_supported_passages(body)') != 2:
            raise ValueError('服务入口有变化，请核查 V1 回放范围')
        raw = start + suffix.replace('_supported_passages(body)', '_passages(body)')
    source[key] = sha256(raw.encode()).hexdigest()
    if source[key] != V1_SHA:
        raise ValueError('V1 源码摘要不符，不能核对旧报告')
    return source


def actual(q,previous,scene=''):
    history = [{'role':'user','content':t} for t in (previous,q) if t]
    body = lingling.Question(knowledge=True,history=history,scene=scene)
    text = lingling._local(lingling._passages(body))
    assert bool(text['answer']) == bool(text['sources']) and len(text['sources'])<=1
    assert all(s['evidence']==text['answer'][:220] for s in text['sources'])
    return [s['id'] for s in text['sources']]


def summary(rows, key):
    yes = [r for r in rows if r['ids']]
    no = [r for r in rows if not r['ids']]
    hits = sum(r[key][:1] and r[key][0] in r['ids'] or False for r in yes)
    return {'positive':len(yes),'top1':hits,'no_answer':sum(not r[key] for r in yes),
            'negative':len(no),'out_refused':sum(not r[key] for r in no),
            'positive_top3':sum(bool(set(r[key][:3])&set(r['ids'])) for r in yes)}


def run(samples):
    rows = []
    for r in samples:
        q,p = r['query'],r.get('previous','')
        incoming = [d.id for d in handbook.search(q,p)]
        selected = [d.id for d in answer_basis.select(q,p)]
        api = actual(q,p)
        rows.append({**r,'incoming':incoming,'selected':selected,'local_api':api})
    results={}
    for name in ['incoming','selected','local_api']:
        results[name] = summary(rows,name)
    results['with_history'] = summary([r for r in rows if r.get('previous')],'local_api')
    results['by_topic'] = {k:summary([r for r in rows if r['category']==k],'local_api')
                           for k in sorted({r['category'] for r in rows})}
    return dict(results=results,rows=rows)


def stress():
    errors=[]
    groups=Counter()
    for name,q in decisions.stress_cases():
        ids=actual(q,'')
        groups[name]+=1
        if (name=='no_consent' and decisions.OPEN.intersection(ids)
                or name=='site_limit' and ids!=['desk.scope']
                or name=='outside' and ids):
            errors.append(dict(group=name,query=q,answer=ids))
    return dict(counts=dict(groups),failures=errors)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--init',action='store_true',help='留存第一次结果，不覆盖旧报告')
    p.add_argument('--extra',type=Path,help='只核对一份新题，不写文件')
    p.add_argument('--dev',action='store_true',help='评估已用于调整规则的题组，不保存')
    args=p.parse_args()
    if args.init and (args.dev or args.extra):
        p.error('开发或单独评估模式不写入报告。')
    index=kb._index()
    if index.semantic:
        raise ValueError('此测试未启用外载语义模型')
    known=list(decisions.historical(index))
    out={'source':v1_source(),'items':{}}
    print('回放 V1 _passages + _local，仅核验旧报告。当前接口请运行 audit_supported.py。')
    if args.extra:
        extra=decisions.validate(checks.read(args.extra),index,known)
        print(json.dumps(run(extra)['results'],ensure_ascii=False,indent=2))
        return
    out['items']['historical']=run(known)
    for i in ([7,8] if args.dev else [7,8,9]):
        path=ROOT/f'scripts/lingling_blind_v{i}.json'
        group=list(decisions.validate(checks.read(path),index,known))
        out['items'][f'v{i}']={'digest':checks.sha(path),'prior_access':i<9,**run(group)}
        known.extend(group)
    for key,sample in out['items'].items():
        print(key,'入选前',sample['results']['incoming'],'V1 首卡',sample['results']['local_api'])
    out['controls']=stress()
    print('模板检查',out['controls']['counts'],'未通过',len(out['controls']['failures']))
    if args.dev:
        return
    if args.init:
        with REPORT.open('x',encoding='utf8',newline='\n') as f:
            json.dump(out,f,ensure_ascii=False,indent=2)
            f.write('\n')
    elif checks.read(REPORT)!=out:
        raise ValueError('实际回答已变化，请对照历史结果，不能覆盖首次记录。')


if __name__=='__main__':
    if len(sys.argv) == 1:
        from scripts.replay_handbook import replay
        replay(__file__)
    else:
        main()
