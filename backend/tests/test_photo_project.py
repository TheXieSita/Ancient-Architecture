import asyncio,json
import pytest
from fastapi.testclient import TestClient
from backend.server import app
from backend import photo_project as pp,settings
from backend.tests.test_followup import case

@pytest.mark.parametrize('route',[['document','investigate','repair','review'],['document','protect','repair','review']])
def test_photo_routes_atomic_and_restored(case,route):
 c,root,*_=case;photo=root.split('/')[-1];url='/api/photo-projects/'+photo
 p=c.post(url,json={}).json();assert p['evidence'] and p['rules_version']=='photo-teaching-v1'
 assert c.post(url+'/execute',json={'action_id':'repair','revision':0,'key':'bad-start'}).status_code==409
 for i,a in enumerate(route):
  body={'action_id':a,'revision':p['revision'],'key':'decision-'+str(i)}
  response=c.post(url+'/execute',json=body);assert response.status_code==200,response.text;p=response.json()
  assert c.post(url+'/execute',json=body).json()==p
 assert p['spent'] in (93000,87000) and p['day'] in (19,16)
 assert c.get(url).json()==p and len(p['decisions'])==4
 assert not any(x['legal'] for x in p['action_checks'].values())
 assert all(x['preview']['action_ids']==[] for x in p['plans'])
 assert c.post(url+'/execute',json={'action_id':'protect' if 'investigate' in route else 'investigate','revision':p['revision'],'key':'after-completion'}).status_code==409
 assert c.post(url+'/execute',json={'action_id':'protect','revision':0,'key':'stale-key'}).status_code==409


def test_photo_constraints_and_evidence_change(case):
 c,root,*_=case;photo=root.split('/')[-1];url='/api/photo-projects/'+photo
 p=c.post(url,json={'budget':200000,'reserve':199000,'deadline':30}).json()
 assert not any(x['preview']['legal'] for x in p['plans'])
 assert c.post(url+'/execute',json={'action_id':'document','revision':0,'key':'low-budget'}).status_code==409
 before=pp.preview(p,['document']);assert p['spent']==0 and before['errors']
 from backend import review_store
 with review_store.connect() as db:
  row=db.execute('SELECT observer FROM vision_surveys WHERE photo=?',(photo,)).fetchone();o=json.loads(row[0]);o['claims'][0]['text']='新的核对描述。';db.execute('UPDATE vision_surveys SET observer=? WHERE photo=?',(json.dumps(o),photo))
 assert c.get(url).json()['stale']
 synced=c.post(url+'/sync').json();assert not synced['stale'] and synced['revision']==1
 assert synced['decisions'][-1]['previous_evidence']==p['evidence']


def test_photo_council_real_orchestrator_controlled_model(case):
 c,root,*_=case;p=c.post('/api/photo-projects/'+root.split('/')[-1],json={}).json()
 class Model:
  def start(self,system,user):
   self.ctx=json.loads(user);self.role=pp.ROLES[len(self.ctx['previous_opinions'])];self.first=True
   assert 'verified_routes' not in self.ctx and 'verified_routes' not in system
  def tool_result(self,*a):pass
  def feedback(self,t):raise AssertionError(t)
  async def complete(self,specs,require_tool=False):
   if require_tool and self.first:
    self.first=False;return {'calls':[{'id':'calc','name':'calculate_plan','arguments':json.dumps({'action_ids':['document','protect','repair','review']})}],'content':''}
   result={'role':self.role,'findings':['依据照片已有记录。'],'evidence_ids':[self.ctx['state']['evidence'][0]['id']],'objections':[],'proposed_action_ids':['document'],'questions':[],'short_rationale':'先核查现有证据，再由用户决策。','replies':[{'opinion_id':o['id'],'stance':'补充条件','comment':'保留未知信息。'} for o in self.ctx['previous_opinions']],'plans':[]}
   if self.role=='施工协调员':result['plans']=[{'title':'调查优先','action_ids':['document','investigate','repair','review']},{'title':'防护优先','action_ids':['document','protect','repair','review']}]
   return {'calls':[],'content':json.dumps(result)}
 result=asyncio.run(pp.PhotoCouncil(p,model_factory=Model).run())
 assert len(result['opinions'])==4 and len(result['plans'])==2 and result['model_calls']==5
 assert all(x['preview']['legal'] for x in result['plans'])
 assert all('constraint_check' not in x for x in result['plans'])
 assert any(t['role']=='预算员' and t['name']=='calculate_plan' for t in result['tools'])


