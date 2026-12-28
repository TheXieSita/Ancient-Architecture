"""An offline, fixed handbook experiment. No private history, service, settings or database."""
from __future__ import annotations
import argparse
import json
from hashlib import sha256
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from zipfile import ZipFile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend import crop_runtime as rt, handbook, answer_basis
from backend import lingling_knowledge as kb

ARGS=['--offline','-cnv','-st','--no-warmup','--simple-io','--no-display-prompt','-ngl','99',
      '-c','3072','--seed','42','--temp','0','-n','120','--color','off','--no-perf']
EXE=rt.RUNTIME/'bin/llama-completion.exe'
PIN='cbbca3d2984b416e00911ee808567f64fa8092013ce920d8e5e3ad59cc52c2f8'
ARCHIVE='1198da0b60ab53e9a92940e00d12b9d1baebdcf9b42e31ef3298d6dc590b6bc8'
SYSTEM=('在本地手册中找出直接解答用户本轮问题的一张资料卡。上一问仅用于理解代词。'
        '先读每张卡片的正文，不能凭常识推断。若正文没有给出所问的条件、数值、要求或版本，选 X。'
        '只谈到同一主题但不能解答，也选 X。若能回答，选最合适的编号并逐字摘录正文中一段最关键的连续文字，'
        '不带卡号或题目，长度控制在4到40个字。选择 X 时摘录为空。只输出 JSON，choice 为字母，quote 为摘录。')
SLOTS='ABCDEF'
SCHEMA={'type':'object','additionalProperties':False,'required':['choice','quote'],
        'properties':{'choice':{'type':'string','enum':list(SLOTS+'X')},'quote':{'type':'string'}}}
OUTPUT=ROOT/'docs/handbook-reader.json'
QUESTIONS=ROOT/'scripts/lingling_blind_v9.json'
QUESTIONS_SHA='f143a9de82513d42fded8b227e15c7b289349c2d243728accd93479cc7613a47'


def read(path):
    return json.loads(path.read_text('utf8'))


def sources():
    if rt.digest(QUESTIONS)!=QUESTIONS_SHA or kb._index().semantic:
        raise ValueError('仅复核冻结的匿名问题，且不启用其他语义索引。')
    return {'model':'Qwen3-VL-2B-Instruct Q4_K_M','hash':read(ROOT/'backend/data/vision_runtime.v1.json')['language.gguf'],
            'binary':PIN,'args':ARGS,'questions':QUESTIONS_SHA,'system':SYSTEM,'schema':SCHEMA}


def candidates(q,p):
    # Collect without using any target id or answer rubric. Ordinal position is
    # randomized reproducibly so the upstream leader is not always option A.
    terms,_=handbook.intent_index()._candidates(q)
    extended,_=handbook.intent_index()._candidates(p+'。'+q) if p else ([],0.)
    base=[d.id for d in answer_basis.select(q,p)]
    scores=[d.id for d in terms[:6]]
    extra=[d.id for d in extended[:6]]
    keys=list(dict.fromkeys(base+extra[:2]+scores[:3]+extra[2:]+scores[3:]))[:len(SLOTS)]
    docs=handbook.intent_index().docs
    keys.sort(key=lambda k:sha256((q+'/'+k).encode()).digest())
    cards={slot:docs[key] for slot,key in zip(SLOTS,keys)}
    blocks='\n'.join(f'{k}　{v.title}｜{v.text}' for k,v in cards.items())
    label=f"手册资料\n{blocks}\n上一问：{p or '无'}\n本轮问题：{q}"
    return base,cards,label


def raw_choice(raw,cards):
    if not isinstance(raw,str):
        return None,None
    try:
        out=json.loads(re.sub(r'\s*\[end of text\]\s*$','',raw))
    except ValueError:
        return None,None
    if not isinstance(out,dict) or set(out)!={'choice','quote'} or not isinstance(out['quote'],str):
        return None,None
    selection=out['choice']
    if selection=='X':
        return 'X',None
    if not isinstance(selection,str) or selection not in cards:
        return None,None
    passage=cards[selection]
    quote=out['quote'].strip(' “”。！？…')
    return passage.id,passage.id if 4<=len(quote)<=60 and quote in passage.text else None


def index_jobs():
    for i,sample in enumerate(read(QUESTIONS),1):
        q,p=sample['query'],sample.get('previous','')
        base,cards,label=candidates(q,p)
        public={'seq':i,'base':base,'cards':{k:c.id for k,c in cards.items()},
                'input_sha256':sha256(label.encode()).hexdigest()}
        yield public,cards,label


