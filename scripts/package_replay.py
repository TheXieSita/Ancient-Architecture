"""用本机已安装的 Vite 和白名单素材，生成双击即用的单文件祈年殿回放。"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
FRONT = ROOT / "frontend"
DEFAULT_OUTPUT = ROOT / "work/release/祈年殿会勘回放.html"

# 独立入口直接复用界面组件，不依赖工作台的分包文件、预加载标签或启动服务。
# Vite 只在内存中编译，避免清空或修改已经交付的 frontend/dist。
BUNDLE = r"""
import {build} from 'vite';
import {resolve} from 'node:path';
const entry = resolve('src/offline-replay.tsx').replaceAll('\\','/');
const source = `
  import {createRoot} from 'react-dom/client';
  import './styles/tokens.css';
  import './styles/base.css';
  import './styles/components.css';
  import {Sidebar} from './ui/Shell';
  import './styles/studio.css';
  import './styles/pageMotion.css';
  import './styles/museum.css';
  import './styles/agent-entry.css';
  import './features/desk/desk.css';
  import './features/desk/folio.css';
  import './features/desk/survey.css';
  import {CaseReplay} from './features/cases/CaseReplay';
  window.qinianOffline = JSON.parse(document.getElementById('archive').textContent);
  createRoot(document.getElementById('root')).render(
    <div className="app-layout" data-section="case">
      <Sidebar section="case" offline/>
      <div className="app-main"><CaseReplay/></div>
    </div>
  );
`;
const {output} = await build({
  configFile:false, envFile:false, publicDir:false, logLevel:'error', esbuild:{jsx:'automatic'},
  plugins:[{name:'offline-replay', resolveId(id) { if (id === entry) return entry; },
            load(id) { if (id === entry) return source; }}],
  build:{write:false, modulePreload:false, cssCodeSplit:false,
    // React.lazy only constructs a descriptor. Don't pull unused workbench panels
    // and their model viewer into the standalone replay.
    rollupOptions:{input:entry, treeshake:{manualPureFunctions:['lazy']},
                   output:{format:'iife', inlineDynamicImports:true}}},
});
const scripts = output.filter(f => f.type === 'chunk');
const styles = output.filter(f => f.type === 'asset' && f.fileName.endsWith('.css'));
const js = scripts[0];
if (scripts.length !== 1 || styles.length !== 1 || js.imports.length ||
    js.dynamicImports.length || js.referencedFiles.length)
  throw Error('离线回放必须只依赖一个入口和一个样式表。');
const css = String(styles[0].source);
if (output.some(f => js.code.includes(f.fileName) || css.includes(f.fileName)) ||
    /@import\b|url\s*\(/i.test(css))
  throw Error('离线入口仍有额外资源引用，请核对回放组件。');
process.stdout.write(JSON.stringify({code:js.code, css}));
"""

# 离线标题没有首页链接和第二行工作台导航。保留印章和署名的单行布局。
REPLAY_STYLE = """
.mast {display:flex; align-items:center; padding-inline:var(--gutter)}
.mast .offline-tag {margin-left:auto;white-space:nowrap}
@media (max-width:359px) {.mast .sidebar-brand{gap:5px}.mast .brand-name{font-size:16px;letter-spacing:.05em}}
.mast .sidebar-brand {display:inline-flex; align-items:center; white-space:nowrap}
.mast .seal {flex:none}
.mast .seal svg {display:block; width:100%; height:100%}
.mast .offline-tag {color:var(--ink-2); font-size:14px}
@media (max-width:960px) {:root {--mast-height:56px}}
"""


def archive():
    folder = FRONT / "public/examples/qinian"
    record = json.loads((folder / "record.json").read_text(encoding="utf-8"))
    assets = record["assets"]
    photos = ("wide", "near")
    if len(assets) != len(photos):
        raise ValueError("回放需要远景和近景各一张。")
    images = {}
    for stem, item in zip(photos, assets):
        for role, filename, checksum in (("original", stem + ".jpg", "photo_id"),
                                          ("crop", stem + "-crop.png", "crop_sha256")):
            content = (folder / filename).read_bytes()
            if item[role] != filename or hashlib.sha256(content).hexdigest() != item[checksum]:
                raise ValueError(f"素材与档案不一致：{filename}")
            images[filename] = base64.b64encode(content).decode("ascii")
    data = json.dumps({"record": record, "images": images}, ensure_ascii=False, separators=(",", ":"))
    return data.replace("<", "\\u003c")


def pack(out: Path = DEFAULT_OUTPUT):
    if out.exists():
        raise FileExistsError(f"已有回放，请用 --output 指定新文件：{out}")
    data = archive()
    compiled = subprocess.run(
        ["node", "--input-type=module", "-"], cwd=FRONT, input=BUNDLE,
        encoding="utf-8", stdout=subprocess.PIPE, check=True,
    )
    bundle = json.loads(compiled.stdout)
    code = re.sub(r"</script", r"<\\/script", bundle["code"], flags=re.I)
    css = re.sub(r"</style", r"<\\/style", bundle["css"], flags=re.I)
    digest = base64.b64encode(hashlib.sha256(code.encode("utf-8")).digest()).decode("ascii")
    notices = (ROOT / "docs/third-party-notices.md").read_text(encoding="utf-8").replace("--", "—")
    html = f"""<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src blob: data:; style-src 'unsafe-inline'; script-src 'sha256-{digest}'">
<title>祈年殿正面匾额 · 古建修缮局离线会勘档案</title>
<style>{css}{REPLAY_STYLE}</style>
</head><body>
<div id="root"></div>
<script id="archive" type="application/json">{data}</script>
<script>{code}</script>
</body></html>
<!--
{notices}
-->
"""
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(html)
    print(out, out.stat().st_size, "bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="指定新的离线 HTML 文件路径")
    pack(parser.parse_args().output)
