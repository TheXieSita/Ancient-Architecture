"""Read-only task discovery; never submits or automatically binds a paid task."""
from .http_boundary import limited_request
import re
from urllib.parse import urlsplit
import httpx
from fastapi import APIRouter,HTTPException
from .repair_preview import archive,item,recipe,MESH,credential,check
router=APIRouter(prefix='/api/repair')
@router.get('/jobs/{jid}/candidates')
async def candidates(jid:str):
    with archive() as db:job=item(db,'repair_jobs',jid)
    if recipe(job['refs']).get('service','Meshy')!='Meshy': raise HTTPException(422,'此接口仅查询 Meshy 任务。')
    multi=bool(recipe(job['refs'])['views'])
    endpoint=MESH.replace('/image-','/multi-image-') if multi else MESH
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30,connect=10)) as client:
            response=await limited_request(client, 'GET', endpoint,params={'page_num':1,'page_size':20,'sort_by':'-created_at'},headers=credential('MESHY_API_KEY'))
        check(response,'Meshy 任务查询')
        rows=response.json()
        if not isinstance(rows,list):raise ValueError()
    except (httpx.HTTPError,ValueError):
        raise HTTPException(502,'暂时无法读取 Meshy 任务列表，可以稍后重试查询；没有重新提交生成。') from None
    tasks=[]
    for row in rows[:20]:
        if not isinstance(row,dict) or not re.fullmatch(r'[A-Za-z0-9._-]{1,180}',str(row.get('id',''))):continue
        created=row.get('created_at')
        created=created/1000 if isinstance(created,(int,float)) and not isinstance(created,bool) else None
        thumb=row.get('thumbnail_url','');url=urlsplit(thumb) if isinstance(thumb,str) else urlsplit('')
        valid_thumb=url.scheme=='https' and bool(url.hostname) and url.hostname.endswith(('.meshy.ai','.meshy.cn')) and not url.username
        tasks.append({'id':row['id'],'status':str(row.get('status','UNKNOWN'))[:40],'created':created,
                      'near_submission':created is not None and abs(created-job['updated'])<1800,
                      'thumbnail':thumb if valid_thumb else None})
    return {'endpoint':endpoint,'submitted_at':job['updated'],'tasks':tasks,'limit':20,
            'notice':'只查询当前 API Key 可见的最近20个任务。时间相近不代表图片相同，请核对预览和输入后再恢复；列表为空不等于确认未受理。'}
