# 从本机接入古建修缮局 MCP

MCP 是客户端发现和调用工具的协议。此处使用[官方 Python SDK 1.x](https://py.sdk.modelcontextprotocol.io/v1/) 的 [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio) 模式。客户端启动子进程，通过标准输入输出交换消息。无需给 MCP 另开端口。

## 本轮源码新增的实例核对

「连接与授权」中可复制 `GUJIAN_AGENT_INSTANCE`，与 `GUJIAN_AGENT_PORT` 和 `GUJIAN_AGENT_TOKEN` 一起指向同一次启动。实例编号可选。配置后，客户端会先发送一次性随机挑战，核对服务返回的证明，再发送项目令牌。重启后须换用新显示的编号。编号用于识别服务，不能代替项目授权，也不能阻止同一系统用户读取其本就能访问的资料。历史安装版功能以其实际版本为准。

普通模式提供 20 项项目工具和一份指南资源。独立工单模式只提供 `job_context`、`read_photo`、`job_build` 和 `job_inspect` 四个工具。工作台展示命令由目标页轮询并回传，只有返回 `succeeded` 且 `ok=true` 才算页面已执行。需要执行本机命令行工具时另查[调度注册表](../backend/collab/adapters.py)，MCP 兼容性不授予自动执行权限。

## 先让客户端了解项目

同一份[外部 Agent 操作指南](../AGENTS.md)有三种读取方式。能读本地项目的客户端可查看根目录文件。连接 MCP 时，初始化响应的 `instructions` 会引导客户端读取 `gujian://guide/AGENTS.md`，仅支持工具的客户端可以调用 `read_agent_guide({})`。两种在线读取都要求有效的项目读取授权。已读取的本地文件和客户端缓存无法通过撤权追回。不要在指南中填写密钥或私人资料。

「连接与授权」提供「下载 AGENTS.md」和「复制接入提示」。不同客户端对初始化提示的处理不同。首次接入后以「费用与审计」中的工具调用记录核对是否真正读取过指南。读过文件不等于有权执行任务。

## 桌面版连接

1. 启动「古建修缮局（协作版）」，打开「Agent 协作中心」并选定照片。在「连接与授权」中创建短期只读授权。需要控制当前页时，再按需勾选工作台权限并在目标页单独允许接管。
2. 在可信的本机客户端配置 stdio 连接。程序栏填「配置 MCP」显示的完整文件路径，文件位于安装目录的 `resources\service\gujian-service.exe`。参数栏只填 `--mcp`。使用内置程序即可，无需另装 Python，也不需要源码目录。
3. 在该连接的安全环境变量中设置 `GUJIAN_AGENT_PORT` 和 `GUJIAN_AGENT_TOKEN`。前者从当前窗口读取，后者为本次项目令牌。只给这个子进程注入令牌。先读使用指南再核对项目，测试结束后及时撤权。
4. 保持桌面端打开。重启时端口可能改变，请核对新端口后重启 MCP 子进程。桌面版不接受网页工作台的令牌。外部客户端不需要桌面配对码或桌面应用的内部访问凭证。

## 源码版快速核对

1. 启动本副本的「打开联动工作台.cmd」，确认端口为 `8000`，在工作台配对。测试建议先导入公开案例，只授予短期 `read`，保管仅显示一次的项目令牌。
2. 在可信的本机 PowerShell 运行以下命令。口令提示处输入刚签发的令牌。程序只显示工具名和读取结果是否成功。不要将令牌填入命令行、聊天、版本库或模型提示词。
3. 关闭客户端后，在工作台撤销测试授权。切换项目时另行授权并重启对应的子进程。避免将私密档案授权给会自动把调用结果发往云端的客户端。

```powershell
# 用解压或克隆后的实际项目根目录替换 <PROJECT_ROOT>
Set-Location -LiteralPath '<PROJECT_ROOT>'
$check = @"
import asyncio, getpass, sys
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

async def check():
    params = StdioServerParameters(
        command=sys.executable,
        args=['-m', 'backend.collab.mcp_server'],
        env={'GUJIAN_AGENT_TOKEN': getpass.getpass('Project token: '),
             'GUJIAN_AGENT_PORT': '8000'},
    )
    async with stdio_client(params) as (r, w), ClientSession(r, w) as client:
        await client.initialize()
        print([tool.name for tool in (await client.list_tools()).tools])
        guide = await client.call_tool('read_agent_guide', {})
        if guide.isError:
            print(guide.content[0].text)
            return
        print(guide.structuredContent['uri'], 'OK')
        result = await client.call_tool('project_context', {})
        print(result.content[0].text if result.isError else 'project_context OK')

asyncio.run(check())
"@
.\.venv\Scripts\python.exe -X utf8 -c $check
```

[其他 stdio 客户端](https://py.sdk.modelcontextprotocol.io/v1/client/) 配置使用同一组参数。工作目录为此副本根目录，程序为 `<PROJECT_ROOT>\.venv\Scripts\python.exe`，参数依次为 `-m` 和 `backend.collab.mcp_server`。在客户端的安全输入中为子进程注入环境变量 `GUJIAN_AGENT_TOKEN`，主工作台使用 `GUJIAN_AGENT_PORT=8000`。若连接[桌面独立预览](agent-ui-preview.md)，请改为 `GUJIAN_AGENT_PORT=8256` 并使用预览签发的令牌。无需授予客户端源码目录写入、终端执行或模型密钥权限。

若连接原独立预览，请使用对应副本、端口 `18437` 及该预览签发的授权。主项目与预览的令牌不可互用。

## 工具与权限

单张照片和它的选区构成一个项目。仅查档案需要 read，读取图像另需 photos。只读场景不用开放写工单、提建议或操作页面的能力。授予新的较小范围不会自动缩小既有授权。核对已有授权时留意活动任务，撤权会让对应的活动任务停止。


工具清单可被发现，读取项目成功才表明当前令牌有效。调用时不传项目、令牌、命令或路径。服务仅向 `127.0.0.1` 上指定端口的固定接口发起 POST，禁用环境代理和重定向。后端逐次检查项目、范围、有效期和撤销状态。

| 授权 | 工具 |
| --- | --- |
| `read` 必需 | `read_agent_guide`、`project_context`、`component_library`、`list_tasks`、`get_task`、`archive_report` |
| `photos` | `read_photo` 返回受限 JPEG 预览，可指定已有选区编号 |
| `models` | `list_versions`、`read_asset`、`import_glb` |
| `tasks` 与相应业务授权 | `create_task`、`edit_task_draft`、`control_task`。建模需 `models`，修缮建议需 `advice`，会勘、复核及报告需 `workflows` |
| `workbench` 与用户开启的页面 | `list_workbenches`、`control_workbench`、`get_workbench_command`。查看指定任务另需 `tasks`，展示版本另需 `models`。操作和回执见[工作台联动说明](agent-ui-preview.md)。 |
| `tasks` 加 `models` | `list_assignments`、`submit_plan`，限定为本项目中明确分给当前授权的任务 |
| `advice` | `draft_advice` 依据本地卡片与报告起草补采建议，`submit_advice` 单独记录建议与不确定性 |

新建草稿可调用 `create_task`，示例为 `{"key":"sample-draft-001","draft":{"title":"木柱示意","component":"column"},"run":false}`。重试同一次创建时复用原 key。编辑已有草稿使用下方的更新工具，另开工单才换新 key。控制操作限于 `run`、`cancel`、`pause`、`resume`。审批、授权、撤销、采用和拒绝版本均留在工作台。按版本读取产物时，`offset` 每次增加本块 Base64 解码后的字节数。单个 GLB 导入上限为 24 MiB。

内部建模进程专用 `GUJIAN_AGENT_WORKER=1`，仅列出 `job_context`、`read_photo`、`job_build`、`job_inspect`。后台单独签发绑定工单和尝试次数的令牌。建模调用上限 360 秒，其他工具 30 秒。调用超时后先查状态。遇到 401 请核对授权有效期和撤销记录，403 检查权限，409 刷新任务或版本。

## 修改草稿并核对工作台

`edit_task_draft` 支持本授权创建、未委派、未运行且无需审批的本地任务。操作范围和字段白名单见 [Agent 指南](../AGENTS.md)。下面是已有 `ClientSession` 中的调用片段，假定用户已要求修改这个草稿的标题。

```python
current = await client.call_tool("get_task", {"task_id": task_id})
if current.isError:
    raise RuntimeError("读取工单失败，请检查本次授权")
task = current.structuredContent
if task["status"] != "draft" or task["attempt"] != 0:
    raise RuntimeError("仅能更新未运行的草稿")
result = await client.call_tool("edit_task_draft", {
    "task_id": task["id"],
    "expected_updated": task["updated"],
    "changes": {"title": "斗拱 · 檐下复核"},
})
if result.isError:
    raise RuntimeError(result.content[0].text)
print(result.structuredContent["draft"]["title"])
```

如有版本冲突，重新对照原稿和人工改动。不能自动重试更新。获得 `workbench` 权限并由用户在目标页开启接管后，再用 `list_workbenches` 挑选支持 `show_task` 的页面。调用 `control_workbench` 后轮询 `get_workbench_command`，只有返回 `succeeded` 才算页面确认。

在「连接与授权 → 连接工作台」可核对当前接管页面、可用动作和最近 8 条 MCP 调用或页面回执。令牌处于有效期只表明有授权。该面板不会把未发起调用的外部客户端显示为在线。接管页转入后台会停止，单窗口切回中心可查看历史记录。

## 外部接单

1. 在「连接与授权」创建只对当前项目生效的授权，勾选任务和模型。希望外部读取照片时再单独勾选照片。授权工具返回给客户端的资料可能被该客户端转交给其服务商，接入前请核对客户端隐私与费用设置。
2. 在「新建任务」选择接单方名称，指定厅堂、立柱或斗拱，提交后状态为「待接单」。客户端使用 `list_assignments` 查看派给自己的任务。无需传项目 ID。返回值限于工单 ID、构件、总宽和开间。可用 `project_context` 查询本项目档案与最后一次上报的工作台页签、选区、版本和时间。该选择随进程重启清空。
3. 接单方给出木、瓦、石顺序的三组整数 RGB，调用 `submit_plan`。每张工单仅接收一次。示例参数如下，替换为实际任务 ID。

```json
{
  "task_id": "此处填入 list_assignments 返回的工单 ID",
  "palette": [[146, 77, 50], [63, 76, 82], [175, 168, 152]],
  "rationale": "木构用暖红褐，瓦面用青灰，石材用浅暖灰。均为推测示意。"
}
```

4. 协作中心将规划交给本机建模 Agent，按照片参考色与建议色混合。外部客户端用 `get_task`、`list_versions`、`read_asset` 验证结果。外部主动建模也可直接调用 `create_task`，以 `agent=blender` 在项目内建模。待接单状态不占执行槽，客户端不接单就不会擅自生成。到期或撤销将停止该授权下的在途任务。

### 可选的形制建议

前面的仅配色调用仍然有效。获准提出推测时，可在**同一次**提交中加入 `form` 对象。以下是厅堂的示意参数，数值只用于说明工具契约。

```json
{
  "component": "hall",
  "eave_ratio": 0.60,
  "eave_basis": "用较宽出檐方案对比遮蔽范围，取单间柱距的六成。",
  "rise_ratio": 0.70,
  "rise_basis": "用偏高的庑殿顶轮廓演示脊檐关系。",
  "uncertainty": "缺少侧立面与实测柱距，进深和脊高均待复核。"
}
```

| 原工单构件 | 比例字段及范围（含端点） | 必填分项依据 |
| --- | --- | --- |
| `hall` | 山面出檐 / 单间柱距 `eave_ratio` 0.46–0.64，板瓦脊檐高差 / 单间柱距 `rise_ratio` 0.56–0.74 | `eave_basis`、`rise_basis` |
| `column` | 含柱础和承盘的总高 / 总宽 `height_ratio` 3.8–5.2 | `height_basis` |
| `dougong` | 总深 / 总宽 `depth_ratio` 0.85–1.20 | `depth_basis` |

以上范围是本程序的演示约束，不能用于判断古建形制是否正确。每个比例须使用有限数值。每项依据和共同必填的 `uncertainty` 各为 1–300 字。构件不符、字段错用、缺项或越界会在排队前拒绝。总宽、开间、选区、照片权限和质检开关仍由原工单与授权决定。导入资产及单独的 Codex 配色适配器不接收形制建议。

完成时 `get_task` 的 `result.plan.form` 保留原建议及依据，`list_versions` 的 `quality` 提供目标值 `params.form` 和两个重开文件各自的网格实测比例 `measured_form`、`glb.measured_form`。详见[模型质量边界](agent-geometry.md)。质检通过后版本仍待人工审阅。

## 回归

在副本根目录运行 `.\.venv\Scripts\python.exe -B -m pytest backend/tests/test_collab_mcp.py -q --basetemp=work/mcp/pytest`。测试使用官方客户端启动真实 [MCP 服务进程](https://py.sdk.modelcontextprotocol.io/v1/low-level-server/)，以临时回环 HTTP 服务验证协议转发及拒绝行为，不访问本机项目数据库。
