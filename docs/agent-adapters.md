# 外部客户端发现与配色规划

协作中心只在本机探测。刷新清单不会发起生成。**已安装**表示在检查范围内找到程序，**可申请**表示本地条件满足且仍须本人逐单批准。只有已收到并校验结果的工单才证明该次调用成功。对外客户端主动连接本中心的方式见 [MCP 接入说明](agent-mcp.md)。

## 本机记录

2026 年 12 月 24 日在 Windows 独立副本核对。命令行入口检查进程的 `PATH`。桌面程序检查常用用户安装位置和 Windows 卸载注册信息，再确认可执行文件存在。未检出时仍有可能安装在其他位置。

| 客户端 | 官方入口 | 本机观察与调度范围 |
| --- | --- | --- |
| Codex | [非交互模式与结构化输出](https://developers.openai.com/codex/noninteractive/) | PATH 首项为 0.166.0，ChatGPT 已登录。默认登录目录存在全局指令，已阻止云端调度。 |
| Antigravity 桌面版和 CLI | [单次运行仅适用于 CLI](https://antigravity.google/docs/learn/permissions-and-unattended-runs/) | 桌面版 2.43.1 存在，未检出独立的 [agy 命令](https://antigravity.google/docs/cli/headless/)。两项分别展示，均未接入调度。 |
| Gemini CLI | [非交互模式](https://geminicli.com/docs/cli/headless/) | 未检出 `gemini`。 |
| Claude Code | [命令行参考](https://code.claude.com/docs/en/cli-reference) | 未检出 `claude`。 |
| DeepSeek | [API 认证](https://api-docs.deepseek.com/) | 未检出同名命令。未检查或使用 API 凭证。 |
| DeepSeek Harness | [官方仓库](https://github.com/deepseek-ai/deepseek-harness/)和[单任务运行说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.md) | 桌面端 0.2.2-rc.5 含 `dsh.cmd`。本机 PATH 未检出 `dsh`。没有启动该脚本、检查账户或验证其内置配置。 |
| Tripo | [官方开发工具](https://github.com/Tripo-Developer)及 [CLI 和 Harness 集成说明](https://github.com/Tripo-Developer/Tripo3D-Plugin-dsh/blob/master/README.md) | 未检出 `tripo`。原工作台的三维服务仍独立存在，协作中心不复用其凭证、不提交计费任务。 |

除 Codex 外，以上探测不启动程序。它们在本中心均无主动调度能力，第三方客户端可按各自的权限设置主动接入本地 MCP 服务。

## Codex 的本地条件

1. 适配器检查本机独立可执行文件、版本、`exec --help` 列出的隔离和输出参数，以及 `login status` 的 ChatGPT 登录状态。仅启用已通过下述回环验证的 0.166.0。CLI 升级后须先重验实际请求，不能单凭帮助文本判断工具是否关闭。
2. [全局指令的加载顺序](https://developers.openai.com/codex/guides/agents-md/)与项目指令分开。[上游实现](https://github.com/openai/codex/blob/main/codex-rs/core/src/agents_md_manager.rs)只将 `project_doc_max_bytes` 限制应用于项目文件。实测使用 `--ignore-user-config` 和零字节项目预算后，测试用户目录的全局指令标记仍会出现在请求内。适配器只检查 `AGENTS.override.md` 和 `AGENTS.md` 是否存在，任一存在就拒绝外发。
3. 如需隔离登录，可在**独立 PowerShell 窗口**中为 CLI 新建专用目录，在该窗口由本人通过官方登录完成授权。不要复制已有认证文件，也不要改动日常的全局指令。下列命令只设置当前进程环境，不包含密钥。

```powershell
$env:GUJIAN_CODEX_HOME = Join-Path $env:LOCALAPPDATA 'GujianCenter\Codex'
New-Item -ItemType Directory -Path $env:GUJIAN_CODEX_HOME -Force | Out-Null
$env:CODEX_HOME = $env:GUJIAN_CODEX_HOME
codex.exe login
codex.exe login status
```

在同一窗口启动独立协作中心，再刷新客户端。对已启动的服务，新窗口的环境设置不会生效。服务端只接受进程环境指定的目录，优先级为 `GUJIAN_CODEX_HOME`、`CODEX_HOME`、当前用户的 `.codex`。前端和 MCP 均不接收此路径。若系统管理员策略会附加指令或工具，请先由管理方复核出站内容，保留只用本地建模的选项。

## 单次审批的边界

- 只支持殿堂、斗拱和柱构件。工单进入审批后由本人确认。适配器启动前复查登录、全局指令和工单状态。取消或到达 120 秒终止本机进程。已发出的请求可能消耗额度，实际金额以供应商记录为准。
- 模型输入为固定配色说明和 `{"component":"dougong","width_m":1.25,"bays":1}` 形式的三个参数。不会附上照片、选区、截图、路径、项目标识、模型文件、标题、来源或备注。CLI 自行处理账户认证和协议元数据。适配器不读取认证文件，不转交环境中的 API 密钥、父进程令牌和代理配置。
- 在独立临时目录执行一次 `codex exec`，使用只读沙箱、临时会话和固定文本模型配置，关闭用户配置、规则、项目指令、记忆、工具、浏览器、插件、MCP、Shell 与子代理。依据 [Codex 配置参考](https://developers.openai.com/codex/config-reference/)设置请求及流式重连次数为零。标准输出、错误输出均丢弃。适配器仅接收不超过 4 KiB 的最终 JSON，再用严格类型校验。
- CLI 指定 `gpt-6.3-astra` 和 `ultra`。0.166.0 的本地回环请求在禁用子代理时实际序列化为 `reasoning.effort=max`。没有测试云端是否接受这一模型或使用何种推理档位。不会自动切换模型。
- 输出为 `palette` 和 `rationale` 两项。前者依次为木、瓦、石三组 0 至 255 的 RGB 整数，后者为 1 至 180 字的推测说明。建模端仅混合颜色，说明仅供审阅。配色不能用作历史原色的证据。

## 离线复验

```powershell
.\.venv\Scripts\python.exe -B -m pytest -q -rs backend/tests/test_collab_adapters.py --basetemp=work/test-adapters-temp
```

本机 18 项通过。最后两项使用实际 Codex CLI、临时用户目录和只监听 `127.0.0.1` 的模拟服务。每项测试中，模拟端各收到一条 `/responses` 请求，验证工具列表为空、输入仅有固定说明和三个参数、无认证头及测试私密标记。成功用例通过事件流返回固定样本，CLI 将其写入结果文件后由适配器校验。失败用例返回 HTTP 500 后未重试。缺少相应本机 CLI 时这两项跳过。其余测试覆盖未登录、版本和安全选项不符、全局指令、异常输出、取消与超时。**本次未提交真实云端生成。**
