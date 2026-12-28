"""照片证据驱动的教学决策。不会修改照片、真实调查结果、修复图或GLB。"""
import asyncio,json,time,hashlib,re
from copy import deepcopy
from uuid import uuid4
from fastapi import APIRouter,HTTPException
from pydantic import BaseModel,Field,ConfigDict
from . import store
from .followup import database,history,screened_latest,source_images
from .evidence_check import photo_issue
from .detail_regions import get_photo
from .agents import Council,Opinion,ROLES,MAX_TOOLS,tool_specs
from .engine import KNOWLEDGE,RuleError
router=APIRouter(prefix='/api/photo-projects')
from pathlib import Path
RULES=json.loads((Path(__file__).parent/'data/photo-actions.v1.json').read_text(encoding='utf-8'))
ACTIONS=RULES['actions']

def evidence(photo):
 with database() as db:
  get_photo(db,photo);result=[]
  for r in db.execute('SELECT seq,name FROM detail_regions WHERE photo=? ORDER BY seq',(photo,)).fetchall():
   versions=history(db,photo,r['seq'])['versions']
   if not versions:continue
   v=versions[-1]
   by_version = {row["version"]: row for row in versions}
   for i in screened_latest(versions):
    carried = bool(i.get("carried_forward"))
    source = i.get("source_version") if carried else v["version"]
    images = source_images(i, by_version.get(source))
    if not images:
     raise HTTPException(409, "无法定位意见来源或裁剪与历史档案不符，请人工核对。")
    result.append({"id": f"R{r['seq']}-V{source}-{i['id']}", "region": r["seq"],
                   "version": v["version"], "source_version": source, "carried_forward": carried,
                   "name": r["name"], "judgment": i["judgment"], "kind": i["kind"],
                   "status": i["status"], "basis": i["evidence"], "images": images,
                   "link": f"/?case={photo}&region={r['seq']}"})
 return result

