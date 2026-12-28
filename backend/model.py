"""两种 HTTP 协议适配；密钥与模型的内部输出只保留在服务端内存。"""
from .http_boundary import limited_request
from .settings import settings, vision_timeout
import json
import asyncio
import socket
import ssl
import re
import httpx
from .engine import RuleError

class ModelError(RuleError): pass

def connection_message(error):
    chain=[];cause=error
    while cause is not None and len(chain)<8:
        chain.append(cause);cause=cause.__cause__ or cause.__context__
    if any(isinstance(e,ssl.SSLCertVerificationError) for e in chain):
        return "读图服务TLS证书校验失败，请检查系统时间或代理证书；未关闭安全校验。"
    if any(isinstance(e,socket.gaierror) for e in chain):
        return "读图服务域名解析失败，请检查网络与DNS。尚未获得模型返回。"
    if isinstance(error,httpx.ConnectTimeout):
        return "连接读图服务超时（ConnectTimeout），一次连接重试后仍未连通；这不是密钥认证失败。请稍后重试。"
    if isinstance(error,httpx.ConnectError):
        return "无法建立读图连接（ConnectError），一次连接重试后仍失败。请检查网络、代理或服务可用性；尚未获得模型返回。"
    if isinstance(error,httpx.TimeoutException):
        return "读图请求传输或等待响应超时，未自动重发请求。请稍后手动重试。"
    return "读图连接中断（"+type(error).__name__+"），未自动重发请求。尚未获得完整模型返回，请稍后重试。"


def parse_vision_json(text):
    if not isinstance(text, str):
        raise ValueError("视觉模型未返回文本。")
    fenced = re.fullmatch(r"```(?:json)?[ \t]*\r?\n(.*?)\r?\n```", text.strip(), re.I | re.S)
    return json.loads(fenced.group(1) if fenced else text)