def infer(label):
    env={k:v for k,v in os.environ.items() if k.upper() in {
        'PATH','SYSTEMROOT','TEMP','TMP','LOCALAPPDATA','USERPROFILE','WINDIR','APPDATA','PROGRAMDATA'}}
    env.update(HF_HUB_OFFLINE='1',LLAMA_ARG_OFFLINE='1')
    with TemporaryDirectory(prefix='gujian-doc-') as d:
        result=subprocess.run([EXE,'-m',rt.MODEL,*ARGS,'-j',json.dumps(SCHEMA),'-sys',SYSTEM,'-p',label],
            cwd=d,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
            env=env,timeout=60,check=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        return result.stdout.decode('utf8').strip()


def run(path,resume):
    sources()
    stamp=rt.verify_installation()
    if EXE.resolve()!=EXE or rt.digest(EXE)!=PIN:
        raise ValueError('本机文字运行程序与固定版本不同')
    archive=rt.RUNTIME/'server.zip'
    if archive.is_file():
        if rt.digest(archive)!=ARCHIVE:
            raise ValueError('现有离线包与固定版本不同')
        with ZipFile(archive) as z:
            if sha256(z.read(EXE.name)).hexdigest()!=PIN:
                raise ValueError('文字程序不匹配')
    saved=journal(path) if resume else []
    failures=0
    with path.open('a' if resume else 'x',encoding='utf8',newline='\n') as f:
        for meta,cards,label in index_jobs():
            i=meta['seq']
            if i<=len(saved):
                if not all(saved[i-1][k]==v for k,v in meta.items()):
                    raise ValueError('历史输入有变化')
                continue
            if stamp!=rt.signature()[0] or rt.digest(EXE)!=PIN:
                raise ValueError('组件有变化')
            start=time.perf_counter()
            try:
                raw=infer(label)
                failures=0
            except (OSError,UnicodeError,subprocess.SubprocessError):
                raw=None
                failures+=1
            item={**meta,'raw':raw,'time':round(time.perf_counter()-start,3)}
            f.write(json.dumps(item,ensure_ascii=False)+'\n')
            f.flush()
            print(i,*raw_choice(raw,cards),item['time'],flush=True)
            if failures>=3:
                raise ValueError('连续三次进程失败，已保留原记录。')


def journal(path):
    return [json.loads(line) for line in path.read_text('utf8').splitlines()]


def report(rows):
    cfg=sources()
    cases=[]
    for observed,(meta,cards,_),sample in zip(rows,index_jobs(),read(QUESTIONS),strict=True):
        if not all(observed[k]==v for k,v in meta.items()):
            raise ValueError('原问题或候选有变化')
        selected,verified=raw_choice(observed['raw'],cards)
        first=next(iter(meta['base']),None)
        cases.append({'seq':meta['seq'],'targets':sample['ids'],'primary':first,
                      'read':selected if selected!='X' else None,'unsupported':selected=='X',
                      'error':selected is None,'exact':verified,
                      'agreement':first if first==verified else None,
                      'available':bool(set(sample['ids'])&set(meta['cards'].values()))})
    pos=[r for r in cases if r['targets']]
    neg=[r for r in cases if not r['targets']]
    def count(key):
        return {'positive':len(pos),'top1':sum(r[key] in r['targets'] for r in pos),
                'miss':sum(not r[key] for r in pos),'negative':len(neg),
                'provided':sum(bool(r[key]) for r in neg),'declined':sum(not r[key] and (key=='primary' or not r['error']) for r in neg)}
    return dict(config=cfg,calls=len(rows),seconds=round(sum(r['time'] for r in rows),3),
        errors=sum(r['error'] for r in cases),any_relevant=sum(r['available'] for r in cases),
        counts={key:count(key) for key in ['primary','read','exact','agreement']},cases=cases,records=rows)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    args=p.add_mutually_exclusive_group()
    for mode in ['infer','resume','seal']:
        args.add_argument('--'+mode,type=Path)
    opts=p.parse_args()
    if opts.infer or opts.resume:
        path=opts.infer or opts.resume
        if path.suffix!='.jsonl' or bool(path.exists())!=bool(opts.resume):
            p.error('请指定新的 .jsonl 或用 --resume 继续同一份评测')
        return run(path,bool(opts.resume))
    if opts.seal:
        data=report(journal(opts.seal))
        with OUTPUT.open('x',encoding='utf8',newline='\n') as f:
            json.dump(data,f,ensure_ascii=False,indent=2)
            f.write('\n')
    else:
        data=read(OUTPUT)
        if report(data['records'])!=data:
            raise ValueError('已封存的输入、原答或统计不符')
    print('调用',data['calls'],'耗时',data['seconds'],'异常',data['errors'],'候选覆盖',data['any_relevant'])
    print(data['counts'])


if __name__=='__main__':
    if len(sys.argv) == 1:
        from scripts.replay_handbook import replay
        replay(__file__)
    else:
        main()