def digest(e):return hashlib.sha256(json.dumps(e,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
def connect():
 db=store.connect();return db

def table(db):db.execute('CREATE TABLE IF NOT EXISTS photo_projects(photo TEXT PRIMARY KEY,data TEXT NOT NULL)')
def read(db,photo):
 table(db);row=db.execute('SELECT data FROM photo_projects WHERE photo=?',(photo,)).fetchone()
 if not row:raise HTTPException(404,'尚未创建照片决策档案。')
 return json.loads(row[0])
def save(db,p):db.execute('INSERT OR REPLACE INTO photo_projects VALUES(?,?)',(p['photo'],store.dump(p)))
def preview(p,ids):
 if not isinstance(ids,list) or len(ids)>6 or any(i not in ACTIONS for i in ids):raise RuleError('行动参数无效')
 q=deepcopy(p);cost=days=0;errors=[]
 for i in ids:
  a=ACTIONS[i]
  if 'review' in q['done']:errors.append('教学路线已完成，不能继续执行行动')
  if i in ('investigate','protect') and 'repair' in q['done']:errors.append('调查或防护须在局部修缮前进行')
  if i in q['done']:errors.append(a['name']+'已完成')
  if not set(a['requires'])<=set(q['done']):errors.append(a['name']+'缺少前置步骤')
  if i=='repair' and not set(q['done'])&{'investigate','protect'}:errors.append('局部修缮前需选择调查或临时防护路线')
  q['done'].append(i);cost+=a['cost'];days+=a['days']
 if p['spent']+cost+p['reserve']>p['budget']:errors.append('违反预算或应急储备约束')
 if p['day']+days>p['deadline']:errors.append('超过教学工期')
 return {'action_ids':ids,'cost':cost,'days':days,'remaining':p['budget']-p['spent']-cost,'legal':not errors,'errors':errors,'unknowns':['真实造价、实际工期、结构安全、内部腐朽仍未知'],'simulation':True}
def plans(p):
 paths=[('先核查再修缮',['document','investigate','repair','review']),('先防护再修缮',['document','protect','repair','review'])]
 return [{'id':str(n),'title':name,'preview':preview(p,[] if 'review' in p['done'] else [i for i in ids if i not in p['done']])} for n,(name,ids) in enumerate(paths)]
def public(p):
 stale=digest(evidence(p['photo']))!=p['evidence_digest']
 shown=p['evidence']
 if stale:
  # A pre-upgrade teaching snapshot may still say “supported”. Screen only
  # its displayed copy; sync must retain the exact old snapshot and digest.
  shown=[]
  for item in p['evidence']:
   if item['status'] in ('支持','修正'):
    issue=photo_issue(item['judgment']) or photo_issue(item['basis'])
    if issue:
     item=dict(item, status='证据不足', kind='推测', judgment=issue)
   shown.append(item)
 return {**p,'evidence':shown,'actions':ACTIONS,'action_checks':{i:preview(p,[i]) for i in ACTIONS},'plans':plans(p),'stale':stale}
class Create(BaseModel):
 model_config=ConfigDict(extra='forbid')
 budget:int=Field(default=200000,ge=0,le=10000000);reserve:int=Field(default=30000,ge=0,le=10000000);deadline:int=Field(default=30,ge=1,le=365)
class Execute(BaseModel):
 model_config=ConfigDict(extra='forbid')
 action_id:str;revision:int;key:str=Field(min_length=8,max_length=80)
@router.post('/{photo}')
def create(photo:str,body:Create):
 ev=evidence(photo)
 if not ev:raise HTTPException(409,'请先完成至少一处选区的初审与复核。')
 if body.reserve>body.budget:raise HTTPException(422,'应急储备不能高于总预算。')
 with connect() as db:
  table(db);db.execute('BEGIN IMMEDIATE')
  row=db.execute('SELECT data FROM photo_projects WHERE photo=?',(photo,)).fetchone()
  if row:return public(json.loads(row[0]))
  p={'photo':photo,**body.model_dump(),'revision':0,'spent':0,'day':0,'done':[],'decisions':[],'consultations':[],'evidence':ev,'evidence_digest':digest(ev),'rules_version':'photo-teaching-v1'};save(db,p)
 return public(p)
@router.get('/{photo}')
def get(photo:str):
 with connect() as db:
  db.execute('BEGIN IMMEDIATE');p=read(db,photo)
  for j in p['consultations']:
   if j['status']=='running' and time.time()-j['created']>120:j.update(status='error',error='会商中断或超时，可重新发起。')
  save(db,p)
 return public(p)
def busy(p):return any(j['status']=='running' for j in p['consultations'])
@router.post('/{photo}/sync')
def sync(photo:str):
 ev=evidence(photo)
 with connect() as db:
  db.execute('BEGIN IMMEDIATE');p=read(db,photo)
  if busy(p):raise HTTPException(409,'请等待当前会商结束。')
  p['decisions'].append({'event':'同步最新证据','previous_evidence':p['evidence'],'created':time.time()})
  p.update(evidence=ev,evidence_digest=digest(ev),revision=p['revision']+1);save(db,p)
 return public(p)
class Constraints(BaseModel):
 model_config=ConfigDict(extra='forbid',strict=True)
 budget:int=Field(ge=0,le=10000000)
 reserve:int=Field(ge=0,le=10000000)
 deadline:int=Field(ge=1,le=365)
 revision:int=Field(ge=0)

@router.post('/{photo}/constraints')
def constraints(photo:str,body:Constraints):
 with connect() as db:
  db.execute('BEGIN IMMEDIATE');p=read(db,photo)
  new=body.model_dump(exclude={'revision'});old={k:p[k] for k in new}
  if new==old:return public(p)
  if busy(p):raise HTTPException(409,'专家会商进行中，请结束后再修改预算与工期。')
  if body.revision!=p['revision']:raise HTTPException(409,'档案已变化，请刷新后重新编辑。')
  if body.budget<p['spent']+body.reserve:raise HTTPException(422,'总预算不能低于已支出金额与应急储备之和。')
  if body.deadline<p['day']:raise HTTPException(422,'总工期不能少于已用天数。')
  p.update(new);p['revision']+=1
  p['decisions'].append({'event':'调整预算与工期','before':old,'after':new,'created':time.time()})
  save(db,p)
 return public(p)

@router.post('/{photo}/execute')
def execute(photo:str,body:Execute):
 with connect() as db:
  db.execute('BEGIN IMMEDIATE');p=read(db,photo)
  old=next((d for d in p['decisions'] if d.get('key')==body.key),None)
  if old:
   if old.get('action_id')!=body.action_id:raise HTTPException(409,'请求编号已用于另一行动。')
   return public(p)
  if busy(p) or body.revision!=p['revision'] or digest(evidence(photo))!=p['evidence_digest']:raise HTTPException(409,'会商进行中或证据/局面已变化，请先刷新并同步。')
  try:q=preview(p,[body.action_id])
  except RuleError as e:raise HTTPException(422,str(e))
  if not q['legal']:raise HTTPException(409,'；'.join(q['errors']))
  p['spent']+=q['cost'];p['day']+=q['days'];p['done'].append(body.action_id);p['revision']+=1
  p['decisions'].append({**body.model_dump(),'cost':q['cost'],'days':q['days'],'created':time.time(),'evidence_digest':p['evidence_digest']});save(db,p)
 return public(p)
class PhotoCouncil(Council):
 use_school_routes=False
 def context(self,focus):
  return {'state':self.state,'actions':ACTIONS,'knowledge':KNOWLEDGE,'previous_opinions':self.opinions,'verified_tool_results':self.tools,'focus':focus,'output_schema':Opinion.model_json_schema(),'boundary':'这是用户照片的教学决策，不是听雨书院。只引用每条意见的 images，carried_forward 为真表示沿用 source_version 的判断，本轮未复核。证据不足不可断言病因。行动成本、工期全部是游戏参数。模拟调查不产生真实调查结论，模拟修缮不修改实际建筑。'}
 def use_tool(self,name,args,role):
  if len(self.tools)>=MAX_TOOLS:raise RuleError('工具调用上限')
  expected={'action_ids'} if name in ('calculate_plan','check_dependencies','preview_plan') else set()
  if name not in {s['name'] for s in tool_specs()} or not isinstance(args,dict) or set(args)!=expected:raise RuleError('工具参数无效')
  result=preview(self.state,args['action_ids']) if expected else self.state['evidence'] if name=='investigation_records' else KNOWLEDGE if name=='knowledge_cards' else ACTIONS if name=='legal_actions' else self.state
  t={'id':'t-'+str(len(self.tools)+1),'role':role,'name':name,'arguments':args,'result':deepcopy(result)};self.tools.append(t);self.report(progress='工具完成 · '+name,role=role);return t
 def validate(self,raw,role):
  o=Opinion.model_validate(raw).model_dump()
  if o['role']!=role or not set(o['evidence_ids'])<={x['id'] for x in self.state['evidence']+KNOWLEDGE}:raise RuleError('照片证据或角色引用无效')
  if not set(o['proposed_action_ids']+[a for p in o['plans'] for a in p['action_ids']])<=set(ACTIONS):raise RuleError('行动引用无效')
  ids={r['opinion_id'] for r in o['replies']}
  if not ids<={x['id'] for x in self.opinions} or (self.opinions and not ids):raise RuleError('必须回应此前角色意见')
  if role=='施工协调员' and (not 2<=len(o['plans'])<=3 or not set(ROLES[:3])<={x['role'] for x in self.opinions if x['id'] in ids}):raise RuleError('需整合前三角色并提供两套方案')
  if role=='预算员' and not any(t['role']==role and t['name'] in ('calculate_plan','preview_plan') for t in self.tools):raise RuleError('必须调用核算工具')
  prose=json.dumps({k:v for k,v in o.items() if k not in ('evidence_ids','proposed_action_ids')},ensure_ascii=False)
  if re.search(r'[\d零一二三四五六七八九十百千万两]+\s*(元|万元|天|日)',prose):raise RuleError('数额只显示程序计算结果')
  return o
TASKS=set()
@router.post('/{photo}/consultations')
async def consult(photo:str):
 with connect() as db:
  db.execute('BEGIN IMMEDIATE');p=read(db,photo)
  if busy(p):return public(p)
  if digest(evidence(photo))!=p['evidence_digest']:raise HTTPException(409,'先同步最新证据。')
  if len(TASKS) >= 8:raise HTTPException(429,"会商队列已满，请稍后再试。")
  job={'id':uuid4().hex,'status':'running','created':time.time(),'revision':p['revision'],'progress':'准备专家会商','opinions':[],'tools':[]};p['consultations'].append(job);save(db,p)
 async def work():
  state={k:v for k,v in p.items() if k not in ('consultations','decisions')}
  def progress(**kw):
   with connect() as db:
    db.execute('BEGIN IMMEDIATE');live=read(db,photo);j=next(x for x in live['consultations'] if x['id']==job['id'])
    if j['status']!='running':return
    j.update(kw,opinions=council.opinions,tools=council.tools);save(db,live)
  council=PhotoCouncil(state,progress=progress)
  try:result=await council.run();updates={'status':'done','result':result}
  except Exception as e:updates={'status':'error','error':str(e) if isinstance(e,RuleError) else '会商未完成，请检查模型能力后重试。'}
  with connect() as db:
   db.execute('BEGIN IMMEDIATE');live=read(db,photo);j=next(x for x in live['consultations'] if x['id']==job['id'])
   if j['status']=='running':j.update(updates,opinions=council.opinions,tools=council.tools);save(db,live)
 task=asyncio.create_task(work());TASKS.add(task);task.add_done_callback(TASKS.discard)
 return public(p)
