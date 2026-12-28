# 古建修缮局 · Ancient Architecture

**中文** · [English](README.en.md) · [Windows 下载](../../releases/latest) · [许可](LICENSE)

古建修缮局是一套本地照片会勘工作台。你可以在古建筑照片上框选一处细节，用另一张照片核对位置，再把原图、裁剪、观察意见和人工复核结果放进同一份档案。

## 先试一个案例

打开「祈年殿案例」，在远景和近景中找出同一块匾额。对照两张裁剪图，看看保存的模型回答是否符合画面。再进入「数字档案」，选择「核对位置」，试着调整参考框。最后由你判断两张照片是否拍到了同一处。

这个案例、听雨书院的预算推演和三维展厅都可离线使用，无需模型密钥。教学模型用于理解构件关系，不能据此判断实际尺寸、历史原貌或结构安全。

## Windows 客户端

在[发布页](../../releases/latest)下载 x64 安装包和同名的 `.sha256` 校验文件。安装包未签名。在下载目录打开 PowerShell，运行下面的命令，确认结果和校验文件中的摘要一致后再安装。

```powershell
Get-FileHash .\gujian-1.0.0-windows-x64.exe -Algorithm SHA256
```

## 从源码运行

准备 Python 3.11 或更高版本、Node.js 22 和 npm。在项目根目录打开 PowerShell，依次执行以下命令。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
npm.cmd --prefix frontend ci --no-audit --no-fund
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe -m backend.local_server
```

打开[本机工作台](http://127.0.0.1:8000/)，按页面提示完成本机配对。下次启动只需执行最后一行。按 Ctrl+C 停止服务。

## 处理自己的照片

1. 在「照片会勘」导入已获授权的照片，框选要检查的构件。可以先保存选区并检查清晰度。
2. 需要补拍时，选择另一张照片，放大两处裁剪并记录判断。位置不确定时可以保留「无法确认」。
3. 在「数字档案」复查原始意见与人工校注，导出离线图文报告。分享前检查其中的照片和备注。

如需在线模型，请参考 [`.env.example`](.env.example) 在本机配置。调用外部服务可能发送图片或文字并产生费用。请勿提交本机配置、密钥、照片和数据库。

## 开发与验证

[后端](backend)使用 FastAPI 和 SQLite，[前端](frontend)使用 React、TypeScript 和 Three.js。[客户端](clients)包含 Windows 桌面壳。新建木作示意模型与独立质检需要本机 Blender。外部智能体请先阅读[接入指南](docs/agent-mcp.md)。

```powershell
.\.venv\Scripts\python.exe -m pytest -q backend/tests
npm.cmd --prefix frontend run test:unit
.\.venv\Scripts\python.exe scripts/verify_release.py
```

## 贡献者

**AI 开发助手** · [OpenAI Codex](https://github.com/codex) 和 [Google Antigravity](https://github.com/google-antigravity) 协助了本项目的开发。

## 许可与素材

本项目的原创代码及文档使用 [MIT + No Capture 1.1](LICENSE) 源码可见许可。第 2 节按行为规定排除条件。再分发时请保留完整许可和版权声明。第三方库和图片适用各自的许可，详见[第三方声明](docs/third-party-notices.md)、[祈年殿照片](frontend/public/examples/retake/SOURCE.md)和[金塘岛照片](frontend/public/examples/jintang/SOURCE.md)。
