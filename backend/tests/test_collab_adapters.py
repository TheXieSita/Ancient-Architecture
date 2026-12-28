"""No cloud calls. The real CLI test uses a fake home and a loopback-only provider."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
import shutil
import subprocess
import tempfile
from threading import Thread

from fastapi import HTTPException
import pytest

from backend.collab import adapters
from backend.collab.contracts import Draft


DRAFT = Draft(agent="codex", title="PRIVATE_TITLE", notes="PRIVATE_NOTE", region=42,
              source="c" * 32, component="dougong", width_m=1.25, bays=1)
ANSWER = {"palette": [[120, 35, 22], [44, 65, 67], [199, 202, 209]], "rationale": "木、瓦、石均为推测色。"}
PUBLIC_INPUT = {"component": "dougong", "width_m": 1.25, "bays": 1}


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setenv("GUJIAN_CODEX_HOME", str(tmp_path))
    monkeypatch.setattr(shutil, "which", lambda name: str(tmp_path / name))
    monkeypatch.setattr(adapters, "_desktop", lambda name, key: tmp_path)
    responses = {
        ("--version",): "codex-cli 0.166.0",
        ("exec", "--help"): " ".join((*adapters._REQUIRED, "read-only")),
        ("login", "status"): "Logged in using ChatGPT",
    }
    monkeypatch.setattr(adapters, "_probe", lambda exe, home, cwd, *args: responses[args])
    return responses


def test_inventory_never_equates_installation_with_dispatch(client, tmp_path):
    bin_dir = tmp_path / "resources/runtime/cli/bin"
    bin_dir.mkdir(parents=True)
    (bin_dir / "dsh.cmd").touch()
    found = {x["id"]: x for x in adapters.discover()}
    assert set(found) == {"codex", "agy", "antigravity", "dsh", "gemini", "claude", "deepseek", "tripo"}
    assert {key for key, item in found.items() if item["available"]} == {"codex"}
    assert "dsh.cmd" in found["dsh"]["detail"]
    assert "未验证" in found["codex"]["detail"]
    assert str(tmp_path) not in str(found)


@pytest.mark.parametrize("probe,value", [
    (("login", "status"), "Logged in using an API key: PRIVATE_KEY"),
    (("login", "status"), ""),
    (("--version",), "codex-cli 0.180.0-alpha.5.1"),
    (("exec", "--help"), "--sandbox read-only"),
])
def test_missing_prerequisite_blocks_call(client, probe, value):
    client[probe] = value
    with pytest.raises(HTTPException) as error:
        adapters.plan(DRAFT, lambda: False)
    assert error.value.status_code == 409
    assert "PRIVATE" not in error.value.detail


@pytest.mark.parametrize("name", ["AGENTS.md", "AGENTS.override.md"])
def test_global_instruction_file_blocks_even_after_discovery(client, tmp_path, name):
    assert adapters._codex().executable
    (tmp_path / name).write_text("PRIVATE_INSTRUCTIONS")
    with pytest.raises(HTTPException) as error:
        adapters.plan(DRAFT, lambda: False)
    assert "全局指令" in error.value.detail and "PRIVATE" not in error.value.detail


class Process:
    def __init__(self, result, running=False):
        self.stdin = BytesIO()
        self.returncode = None if running else 0
        self.result = result
        self.launched = False
        self.killed = False

    def __call__(self, args, **kwargs):
        assert not self.launched
        self.launched = True
        self.args = args
        self.kwargs = kwargs
        self.cwd = kwargs["cwd"]
        self.schema = json.loads((self.cwd / "schema.json").read_text())
        self.catalog = json.loads((self.cwd / "models.json").read_text())
        (self.cwd / "answer.json").write_bytes(self.result)
        return self

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.stdin.close()

    def poll(self):
        return self.returncode

    def wait(self, timeout):
        if self.returncode is None:
            raise subprocess.TimeoutExpired(self.args, timeout)

    def kill(self):
        self.killed, self.returncode = True, -1


def test_one_shot_closed_schema_and_filtered_payload(monkeypatch, client):
    for key in ("OPENAI_API_KEY", "GUJIAN_AGENT_TOKEN", "HTTPS_PROXY", "CODEX_ACCESS_TOKEN", "TRIPO_API_KEY"):
        monkeypatch.setenv(key, "PRIVATE_ENV")
    proc = Process(json.dumps(ANSWER).encode())
    monkeypatch.setattr(subprocess, "Popen", proc)
    monkeypatch.setattr(proc.stdin, "close", lambda: None)
    assert adapters.plan(DRAFT, lambda: False) == ANSWER
    assert json.loads(proc.stdin.getvalue()) == PUBLIC_INPUT
    assert "PRIVATE" not in str((proc.args, proc.kwargs["env"], proc.catalog))
    assert proc.kwargs["stderr"] == proc.kwargs["stdout"] == subprocess.DEVNULL
    assert proc.args[proc.args.index("--sandbox") + 1] == "read-only"
    assert proc.args[proc.args.index("--model") + 1] == "gpt-6.3-astra"
    assert 'model_reasoning_effort="ultra"' in proc.args
    assert "--ignore-user-config" in proc.args and "--ignore-rules" in proc.args
    assert "mcp_servers={}" in proc.args
    assert proc.schema["additionalProperties"] is False
    assert set(proc.schema["required"]) == {"palette", "rationale"}
    assert not proc.cwd.exists()


@pytest.mark.parametrize("bad", [
    {**ANSWER, "debug": "PRIVATE_OUTPUT"},
    {**ANSWER, "rationale": "  "},
    {**ANSWER, "palette": [[1, 2, 3]]},
    {**ANSWER, "palette": [[1, 2, True]] * 3},
    {**ANSWER, "palette": [[1, 2, 256]] * 3},
    "PRIVATE_OUTPUT" * 500,
])
def test_malformed_output_cannot_be_used_or_echoed(monkeypatch, client, bad):
    proc = Process(json.dumps(bad).encode())
    monkeypatch.setattr(subprocess, "Popen", proc)
    with pytest.raises(HTTPException) as error:
        adapters.plan(DRAFT, lambda: False)
    assert error.value.status_code == 502
    assert "PRIVATE" not in error.value.detail and not proc.cwd.exists()


@pytest.mark.parametrize("timeout", [False, True])
def test_abort_stops_process_and_drops_result(monkeypatch, client, timeout):
    proc = Process(json.dumps(ANSWER).encode(), running=True)
    monkeypatch.setattr(subprocess, "Popen", proc)
    monkeypatch.setattr(adapters, "monotonic", lambda: 121 if timeout and proc.launched else 0)
    with pytest.raises(HTTPException) as error:
        adapters.plan(DRAFT, lambda: not timeout and proc.launched)
    assert error.value.status_code == (504 if timeout else 409)
    assert proc.killed and not proc.cwd.exists()


@pytest.mark.parametrize("status", [200, 500])
def test_real_cli_sends_one_tool_free_request_only_to_loopback(monkeypatch, tmp_path, status):
    exe = shutil.which("codex.exe" if os.name == "nt" else "codex")
    if not exe:
        pytest.skip("未安装可进行回环验证的 Codex CLI")
    home = tmp_path / "isolated-home"
    home.mkdir()
    (tmp_path / "AGENTS.md").write_text("PRIVATE_INSTRUCTIONS")
    (home / "config.toml").write_text('developer_instructions="PRIVATE_CONFIG"')
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR") if k in os.environ}
    env.update({k: str(tmp_path) for k in ("TMP", "TEMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOME")})
    env["CODEX_HOME"] = str(home)
    monkeypatch.setattr(adapters, "_env", lambda _: env)
    if "codex-cli 0.166.0" not in adapters._probe(exe, home, str(tmp_path), "--version").splitlines():
        pytest.skip("仅对经过验证的 CLI 版本进行回环测试")
    monkeypatch.setattr(adapters, "_codex", lambda: adapters._Codex("offline", exe, home))
    calls = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers["content-length"])))
            calls.append((self.path, self.headers.get("Authorization"), data))
            self.send_response(status)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            if status == 200:
                text = json.dumps(ANSWER)
                item = {"id": "msg_123", "type": "message", "role": "assistant",
                        "content": [{"type": "output_text", "text": text}]}
                events = [
                    {"type": "response.created", "response": {"id": "r1"}},
                    {"type": "response.output_item.added", "item": {**item, "content": []}},
                    {"type": "response.output_text.delta", "delta": text},
                    {"type": "response.output_item.done", "item": item},
                    {"type": "response.completed", "response": {"id": "r1", "output": [item]}},
                ]
                for event in events:
                    self.wfile.write(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode())

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}"
        env.update(OPENAI_BASE_URL=url, HTTP_PROXY=url, HTTPS_PROXY=url, NO_PROXY="127.0.0.1")
        options = tuple(x.replace("requires_openai_auth=true", f'base_url="{url}",requires_openai_auth=false')
                        for x in adapters._OPTIONS)
        assert any(f'base_url="{url}"' in option for option in options)
        monkeypatch.setattr(adapters, "_OPTIONS", options)
        thread = Thread(target=server.serve_forever, args=(.05,), daemon=True)
        thread.start()
        try:
            if status == 200:
                assert adapters.plan(DRAFT, lambda: False) == ANSWER
            else:
                with pytest.raises(HTTPException) as error:
                    adapters.plan(DRAFT, lambda: False)
                assert error.value.status_code == 502
        finally:
            server.shutdown()
            thread.join()
    [(endpoint, auth, data)] = calls
    assert endpoint == "/responses" and auth is None
    assert data["model"] == "gpt-6.3-astra" and data["tools"] == []
    assert data["reasoning"]["effort"] == "max"
    assert data["text"]["format"]["strict"] is True
    instructions, prompt = data["input"]
    assert instructions["content"][0]["text"] == adapters._INSTRUCTIONS
    assert json.loads(prompt["content"][0]["text"]) == PUBLIC_INPUT
    assert "PRIVATE" not in str(data) and tmp_path.name not in str(data)
