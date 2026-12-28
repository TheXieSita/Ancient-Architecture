"""Four-role, local-only teaching experiment. Never opens a user's game or a service."""
from __future__ import annotations
import argparse
import asyncio
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from copy import deepcopy

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
os.environ['GUJIAN_ENV_FILE']=str(ROOT/'work/empty-council.env')
from backend import engine,agents,crop_runtime as rt
from scripts.audit_support_reader import EXE,PIN

OUTPUT=ROOT/'docs/council-local.json'
ARGS=['--offline','-cnv','-st','--no-warmup','--simple-io','--no-display-prompt','-ngl','99',
      '-c','8192','--seed','42','--temp','0','-n','880','--color','off','--no-perf']
ORDER=[(['survey'],0),(['roof','survey'],35000),(['survey','roof'],55000),(['protect','survey'],0)]
SHORT='在满足输出格式的前提下，意见尽量短。各项发现控制在一句。有调查记录时可引用现场证据。不要使用空的行动表示已经完成。'
TOOL='你是预算员。此轮先选一个只读工具及需要检查的行动序列，给出 JSON，下一轮再根据工具回执撰写意见。'
PURPOSE='只测试同一台本机文字模型在固定场景下的结构和行动建议。无会话写入，所有操作均为教学预演。'


def sha(v):
    return sha256(json.dumps(v,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()


def read(path):
    return json.loads(path.read_text('utf8'))


def config():
    return {'model':'Qwen3-VL-2B-Instruct Q4_K_M','hash':read(ROOT/'backend/data/vision_runtime.v1.json')['language.gguf'],
            'binary':PIN,'args':ARGS,'cases':ORDER,'adapter':[SHORT,TOOL],'purpose':PURPOSE,
            'backend':{n:sha256((ROOT/'backend'/n).read_text('utf8').encode()).hexdigest()
                       for n in ('agents.py','engine.py','plan_search.py','data/scenario.v1.json',
                                 'data/knowledge.json','data/evidence.json')}}


def array(t,n,minimum=0):
    return {'type':'array','items':t,'maxItems':n,'minItems':minimum}


def choice(items):
    return {'type':'string','enum':list(items)}


def form(**props):
    return {'type':'object','required':list(props),'additionalProperties':False,'properties':props}


def output_shape(role,context,tool):
    """Closed vocabulary for type/IDs only. No preselected actions or proposed plans."""
    seq=array(choice(engine.ACTIONS),6)
    if tool:
        return form(name=choice(['calculate_plan','preview_plan']),action_ids=seq)
    previous=[p['id'] for p in context['previous_opinions']]
    refs=choice([r['id'] for r in context['state']['evidence']+context['knowledge']])
    text={'type':'string'}
    reply=form(opinion_id=choice(previous or ['none']),
               stance=choice(['支持','反对','补充条件','请求核算']),comment=text)
    plan=form(title=text,action_ids=seq)
    return form(role=choice([role]),findings=array(text,2,1),evidence_ids=array(refs,3),
                objections=array(text,1),proposed_action_ids=seq,questions=array(text,1),
                short_rationale=text,replies=array(reply,min(6,len(previous)),min(1,len(previous))),
                plans=array(plan,2 if role==agents.ROLES[-1] else 0,2 if role==agents.ROLES[-1] else 0))


def generate(system,label,schema,stamp):
    if rt.digest(EXE)!=PIN or EXE.resolve()!=EXE or rt.signature()[0]!=stamp:
        raise ValueError('本机离线组件不匹配')
    env={k:v for k,v in os.environ.items() if k.upper() in {
        'PATH','SYSTEMROOT','TEMP','TMP','LOCALAPPDATA','USERPROFILE','WINDIR','APPDATA','PROGRAMDATA'}}
    env.update(HF_HUB_OFFLINE='1',LLAMA_ARG_OFFLINE='1')
    with tempfile.TemporaryDirectory(prefix='gujian-four-') as d:
        (Path(d)/'prompt.txt').write_text(label,'utf8')
        (Path(d)/'output.json').write_text(json.dumps(schema,ensure_ascii=False),'utf8')
        result=subprocess.run([EXE,'-m',rt.MODEL,*ARGS,'--json-schema-file','output.json','-sys',system,
                               '-f','prompt.txt'],cwd=d,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL,env=env,timeout=44,check=True,
                              creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        return result.stdout.decode('utf8').strip()


class Adapter:
    def __init__(self,experiment):
        self.exp=experiment
        self.history=[]

    def start(self,system,body):
        self.system=system
        self.context=json.loads(body)
        self.role=next(r for r in agents.ROLES if '中的'+r+'。' in system)
        if not self.exp.guidance:
            self.context.pop('verified_routes',None)

    async def complete(self,specs,require_tool=False):
        schema=output_shape(self.role,self.context,require_tool)
        system=self.system+SHORT+(TOOL if require_tool else '')
        label=json.dumps(dict(data=self.context,turns=self.history),ensure_ascii=False,separators=(',',':'))
        meta={'role':self.role,'tool':bool(require_tool),'input':sha([system,label,schema])}
        raw=await self.exp.invoke(meta,system,label,schema)
        value=re.sub(r'\s*\[end of text\]\s*$','',raw)
        self.history.append({'assistant':value})
        if require_tool:
            tool=json.loads(value)
            return {'calls':[{'id':'local','name':tool['name'],
                    'arguments':json.dumps({'action_ids':tool['action_ids']})}],'content':''}
        return {'calls':[],'content':value}

    def tool_result(self,_,entry):
        self.history.append({'tool':entry})

    def feedback(self,text):
        self.history.append({'request':text})


class Experiment:
    def __init__(self,guidance,original=None,stamp=None):
        self.guidance=guidance
        self.stamp=stamp
        self.log=[]
        self.original=original

    async def invoke(self,meta,system,label,schema):
        if self.original is not None:
            record=self.original[len(self.log)]
            if not all(record[k]==v for k,v in meta.items()):
                raise AssertionError('会商输入与原答不对应')
            self.log.append(record)
            if record.get('error'):
                raise RuntimeError('本机文字服务不可用')
            return record['raw']
        start=time.perf_counter()
        record={**meta,'raw':''}
        self.log.append(record)
        try:
            record['raw']=await asyncio.to_thread(generate,system,label,schema,self.stamp)
            return record['raw']
        except (subprocess.SubprocessError,OSError,UnicodeError) as e:
            record['error']=type(e).__name__
            raise RuntimeError('本机文字服务不可用') from e
        except asyncio.CancelledError:
            record['cancelled']=True
            raise
        finally:
            record['seconds']=round(time.perf_counter()-start,3)
            print(' ',len(self.log),meta['role'],meta['tool'],len(record['raw']),record['seconds'],flush=True)

    async def trial(self,actions,reserve):
        state=engine.initial()
        state['reserve']=reserve
        for key in actions:
            state,_=engine.execute(state,key)
        council=agents.Council(state,model_factory=lambda:Adapter(self))
        raw=deepcopy(state)
        result=None
        error=''
        try:
            result=await council.run()
        except (engine.RuleError,ValueError,KeyError,TypeError,RuntimeError) as e:
            error=str(e) if isinstance(e,engine.RuleError) else type(e).__name__
        if raw!=state or raw!=council.state:
            raise AssertionError('只读预演写入局面')
        if self.original is not None and self.original!=self.log:
            raise AssertionError('额外或遗漏的会商回合')
        return dict(actions=actions,reserve=reserve,guidance=self.guidance,calls=self.log,
                    error=error,opinions=council.opinions,tools=council.tools,plans=result['plans'] if result else [])


def rows():
    for i,(actions,reserve) in enumerate(ORDER):
        for guide in [bool(i%2),not bool(i%2)]:
            yield actions,reserve,guide


def metrics(records):
    out={}
    for key,guidance in [('plain',False),('search',True)]:
        batch=[t for t in records if t['guidance']==guidance]
        plans=[p for r in batch for p in r['plans']]
        good=lambda p:p['constraint_check']['result']=='frontier'
        out[key]=dict(count=len(batch),complete=sum(not r['error'] for r in batch),
            calls=sum(len(r['calls']) for r in batch),plans=len(plans),
            finals=sum(good(p) for p in plans),
            eligible=sum(any(good(p) for p in r['plans']) for r in batch),
            distinct=sum(len({tuple(p['preview']['action_ids']) for p in r['plans'] if good(p)}) for r in batch),
            seconds=round(sum(c['seconds'] for r in batch for c in r['calls']),3))
    return out


async def main():
    parser=argparse.ArgumentParser(description=__doc__)
    switches=parser.add_mutually_exclusive_group()
    for x in ['infer','resume','seal']:
        switches.add_argument('--'+x,type=Path)
    parser.add_argument('--first',action='store_true',help='只运行第一组，保留全部原答以供后续续跑')
    args=parser.parse_args()
    if args.infer or args.resume:
        path=args.infer or args.resume
        if path.suffix!='.jsonl' or path.exists()!=bool(args.resume):
            parser.error('仅新建 .jsonl 或继续同一份记录')
        stamp=rt.verify_installation()
        previous=[json.loads(t) for t in path.read_text('utf8').splitlines()] if args.resume else []
        with path.open('a' if args.resume else 'x',encoding='utf8',newline='\n') as journal:
            for i,(actions,reserve,guide) in enumerate(rows()):
                if i<len(previous):
                    if previous[i]!=await Experiment(guide,previous[i]['calls']).trial(actions,reserve):
                        raise ValueError('历史记录已变化')
                    continue
                print('开始',i,actions,reserve,guide,flush=True)
                result=await Experiment(guide,stamp=stamp).trial(actions,reserve)
                journal.write(json.dumps(result,ensure_ascii=False)+'\n')
                journal.flush()
                print('结束',result['error'],len(result['plans']),flush=True)
                if args.first:
                    break
        return
    reference=None if args.seal else read(OUTPUT)
    records=[json.loads(t) for t in args.seal.read_text('utf8').splitlines()] if args.seal else reference['results']
    for (a,b,g),r in zip(rows(),records,strict=True):
        # Timeouts are logged rather than treating incomplete generations as a valid answer.
        if r!=await Experiment(g,r['calls']).trial(a,b):
            raise ValueError('原答、工具回执或顺序与复算不符')
    data=json.loads(json.dumps(dict(config=config(),results=records,metrics=metrics(records))))
    if args.seal:
        with OUTPUT.open('x',encoding='utf8',newline='\n') as f:
            json.dump(data,f,ensure_ascii=False,indent=2)
            f.write('\n')
    elif data!=reference:
        raise ValueError('会商统计与记录不符')
    print(data['metrics'])


if __name__=='__main__':
    asyncio.run(main())
