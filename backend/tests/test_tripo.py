import hashlib
import json
from pathlib import Path
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from backend import repair_preview as r, settings, store
from backend.server import app


@pytest.fixture
def setup(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"tripo.db")
    monkeypatch.setenv("TRIPO_API_KEY","unit-tripo-key")
    monkeypatch.setenv("MESHY_API_KEY","unit-meshy-key")
    monkeypatch.delenv("MODEL3D_PROVIDER",raising=False)
    client=TestClient(app,base_url="http://localhost")
    raw=r.encode_image(Image.new("RGB",(160,96),"gray"),"PNG")
    ref=r.encode_image(Image.new("RGB",(160,96),"blue"),"PNG")
    pid=hashlib.sha256(raw).hexdigest();refid=hashlib.sha256(ref).hexdigest()
    for key,content in [(pid,raw),(refid,ref)]:
        assert client.put('/api/detail-photos/'+key,content=content,headers={'Content-Type':'image/png'}).is_success
    box=dict(left=.5,top=.25,right=1,bottom=.75)
    assert client.post('/api/detail-photos/'+pid+'/regions',json={'key':str(uuid4()),'box':box,'name':'檐口'}).is_success
    with r.archive() as db:
        db.execute('INSERT INTO repair_versions VALUES(?,?,?,?,?,?,?)',('effect',pid,1,json.dumps(box),'补瓦',raw,1))
        db.execute('INSERT INTO edit_audit VALUES(?,?,?,?,?)',('effect','unit','unit',1,1))
    base='/api/repair/versions/effect'
    refkey=client.post(base+'/views',json={'scope':'整栋外观','label':'背面','photo':refid,'same_subject':True}).json()['id']
    return client,base,pid,refkey,raw


def mock(monkeypatch,handler):
    real=httpx.AsyncClient
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kw:real(transport=httpx.MockTransport(handler),**kw))


def test_tripo_multiview_saved_input_idempotence_switch_and_glb(setup,monkeypatch):
    client,base,pid,refkey,raw=setup
    calls=[];uploads=[]
    glb=(Path(__file__).resolve().parents[2]/'frontend/public/examples/gray-house.glb').read_bytes()
    statuses=iter(['running','success'])
    def handler(req):
        calls.append(req)
        if req.url.path=='/v3/files':
            assert req.headers['authorization']=='Bearer unit-tripo-key'
            uploads.append(req.content)
            return httpx.Response(200,json={'code':0,'data':{'file_token':'file-'+str(len(uploads))}})
        if req.url.path.endswith('/multiview-to-model'):
            body=json.loads(req.content)
            assert body['inputs']==[{'front':'file-1'},{'back':'file-2'}]
            assert body['model']=='v3.1-20260211' and 'ai_model' not in body
            return httpx.Response(200,json={'code':0,'data':{'task_id':'tripo-123'}})
        if req.url.path=='/v3/tasks/tripo-123':
            assert req.headers['authorization']=='Bearer unit-tripo-key'
            return httpx.Response(200,json={'code':0,'data':{'task_id':'tripo-123','status':next(statuses),'progress':52,'output':{'model_url':'https://cdn.tripo3d.ai/model.glb'}}})
        assert req.url.host=='cdn.tripo3d.ai' and 'authorization' not in req.headers
        return httpx.Response(200,content=glb)
    mock(monkeypatch,handler)
    params={'scope':'整栋外观','service':'Tripo','views':[refkey],'directions':{refkey:'back'}}
    assert client.post(base+'/confirm',json={**params,'directions':{}}).status_code==422
    preview=client.post(base+'/input-preview',json=params).json()
    assert preview['service']=='Tripo' and preview['configured'] and not calls
    job=client.post(base+'/confirm',json=params).json()
    assert job['service']=='Tripo' and job['state']=='处理中'
    assert client.post(base+'/confirm',json=params).json()==job and len(calls)==3
    assert raw in uploads[0]
    root='/api/repair/jobs/'+job['id']
    assert client.get(root+'/inputs/0').content==raw
    monkeypatch.setenv('MODEL3D_PROVIDER','Meshy')
    assert client.post(root+'/sync').json()['progress']==52
    assert client.post(root+'/sync').json()['state']=='已完成'
    assert client.get(root+'/model.glb').content==glb
    recovered=client.get('/api/repair/photos/'+pid+'/1/versions').json()[0]['jobs'][0]
    assert recovered['remote']=='tripo-123' and recovered['directions'][refkey]=='back'
    assert client.get(root+'/candidates').status_code==422


@pytest.mark.parametrize('stage,state',[('upload','失败'),('submit','提交待核对'),('rejected','失败')])
def test_no_automatic_paid_retry(setup,monkeypatch,stage,state):
    client,base,_,_,_=setup;calls=[]
    def handler(req):
        calls.append(req.url.path)
        if req.url.path=='/v3/files':
            if stage=='upload': raise httpx.ReadTimeout('test')
            return httpx.Response(200,json={'code':0,'data':{'file_token':'file-1'}})
        if stage=='rejected': return httpx.Response(200,json={'code':2010,'message':'unit'})
        raise httpx.ReadTimeout('test')
    mock(monkeypatch,handler)
    params={'scope':'整栋外观','service':'Tripo'}
    job=client.post(base+'/confirm',json=params).json();assert job['state']==state
    count=len(calls)
    assert client.post(base+'/confirm',json={**params,'retry':state=='提交待核对'}).json()['id']==job['id']
    assert len(calls)==count
    assert client.get(base+'/effect.png').is_success


def test_provider_settings_keep_two_keys_and_mask_them(setup,monkeypatch):
    client,*_=setup
    for key in ('TRIPO_API_KEY','MESHY_API_KEY'): monkeypatch.delenv(key)
    headers={'x-workbench-settings':'1'}
    for name in ('Meshy','Tripo'):
        response=client.put('/api/provider-settings',headers=headers,json={'group':'三维生成','provider':name,'key':'unit-'+name})
        assert response.is_success and 'unit-' not in response.text
    assert settings.settings()['MESHY_API_KEY']=='unit-Meshy'
    assert settings.settings()['TRIPO_API_KEY']=='unit-Tripo'
    assert client.get('/api/repair/model-service').json()['service']=='Tripo'
    assert client.get('/api/provider-settings').json()['三维生成']['provider']=='Tripo'


def test_tripo_download_rejects_untrusted_host():
    import asyncio
    with pytest.raises(ValueError): asyncio.run(r.fetch_glb(None,'https://untrusted.example/model.glb','Tripo'))
