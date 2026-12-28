"""Tripo 国内 v3：上传已确认的真实输入，只在用户确认时创建任务。"""
from .http_boundary import limited_request
import re
from urllib.parse import quote
import httpx
from fastapi import HTTPException

BASE = "https://openapi.tripo3d.com/v3"
MODEL = "v3.1-20260211"


class SubmissionError(Exception):
    def __init__(self, detail, uncertain):
        self.detail, self.uncertain = detail, uncertain


def data(response):
    if not response.is_success:
        reason = {401:"密钥无效（请填写 API Key，不是 Client ID）", 403:"账户权限不足", 402:"额度或套餐限制", 429:"调用频率受限"}.get(response.status_code,"服务请求失败")
        raise HTTPException(502, f"Tripo HTTP {response.status_code}，{reason}。")
    value = response.json()
    if not isinstance(value,dict): raise ValueError("无效 Tripo 响应")
    if value.get("code") != 0:
        code = value.get("code")
        reason = {2010:"账户额度不足", 1004:"模型或输入参数不受支持"}.get(code,"请核对账户权限、输入和服务状态")
        raise HTTPException(502, f"Tripo 错误码 {code if type(code) is int else '未知'}，{reason}。")
    if not isinstance(value.get("data"),dict): raise ValueError("缺少任务数据")
    return value["data"]


async def submit(client, images, config, headers):
    started = False
    rejected = False
    try:
        tokens=[]
        for i,(mime,image) in enumerate(images):
            response=await limited_request(client, 'POST', BASE+"/files",headers=headers,files={"file":(f"input-{i}."+('png' if mime=='image/png' else 'jpg'),image,mime)})
            token=data(response)["file_token"]
            if not isinstance(token,str) or not token: raise ValueError("缺少图片引用")
            tokens.append(token)
        if len(tokens)>1:
            inputs=[{"front":tokens[0]}]+[{config["directions"][ref]:tokens[i+1]} for i,ref in enumerate(config["views"])]
            path,payload="/generation/multiview-to-model",{"inputs":inputs}
        else:
            path,payload="/generation/image-to-model",{"input":tokens[0],"enable_image_autofix":False}
        started=True
        response=await limited_request(client, 'POST', BASE+path,headers=headers,json={**payload,**config["parameters"]})
        rejected=400<=response.status_code<500
        # A documented nonzero code is a rejection even if HTTP status is 200.
        if response.is_success:
            raw=response.json()
            rejected=isinstance(raw,dict) and type(raw.get("code")) is int and raw["code"]!=0
        remote=data(response)["task_id"]
        if not isinstance(remote,str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,180}",remote): raise ValueError("缺少有效任务号")
        return remote
    except (httpx.HTTPError,ValueError,KeyError,TypeError,AttributeError,HTTPException) as exc:
        uncertain=started and not rejected
        detail=exc.detail if isinstance(exc,HTTPException) else ("Tripo 提交结果未确认，请核对账户任务后恢复，避免重复计费。" if uncertain else "Tripo 图片上传未完成，尚未提交生成任务，可重试。")
        raise SubmissionError(detail,uncertain) from None


async def query(client, remote, headers):
    value=data(await limited_request(client, 'GET', BASE+"/tasks/"+quote(remote,safe=""),headers=headers))
    if value.get("task_id")!=remote: raise ValueError("Tripo 任务不匹配")
    status={"queued":"PENDING","running":"IN_PROGRESS","success":"SUCCEEDED","failed":"FAILED","cancelled":"CANCELED","expired":"EXPIRED","banned":"FAILED"}.get(value.get("status"),"UNKNOWN")
    return {"id":remote,"status":status,"progress":value.get("progress"),
            "model_urls":{"glb":(value.get("output") or {}).get("model_url")}}
