"""隔离会勘纠正验收。--serve 使用明确标注的受控复核器，--real 使用服务器模型配置。"""
import sys,json,asyncio
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from backend import store,review_store,followup
from backend.server import app
from backend.tests.test_detail_regions import register,select
root=Path(__file__).resolve().parents[1]
real='--real' in sys.argv
store.DB=root/'work'/('feedback-real.db' if real else 'feedback-browser.db')
c=TestClient(app)
record=json.loads((root/'frontend/public/examples/retake/retake-clear.json').read_text(encoding='utf-8'))
image=(root/('frontend/public'+record['source']['original'])).read_bytes()
url,meta=register(c,image)
with followup.database() as db:
 exists=db.execute('SELECT 1 FROM detail_regions WHERE photo=? AND seq=1',(meta['photo_id'],)).fetchone()
if not exists:
 select(c,url,record['source']['box'])
 run,lease=review_store.acquire(meta['photo_id'],1)
 with review_store.connect() as db:
  db.execute("UPDATE vision_surveys SET state='已完成',observer=?,reviewer=?,lease=NULL WHERE id=?",(json.dumps(record['survey']['observer']),json.dumps(record['survey']['reviewer']),run['id']))
(root/'work/feedback-photo.txt').write_text(meta['photo_id'],encoding='utf-8')
if real:
 base=url+'/regions/1/followups'
 hist=c.get(base).json()
 if hist['requests']:raise SystemExit('已有真实调用记录，不自动重试。')
 req=c.post(base,json={'mode':'观察纠正','base_version':1,'target_claim_id':'F1','feedback_type':'描述不准确','reason':'灰色区域可能是照片加工的遮挡，请核查能看见什么，勿据此断言建筑构件。'}).json()
 rid=req['requests'][-1]['id']
 result=c.post(base+'/'+rid+'/submit',json={}).json()
 output={'mode':'真实模型调用','history':result,'calls':c.get(base+'/'+rid+'/calls').json()}
 (root/'work/feedback-real-result.json').write_text(json.dumps(output,ensure_ascii=False,indent=2),encoding='utf-8')
 print('真实调用状态:',result['requests'][-1]['state'],result['requests'][-1].get('error'))
else:
 class ControlledReviewer:
  name='受控浏览器验收替身（非真实AI）'
  async def describe_image(self,*args,**kw):
   ctx=json.loads(kw['label']);feedback=ctx['user_feedback'];await asyncio.sleep(.3)
   if '失败' in feedback['text']:
    with followup.database() as db:
     count=db.execute('SELECT COUNT(*) FROM followup_attempts WHERE request_id=(SELECT id FROM followup_requests ORDER BY created DESC LIMIT 1)').fetchone()[0]
    if count==1:raise TimeoutError()
   status={'位置不准确':'修正','描述不准确':'修正','可能是原有设计':'证据不足','其他':'支持'}[feedback['type']]
   return json.dumps({'evidence_ref':ctx['evidence_ref'],'changes':{i['id']:{'clarity':'看不清' if status=='证据不足' else '可辨认','status':status,'evidence':'图4中央区域受遮挡，边界需对照原图。','judgment':'受控验收输出：仅描述所选范围。','reason':'受控测试，不代表模型实际看图结论。'} for i in ctx['previous']},'questions':[]})
 followup.HTTPModel=lambda **kw:ControlledReviewer()
 import uvicorn
 uvicorn.run(app,host='127.0.0.1',port=8050)