def test_compatible_settings_validation_and_secret_boundary():
 c=TestClient(app,base_url='http://127.0.0.1');headers={'X-Workbench-Settings':'1'}
 body={'group':'视觉复核','provider':'自定义兼容接口','model':'vendor/vision','base_url':'https://gateway.example/v1','protocol':'chat','key':'unit-secret'}
 r=c.put('/api/provider-settings',json=body,headers=headers);assert r.status_code==200,r.text
 assert 'unit-secret' not in r.text and r.json()['视觉复核']['base_url']==body['base_url']
 assert c.put('/api/provider-settings',json=body|{'base_url':'https://other.example/v1','key':None},headers=headers).status_code==422
 for url in ['https://x.example/v1?key=secret','http://external.example/v1','https://u:p@x.example/v1','https://x.example/v1/chat/completions']:
  assert c.put('/api/provider-settings',json=body|{'base_url':url},headers=headers).status_code==422
 assert c.put('/api/provider-settings',json=body|{'group':'图片编辑'},headers=headers).status_code==200
 assert c.put('/api/provider-settings',json=body|{'group':'三维生成'},headers=headers).status_code==422

def test_polling_cannot_overwrite_decision(case):
 from concurrent.futures import ThreadPoolExecutor
 c,root,*_=case;url='/api/photo-projects/'+root.split('/')[-1]
 c.post(url,json={})
 with ThreadPoolExecutor(max_workers=6) as pool:
  reads=[pool.submit(c.get,url) for _ in range(12)]
  action=pool.submit(c.post,url+'/execute',json={'action_id':'document','revision':0,'key':'parallel-action'})
  reads.extend(pool.submit(c.get,url) for _ in range(12))
  assert action.result().status_code==200
  assert all(r.result().status_code==200 for r in reads)
 final=c.get(url).json();assert final['done']==['document'] and final['spent']==5000 and final['revision']==1

def test_edit_constraints_preserves_progress_and_recalculates(case):
 c,root,*_=case;url='/api/photo-projects/'+root.split('/')[-1]
 c.post(url,json={})
 p=c.post(url+'/execute',json={'action_id':'document','revision':0,'key':'first-record'}).json()
 body={'budget':10000,'reserve':5000,'deadline':2,'revision':p['revision']}
 r=c.post(url+'/constraints',json=body);assert r.status_code==200,r.text
 new=r.json();assert (new['spent'],new['day'],new['done'])==(5000,2,['document'])
 assert not any(plan['preview']['legal'] for plan in new['plans'])
 assert new['decisions'][-1]['before']['budget']==200000
 assert c.post(url+'/constraints',json=body).json()==new
 assert c.get(url).json()==new
 for changes in [{'budget':9000},{'deadline':1},{'budget':3.2},{'reserve':-1},{'deadline':True}]:
  assert c.post(url+'/constraints',json={**body,'revision':new['revision'],**changes}).status_code==422
  assert c.get(url).json()==new
 assert c.post(url+'/constraints',json={**body,'budget':300000}).status_code==409
 updated=c.post(url+'/constraints',json={**body,'budget':300000,'deadline':45,'revision':new['revision']}).json()
 assert all(plan['preview']['legal'] for plan in updated['plans'])
 with pp.connect() as db:
  state=pp.read(db,updated['photo']);state['consultations'].append({'id':'busy','status':'running','created':__import__('time').time()});pp.save(db,state)
 assert c.post(url+'/constraints',json={**body,'budget':350000,'revision':updated['revision']}).status_code==409
