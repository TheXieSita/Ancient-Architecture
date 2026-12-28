"""Compare the actual local handbook retrieval path on independently authored, frozen questions."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend import handbook,lingling_knowledge as kb
from scripts import lingling_transfer as baseline
from backend.lingling_phrase import PhraseIndex

SCRIPTS=Path(__file__).resolve().parent
REPORT=ROOT/'docs/handbook-eval.json'
FILES=['backend/handbook.py','backend/lingling_phrase.py','backend/data/intent_examples.v1.json',
       'backend/lingling_knowledge.py','backend/lingling_vectors.py','backend/data/lingling.v1.json']


def read(p):
    return json.loads(p.read_text(encoding='utf8'))


def sha(p):
    return sha256(p.read_text('utf8').encode()).hexdigest()


def score(ids,row):
    return next((k for k,item in enumerate(row,1) if item in ids),None)


def grade(batch,without):
    result=[]
    for sample in batch:
        q,prev=sample['query'],sample.get('previous') or ''
        raw=kb.retrieve(q,prev)
        guarded=handbook.search(q,prev,phrasing=False)
        augmented=handbook.search(q,prev)
        ids=sample['ids']
        choices={'v6_revised':[p.id for p in raw],
                 'guarded':[p.id for p in guarded],
                 'phrases_only':[key for key,_ in handbook.intent_index().rank(q,prev)],
                 'no_examples':[key for key,_ in without.rank(q,prev)],
                 'app':[p.id for p in augmented]}
        stage={key:dict(cards=items,match=score(ids,items)) for key,items in choices.items()}
        result.append(dict(query=q,previous=prev,category=sample['category'],ids=ids,cards=stage,
                           route=baseline.answer_route(q,prev,choices['app'])))
    def tally(stage):
        a=[r['cards'][stage] for r in result if r['ids']]
        b=[r['cards'][stage] for r in result if not r['ids']]
        return {'positive':len(a),'top1':sum(x['match']==1 for x in a),
                'top3':sum(x['match'] is not None for x in a),
                'negative':len(b),'refused':sum(not x['cards'] for x in b)}
    return dict(scores={name:tally(name) for name in result[0]['cards']},rows=result)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--init',action='store_true',help='仅首次创建对照表')
    args=p.parse_args()
    index=kb._index()
    if index.semantic:
        raise RuntimeError('请使用未另配外部词向量的本机环境')
    known=list(baseline.historical(index))
    empty=PhraseIndex(index.docs,examples={})
    out={'source':{name:sha(ROOT/name) for name in FILES},'fts5':bool(index.db is not None),
         'cards':len(index.docs),'historical':grade(known,empty)}
    seen=list(known)
    for n in (7,8):
        path=SCRIPTS/f'lingling_blind_v{n}.json'
        batch=list(baseline.validate(read(path),index,seen))
        result=grade(batch,empty)
        out[f'v{n}']={'digest':sha(path),'size':len(batch),**result}
        seen.extend(batch)
    prior=read(ROOT/'docs/lingling-blind-v7.json')
    assert prior['total']['full']['top1']==out['v7']['scores']['v6_revised']['top1']
    for tag in ('historical','v7','v8'):
        print(tag,json.dumps(out[tag]['scores'],ensure_ascii=False))
    if args.init:
        with REPORT.open('x',encoding='utf8',newline='\n') as stream:
            json.dump(out,stream,ensure_ascii=False,indent=2)
            stream.write('\n')
    elif read(REPORT)!=out:
        raise ValueError('手册参数、读入问题或排序结果不再一致')


if __name__=='__main__':
    if len(sys.argv) == 1:
        from scripts.replay_handbook import replay
        replay(__file__)
    else:
        main()
