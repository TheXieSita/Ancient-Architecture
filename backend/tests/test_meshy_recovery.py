import httpx,pytest
from contextlib import nullcontext
from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend import meshy_recovery as m
@pytest.fixture
def client(monkeypatch):
 monkeypatch.setattr(m,'archive',lambda:nullcontext(None));monkeypatch.setattr(m,'item',lambda *a:{'refs':'unused','updated':1000});monkeypatch.setattr(m,'recipe',lambda _: {'views':['reference']});monkeypatch.setattr(m,'credential',lambda _: {'Authorization':'Bearer test-only'})
 app=FastAPI();app.include_router(m.router);return TestClient(app)
def test_query_never_submits_or_binds(client,monkeypatch):
 calls=[]
 def reply(r):
  calls.append(r);assert r.method=='GET';assert '/multi-image-to-3d' in r.url.path
  return httpx.Response(200,json=[{'id':'old-task','created_at':1,'status':'SUCCEEDED','thumbnail_url':'https://evil.example/x'},{'id':'near-task','created_at':1000000,'status':'PENDING'}])
 real=httpx.AsyncClient;monkeypatch.setattr(httpx,'AsyncClient',lambda **kw:real(transport=httpx.MockTransport(reply),**kw))
 data=client.get('/api/repair/jobs/local-id/candidates').json();assert len(calls)==1;assert data['tasks'][0]['thumbnail'] is None;assert data['tasks'][1]['near_submission'];assert 'Authorization' not in str(data)
def test_query_failure_is_retryable_not_new_generation(client,monkeypatch):
 def reply(r):raise httpx.ReadTimeout('test',request=r)
 real=httpx.AsyncClient;monkeypatch.setattr(httpx,'AsyncClient',lambda **kw:real(transport=httpx.MockTransport(reply),**kw))
 r=client.get('/api/repair/jobs/local-id/candidates');assert r.status_code==502;assert '没有重新提交' in r.json()['detail']