class HTTPModel:
    def __init__(self, *, vision=False):
        config = settings()
        self.base=config.get("MODEL_BASE_URL","https://api.openai.com/v1").rstrip("/")
        self.key=config.get("MODEL_API_KEY","")
        self.name=config.get("MODEL_NAME","")
        self.schema_output = vision and config.get("VISION_STRUCTURED_OUTPUT") == "1"
        if vision:
            vision_base = (config.get("VISION_BASE_URL") or self.base).rstrip("/")
            # Never forward the text provider's secret to a different endpoint.
            self.key = config.get("VISION_API_KEY") or (self.key if vision_base == self.base else "")
            self.base = vision_base
            self.name = config.get("VISION_MODEL_NAME") or self.name
            if not self.key:
                raise ModelError("尚未配置模型密钥（MODEL_API_KEY）。请在设置中选择支持读图的视觉模型。")
            if not self.name:
                raise ModelError("服务端尚未指定读图模型。请配置 VISION_MODEL_NAME 或 MODEL_NAME，保存后再次点击“开始观察”。")
        self.style=(config.get("VISION_API_STYLE") if vision else None) or config.get("MODEL_API_STYLE","responses")
        if not self.key or not self.name:
            raise ModelError("AI 模式尚未配置 MODEL_API_KEY 与 MODEL_NAME。请配置服务端 .env，或切换示例演示 / 规则操作。")
        if self.style not in ("responses","chat"):
            raise ModelError("MODEL_API_STYLE 仅支持 responses 或 chat。")
        self.history=[]
        self.retry_connect=True
        self.last_usage={}

    def start(self,system,user):
        self.history=[{"role":"system","content":system},{"role":"user","content":user}]

    def feedback(self,text):
        self.history.append({"role":"user","content":text})

    def tool_result(self,call_id,result):
        content=json.dumps(result,ensure_ascii=False)
        if self.style=="chat":
            self.history.append({"role":"tool","tool_call_id":call_id,"content":content})
        else:
            self.history.append({"type":"function_call_output","call_id":call_id,"output":content})

    async def _post(self, endpoint, payload, timeout):
        headers={"Authorization": "Bearer " + self.key}
        if self.base=="https://api.anthropic.com/v1" and settings().get("ANTHROPIC_WORKSPACE_ID"):
            headers["anthropic-workspace-id"]=settings()["ANTHROPIC_WORKSPACE_ID"]
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout,connect=min(10,timeout/2)), follow_redirects=False) as client:
            for attempt in range(2):
                try:
                    return await limited_request(client, 'POST', self.base + endpoint,headers=headers,json=payload)
                except (httpx.ConnectError,httpx.ConnectTimeout):
                    # Only connection establishment failed: no request body was sent.
                    # Read/write failures or HTTP responses must never trigger replay.
                    if attempt or not self.retry_connect: raise
                    await asyncio.sleep(0.25)

    async def describe_image(self, image_url, instructions, *, crop_url=None, label=None, output_schema=None, extra_images=()):
        if self.style == "chat":
            endpoint = "/chat/completions"
            content = [{"type": "text", "text": label or "请观察随附照片。"},
                       {"type": "image_url", "image_url": {"url": image_url}}]
            if crop_url:
                content.append({"type":"image_url","image_url":{"url":crop_url}})
            content.extend({"type":"image_url","image_url":{"url":url}} for url in extra_images)
            payload = {"model": self.name, "messages": [
                {"role": "system", "content": instructions},
                {"role": "user", "content": content},
            ]}
        else:
            endpoint = "/responses"
            content = [{"type": "input_text", "text": label or "请观察随附照片。"},
                       {"type": "input_image", "image_url": image_url}]
            if crop_url:
                content.append({"type":"input_image","image_url":crop_url})
            content.extend({"type":"input_image","image_url":url} for url in extra_images)
            payload = {"model": self.name, "instructions": instructions, "store": False,
                       "input": [{"role": "user", "content": content}]}
        if output_schema and self.schema_output:
            spec = {"name":"survey_opinion","strict":True,"schema":output_schema}
            if self.style == "chat":
                payload["response_format"] = {"type":"json_schema","json_schema":spec}
            else:
                payload["text"] = {"format":{"type":"json_schema",**spec}}
        try:
            response = await self._post(endpoint, payload, timeout=vision_timeout())
            status = response.status_code
            if status >= 400:
                reasons = {
                    400: "供应商拒绝了含图请求，请确认模型支持读图和当前协议。",
                    401: "模型密钥未通过认证，请检查服务端配置。",
                    403: "当前密钥没有调用该模型的权限。",
                    404: "找不到所配置的模型或接口地址。",
                    413: "供应商认为图片过大，请缩小照片。",
                    415: "模型接口不接受此图片格式。",
                    422: "供应商无法处理此图像输入，请检查模型与协议。",
                    429: "模型额度不足或请求频率过高。",
                }
                raise ModelError(f"模型接口 HTTP {status}。" + reasons.get(status, "模型服务暂时不可用。"))
            data = response.json()
            if not isinstance(data, dict):
                raise ModelError("读图接口响应格式异常，请检查所选协议。")
            self.last_usage = data.get("usage") or {}
            if self.style == "chat":
                return data["choices"][0]["message"]["content"]
            return "".join(part["text"] for item in data["output"] if item["type"] == "message"
                           for part in item.get("content", []) if part["type"] == "output_text")
        except ModelError:
            raise
        except httpx.HTTPError as exc:
            raise ModelError(connection_message(exc)) from None
        except (ValueError, KeyError, IndexError, TypeError):
            raise ModelError("读图接口响应格式异常，请检查所选协议。") from None

    async def complete(self,specs,require_tool=False):
        if self.style=="chat":
            payload={"model":self.name,"messages":self.history,"tools":[{"type":"function","function":s} for s in specs],
                     "tool_choice":"required" if require_tool else "auto","max_completion_tokens":1800}
            if self.base in ("https://api.deepseek.com","https://api.deepseek.com/v1"):
                payload["max_tokens"]=payload.pop("max_completion_tokens")
                payload["thinking"]={"type":"disabled"}
            endpoint="/chat/completions"
        else:
            payload={"model":self.name,"input":self.history,"tools":[{"type":"function",**s} for s in specs],
                     "tool_choice":"required" if require_tool else "auto","max_output_tokens":2400,"store":False}
            endpoint="/responses"
        try:
            r=await self._post(endpoint,payload,timeout=20)
            if r.status_code>=400:
                raise ModelError(f"模型接口返回 HTTP {r.status_code}。请检查密钥、模型名和协议能力；可切换示例演示。")
            if len(r.content)>1000000: raise ModelError("模型响应过大，已停止。")
            data=r.json()
            if self.style=="chat":
                msg=data["choices"][0]["message"]
                # 不保存 reasoning_content 或供应商额外字段。
                entry={"role":"assistant","content":msg.get("content")}
                if msg.get("tool_calls"): entry["tool_calls"]=msg["tool_calls"]
                self.history.append(entry)
                calls=[{"id":c["id"],"name":c["function"]["name"],"arguments":c["function"]["arguments"]} for c in msg.get("tool_calls",[])]
                return {"content":msg.get("content") or "","calls":calls}
            # reasoning 项仅用于下一次原生协议请求，不传前端、不写日志。
            self.history.extend(data["output"])
            calls=[{"id":x["call_id"],"name":x["name"],"arguments":x["arguments"]} for x in data["output"] if x["type"]=="function_call"]
            content="".join(c.get("text","") for x in data["output"] if x["type"]=="message" for c in x.get("content",[]) if c.get("type")=="output_text")
            return {"content":content,"calls":calls}
        except ModelError:
            raise
        except httpx.TimeoutException:
            raise ModelError("模型请求超过 20 秒，已停止。可重试或切换示例演示。") from None
        except (httpx.HTTPError,ValueError,KeyError,TypeError,IndexError,AttributeError):
            raise ModelError("模型接口连接失败或不支持当前工具协议。请检查配置；可切换示例演示。") from None
