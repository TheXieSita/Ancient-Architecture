# Ancient Architecture · Heritage Conservation Studio

[中文](README.md) · **English** · [Windows download](../../releases/latest) · [License](LICENSE)

Ancient Architecture is a local workspace for reviewing photographs of historic buildings. Mark a detail, locate it in a second photograph and keep the original images, crops, observations and human corrections together.

## Try a case

Open **祈年殿案例** (Temple of Heaven). Find the same plaque in the wide shot and the close-up. Compare the crops with the saved model response. In **数字档案** (Archive), select **核对位置** (Check position) and adjust the suggested box. You decide whether the photographs show the same feature.

The interface is in Chinese. The example, budget simulation and 3D gallery work offline without API keys. The teaching models illustrate how components fit together. They cannot establish actual dimensions, historical appearance or structural safety.

## Windows client

Download the x64 installer and its matching `.sha256` file from [Releases](../../releases/latest). The installer is unsigned. In PowerShell, run the following command in your download folder and compare the digest with the checksum file before installing.

```powershell
Get-FileHash .\gujian-1.0.0-windows-x64.exe -Algorithm SHA256
```

## Run from source

Install Python 3.11 or later, Node.js 22 and npm. Open PowerShell in the repository root.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
npm.cmd --prefix frontend ci --no-audit --no-fund
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe -m backend.local_server
```

Open the [local workspace](http://127.0.0.1:8000/) and follow the pairing instructions. For subsequent sessions, run only the last command. Press Ctrl+C to stop the service.

## Review your photographs

1. In **照片会勘** (Photo survey), import a photograph you have permission to use. Mark a feature and check its clarity before requesting an observation.
2. Add a second photograph and compare both crops at higher magnification. Choose **无法确认** (Uncertain) if the views cannot be matched reliably.
3. Reopen the archive, review the original observations and corrections, then export an illustrated offline report. Check the photographs and notes before sharing.

For optional online models, configure a local environment file using [`.env.example`](.env.example). External providers may receive text or images and charge for requests. Keep keys, local settings, personal photos and databases out of version control.

## Development and checks

The [backend](backend) uses FastAPI and SQLite. The [frontend](frontend) uses React, TypeScript and Three.js. Desktop packaging lives in [clients](clients). Creating and independently checking timber models requires Blender. External agents should read the [integration guide](docs/agent-mcp.md).

```powershell
.\.venv\Scripts\python.exe -m pytest -q backend/tests
npm.cmd --prefix frontend run test:unit
.\.venv\Scripts\python.exe scripts/verify_release.py
```

## Contributors

**AI development assistants** · [OpenAI Codex](https://github.com/codex) and [Google Antigravity](https://github.com/google-antigravity) helped develop this project.

## License and credits

Original code and documentation use the source-available [MIT + No Capture 1.1 license](LICENSE). Section 2 defines exclusions based on conduct. Keep the complete license and copyright notice when redistributing. Third-party libraries and photographs retain their own terms. See [notices](docs/third-party-notices.md), [Temple of Heaven credits](frontend/public/examples/retake/SOURCE.md) and [Jintang Island credits](frontend/public/examples/jintang/SOURCE.md).
