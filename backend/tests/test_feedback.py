import json,base64,hashlib,io,time
import pytest
from PIL import Image
from backend import followup,repair_preview
from backend.server import app
from backend.tests.test_followup import case

@pytest.mark.parametrize('kind,status,clarity',[("位置不准确","修正","可辨认"),("描述不准确","支持","可辨认"),("可能是原有设计","证据不足","看不清")])
def test_feedback_roundtrip(case,monkeypatch,kind,status,clarity):
 client,root,url,a,*_=case
 seen=[]
 class Model:
  name='受控复核测试'
  async def describe_image(self,original,instructions,**kw):
   ctx=json.loads(kw['label']);images=[original,kw['crop_url'],*kw['extra_images']]
   blobs=[base64.b64decode(x.split(',',1)[1]) for x in images]
   assert len(blobs)==4 and blobs[0]==a and blobs[2]==a
   for n,src in enumerate(ctx['images']):
    assert Image.open(io.BytesIO(blobs[2*n+1])).tobytes()==Image.open(io.BytesIO(a)).convert('RGB').crop(src['pixels']).tobytes()
   assert ctx['user_feedback']=={'type':kind,'text':'请核对这处轮廓。'}
   assert '待核查信息' in instructions
   seen.append(ctx)
   return json.dumps({'evidence_ref':ctx['evidence_ref'],'changes':{'F1':{'clarity':clarity,'status':status,'evidence':'图4左下方可见边缘，但接缝局部模糊。','judgment':'边缘仍需核对。','reason':'图2与图4范围已逐项比较。'}},'questions':[]})
 monkeypatch.setattr(followup,'HTTPModel',lambda **kw:Model())
 before=client.get(url).json()['versions'][0]
 photo=root.split('/')[-1]
 with repair_preview.archive() as db:
  db.execute('INSERT INTO repair_versions VALUES(?,?,?,?,?,?,?)',('fixture-effect',photo,1,json.dumps(before['primary']['box']),'测试建议',a,time.time()-10))
 req={'mode':'观察纠正','reason':'请核对这处轮廓。','feedback_type':kind,'base_version':1,'target_claim_id':'F1'}
 data=client.post(url,json=req).json();rid=data['requests'][-1]['id']
 assert client.post(url,json=req).json()==data
 body={'original_box':{'left':.1,'top':.1,'right':.6,'bottom':.6}} if kind=='位置不准确' else {}
 action=url+'/'+rid
 if kind=='位置不准确':assert client.post(action+'/submit',json={}).status_code==422
 result=client.post(action+'/submit',json=body);assert result.status_code==200,result.text
 hist=result.json();assert hist['requests'][-1]['state']=='已完成',hist
 assert hist['versions'][0]==before
 assert hist['versions'][-1]['feedback_type']==kind
 assert hist['versions'][-1]['items'][0]['outcome']=={'修正':'修正原判断','支持':'保留原判断','证据不足':'仍然无法判断'}[status]
 assert client.post(action+'/submit',json=body).json()==hist and len(seen)==1
 assert client.get(url).json()==hist
 record=client.get('/api/cases/'+photo+'/1').json()
 assert bool(record['repairs'][0]['needs_reconfirmation'])==(status=='修正')
 assert client.get('/api/repair/versions/fixture-effect/effect.png').content==a

def test_feedback_failure_and_retry(case,monkeypatch):
 client,root,url,*_=case
 class Failed:
  name='模拟接口失败'
  async def describe_image(self,*a,**kw):raise TimeoutError()
 monkeypatch.setattr(followup,'HTTPModel',lambda **kw:Failed())
 req={'mode':'观察纠正','reason':'请核对。','feedback_type':'其他','base_version':1,'target_claim_id':'F1'}
 rid=client.post(url,json=req).json()['requests'][-1]['id'];action=url+'/'+rid
 first=client.post(action+'/submit',json={}).json()
 assert len(first['versions'])==1 and first['requests'][-1]['state']=='失败'
 assert first['requests'][-1]['spec'] and client.get(url).json()==first
 class Recovered:
  name='恢复后受控输出'
  async def describe_image(self,*a,**kw):
   c=json.loads(kw['label'])
   return json.dumps({'evidence_ref':c['evidence_ref'],'changes':{'F1':{'clarity':'看不清','status':'证据不足','evidence':'图4中部轮廓模糊。','judgment':'仍无法确定。','reason':'没有足够视觉线索。'}},'questions':[]})
 monkeypatch.setattr(followup,'HTTPModel',lambda **kw:Recovered())
 assert client.post(action+'/submit',json={}).json()['requests'][-1]['state']=='已完成'
 assert len(client.get(action+'/calls').json())==2
 assert client.post(url,json=req|{'base_version':2,'target_claim_id':'INVALID'}).status_code==409
