"""本地安装文件经哈希校验后提供下载，不自动发布到外部平台。"""
import hashlib,json
from pathlib import Path
from fastapi import APIRouter,HTTPException,Request
from fastapi.responses import FileResponse
from .http_boundary import mobile_embed
from .settings import settings, visitor_file
router=APIRouter(prefix='/api')
ROOT=Path(__file__).resolve().parents[1]
def directory():return Path(settings().get('CLIENT_RELEASE_DIR') or ROOT/'releases')
def records():
 p=directory()/'manifest.json'
 return json.loads(p.read_text(encoding='utf-8')) if p.exists() else []
from functools import lru_cache

@lru_cache(maxsize=16)
def _digest(path, mtime, size, ctime, inode):
 with path.open("rb") as stream:
  return hashlib.file_digest(stream, "sha256").hexdigest()

def verified(item):
 name=item.get('file','')
 if not name or Path(name).name!=name or '/' in name or '\\' in name:return False
 path=directory()/name
 if not path.is_file() or path.stat().st_size!=item.get('size'):return False
 if path.is_symlink(): return False
 stat=path.stat()
 return _digest(path,stat.st_mtime_ns,stat.st_size,stat.st_ctime_ns,stat.st_ino)==item.get('sha256')
@router.get('/client-info')
def info(request: Request):
 return {'app':'gujian-workbench','client_protocol':1,
         'mobile_embed':bool(getattr(request.state, 'public_settings', False) and mobile_embed())}
@router.get('/client-releases')
def releases():
 config=json.loads((ROOT/'clients/deployment.json').read_text(encoding='utf-8'))
 items=[]
 entries = [] if visitor_file.get() else records()
 for platform in ['windows','android']:
  r=next((v for v in entries if v.get('platform')==platform),None)
  ready = bool(r and verified(r))
  items.append({**(r or {}),'platform':platform,'ready':ready,'url':f'/api/client-download/{platform}' if ready else None})
 return {'items':items,'downloadPageUrl':config.get('downloadPageUrl'),'productionUrl':config.get('productionUrl')}
@router.get('/client-download/{platform}')
def download(platform:str):
 if visitor_file.get():raise HTTPException(403,"公开环境不提供安装包。")
 entries = records()
 r=next((v for v in entries if v.get('platform')==platform),None)
 if not r or not verified(r):raise HTTPException(404,'安装包准备中或文件校验未通过。')
 return FileResponse(directory()/r['file'],filename=r['file'],media_type='application/vnd.android.package-archive' if platform=='android' else 'application/octet-stream')
