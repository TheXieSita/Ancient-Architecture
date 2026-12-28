"""只模拟供应商HTTP契约，不声称完成真实密钥调用。"""
import asyncio
import json
import httpx
import pytest
from backend.model import HTTPModel, ModelError
from backend.agents import tool_specs

@pytest.fixture
def config(monkeypatch):
    monkeypatch.setenv("MODEL_API_KEY","test-only-key")
    monkeypatch.setenv("MODEL_NAME","test-only-model")
    monkeypatch.setenv("MODEL_BASE_URL","https://model.invalid/v1")
    return monkeypatch

def mock_client(monkeypatch,handler):
    original=httpx.AsyncClient
    monkeypatch.setattr(httpx,"AsyncClient",lambda **kw:original(transport=httpx.MockTransport(handler),**kw))

@pytest.mark.parametrize("style",["responses","chat"])
def test_native_tool_roundtrip(config,style):
    config.setenv("MODEL_API_STYLE",style)
    requests=[]
    def handler(request):
        payload=json.loads(request.content)
        requests.append(payload)
        assert request.headers["authorization"]=="Bearer test-only-key"
        if len(requests)==1:
            if style=="chat":
                return httpx.Response(200,json={"choices":[{"message":{"content":None,"reasoning_content":"PRIVATE_REASONING","tool_calls":[{"type":"function","id":"call-1","function":{"name":"read_state","arguments":"{}"}}]}}]})
            return httpx.Response(200,json={"output":[{"type":"reasoning","id":"r1","summary":[]},{"type":"function_call","call_id":"call-1","name":"read_state","arguments":"{}","id":"f1"}]})
        if style=="chat":
            assert payload["messages"][-1]["role"]=="tool"
            return httpx.Response(200,json={"choices":[{"message":{"content":"{}", "reasoning_content":"PRIVATE_REASONING"}}]})
        assert payload["input"][-1]["type"]=="function_call_output"
        return httpx.Response(200,json={"output":[{"type":"message","content":[{"type":"output_text","text":"{}"}]}]})
    mock_client(config,handler)
    model=HTTPModel();model.start("系统","公开证据")
    async def check():
        r=await model.complete(tool_specs(),True)
        assert r["calls"][0]["name"]=="read_state"
        assert "PRIVATE_REASONING" not in str(r)
        model.tool_result("call-1",{"status":"正常"})
        result=await model.complete(tool_specs())
        assert result=={"content":"{}","calls":[]}
    asyncio.run(check())
    assert len(requests)==2

@pytest.mark.parametrize("status",[400,401,429,500])
def test_http_errors_do_not_expose_provider_body(config,status):
    mock_client(config,lambda r:httpx.Response(status,json={"error":"secret-provider-body"}))
    model=HTTPModel();model.start("","")
    with pytest.raises(ModelError,match="HTTP "+str(status)) as exc: asyncio.run(model.complete(tool_specs()))
    assert "secret-provider-body" not in str(exc.value)

def test_malformed_response_and_timeout(config):
    mock_client(config,lambda r:httpx.Response(200,json={"choices":[]}))
    config.setenv("MODEL_API_STYLE","chat")
    m=HTTPModel();m.start("","")
    with pytest.raises(ModelError): asyncio.run(m.complete(tool_specs()))


@pytest.mark.parametrize('failure,expected',[(httpx.ConnectError,2),(httpx.ConnectTimeout,2),(httpx.ReadTimeout,1),(httpx.ReadError,1)])
def test_network_errors_safe_and_bounded(config,failure,expected):
    config.setenv('MODEL_API_STYLE','chat');calls=[]
    def handler(request):
        calls.append(request)
        raise failure('secret-provider-text and test-only-key',request=request)
    mock_client(config,handler)
    with pytest.raises(ModelError) as exc:
        asyncio.run(HTTPModel(vision=True).describe_image('data:image/png;base64,eA==','observe'))
    assert len(calls)==expected
    assert 'test-only-key' not in str(exc.value) and 'secret-provider-text' not in str(exc.value)
    assert '校验失败' not in str(exc.value)


def test_connection_retry_then_success(config):
    config.setenv('MODEL_API_STYLE','chat');calls=[]
    def handler(request):
        calls.append(request)
        if len(calls)==1:raise httpx.ConnectError('temporary',request=request)
        return httpx.Response(200,json={'choices':[{'message':{'content':'{}'}}]})
    mock_client(config,handler)
    assert asyncio.run(HTTPModel(vision=True).describe_image('data:image/png;base64,eA==','observe'))=='{}'
    assert len(calls)==2
