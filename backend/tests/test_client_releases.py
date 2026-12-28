import hashlib,json
from fastapi.testclient import TestClient
from backend.server import app
from backend import client_releases as cr

def test_download_requires_local_verified_installer(tmp_path,monkeypatch):
 monkeypatch.setattr(cr,'directory',lambda:tmp_path)
 c=TestClient(app)
 assert c.get('/api/client-info').json()['app']=='gujian-workbench'
 assert not any(i['ready'] for i in c.get('/api/client-releases').json()['items'])
 assert c.get('/api/client-download/windows').status_code==404
 data=b'test-only-installer';(tmp_path/'app.exe').write_bytes(data)
 record={'platform':'windows','file':'app.exe','size':len(data),'sha256':hashlib.sha256(data).hexdigest(),'version':'test'}
 (tmp_path/'manifest.json').write_text(json.dumps([record]))
 assert c.get('/api/client-download/windows').content==data
 assert c.get('/api/client-releases').json()['items'][0]['ready']
 (tmp_path/'app.exe').write_bytes(b'corrupt')
 assert c.get('/api/client-download/windows').status_code==404
 (tmp_path/'manifest.json').write_text(json.dumps([{**record,'file':'../app.exe'}]))
 assert c.get('/api/client-download/windows').status_code==404
