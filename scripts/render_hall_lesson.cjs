// One self-contained classroom edition. Never start Vite or read a local .env.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFile, writeFile, mkdir, realpath } = require('node:fs/promises');
const { resolve, dirname, join } = require('node:path');
const root = resolve(__dirname, '..');
const front = join(root, 'frontend');
const modules = join(front, 'node_modules');
const entry = join(front, 'src/features/viewer/OfflineHall.tsx');
const output = join(root, 'work/round3/听雨轩拆解课.html');
const hash = (input, encoding = 'hex') => createHash('sha256').update(input).digest(encoding);
const modelName = 'song-hall-mobile.glb';
const inputs = {
  [modelName]: '2aa3d2855d111bab9b4820416cca62b97ae5a627a215fcdbc13df1383f40c695',
  'hall-ink.hdr': '737202a7c9d95fe5bd2cac83a3442864abe84cfbb5620572846aac147c310007',
  'hall-paper.hdr': 'a801ef7c0f7c966838b952554ed7bdf3a4e531d799c89f8e8c2c0ac43109fb60',
  'hall-mist.hdr': '28ea435690b4e349b15c436efa881f67e069c37c18fbab33092a0491b2e07f5f',
  'hall-dusk.hdr': '7e2f5a7cea2ee4ed7953ddfd2c84f3e395ef458103d45ddcce9fc2e7688031ae',
  'hall-night.hdr': 'a6249d1fdb7239ff0acc51778a8d3531dc17e911b20ec5c516022158caeae7c6',
};

async function materials() {
  const files = {};
  for (const [name, digest] of Object.entries(inputs)) {
    const path = join(front, 'public/examples', name);
    assert.equal(await realpath(path), path);
    const file = await readFile(path);
    assert.equal(hash(file), digest, '请核对教学素材 ' + name);
    if (name === modelName) {
      assert.equal(file.toString('ascii', 0, 4), 'glTF');
      assert.equal(file.readUInt32LE(8), file.length);
      const glb = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
      assert.equal(glb.asset.version, '2.0');
      assert.deepEqual(glb.animations.map(a => a.name), ['Study']);
      assert.ok(!glb.extensionsUsed?.length && !glb.extensionsRequired?.length);
      assert.ok(glb.buffers.length === 1 && !('uri' in glb.buffers[0]));
      assert.ok(glb.images.length === 30 && glb.images.every(i =>
        Number.isInteger(i.bufferView) && !('uri' in i) && /^image\/(jpeg|png)$/.test(i.mimeType)));
    }
    files[name] = file.toString('base64');
  }
  return JSON.stringify(files);
}

// Only transform this build's inputs in memory. A changed adapter seam must break
// the build instead of silently enabling an app route, preload or a remote decoder.
function once(source, from, to) {
  assert.equal(source.split(from).length, 2, '请核对离线适配位置 ' + from);
  return source.replace(from, () => to);
}
const classroom = {
  name: 'hall-classroom',
  setup(build) {
    build.onResolve({ filter: /^(\.\.\/\.\.\/lib\/native|\.\/loadViewer)$/ }, args => {
      if (dirname(args.importer) === dirname(entry)) return { path: entry };
    });
    build.onLoad({ filter: /[\\/]src[\\/]features[\\/]lingling[\\/]scene\.ts$/ }, () =>
      ({ contents: 'export function useAssistantScene() {}' }));
    build.onLoad({ filter: /[\\/]viewer[\\/]viewerState\.ts$/ }, async ({ path }) => ({
      loader: 'ts',
      contents: once(await readFile(path, 'utf8'), "new URL('./hall-poster.webp', import.meta.url).href", "''"),
    }));
    build.onLoad({ filter: /[\\/]viewer[\\/]Viewer\.tsx$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8');
      source = once(source, '<link rel="preload" as="fetch" href={url} crossOrigin="anonymous" />', 'null');
      source = once(source, '<img className="viewer-poster" src={HALL_POSTER} alt="" fetchPriority="high" />', '');
      source = once(source, 'useModelLifecycle(state, controls);', 'useModelLifecycle(state, controls); useLessonReading(state);');
      return { loader: 'tsx', contents: "import {useLessonReading} from './OfflineHall';\n" + source };
    });
    build.onLoad({ filter: /[\\/]viewer[\\/]ViewerPanel\.tsx$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8');
      source = once(source, 'href={url}', 'href={downloadModel}');
      source = once(source, 'download="古建外观.glb"', 'download="song-hall-mobile.glb"');
      source = once(source, 'retry((n) => n + 1)', 'location.reload()');
      return { loader: 'tsx', contents: "import {downloadModel} from './OfflineHall';\n" + source };
    });

    // Only JPG/PNG bufferViews are present. Use the loader's built-in <img>
    // path for them so the classroom never needs fetch(), even for blob:.
    build.onLoad({ filter: /[\\/]three[\\/]examples[\\/]jsm[\\/]loaders[\\/]GLTFLoader\.js$/ },
      async ({ path }) => ({ contents: once(await readFile(path, 'utf8'),
        'new ImageBitmapLoader( this.options.manager )', 'new TextureLoader( this.options.manager )') }));
    // The public model is uncompressed. Exclude the auto-starting Wasm module.
    build.onLoad({ filter: /[\\/]meshopt_decoder\.module\.js$/ }, () =>
      ({ contents: 'export const MeshoptDecoder = {supported:false};' }));
    build.onLoad({ filter: /[\\/]model-viewer[\\/]lib[\\/]features[\\/]loading\.js$/ }, async ({ path }) => {
      const contents = (await readFile(path, 'utf8')).replace(
        /(const DEFAULT_\w+_LOCATION = )'https:\/\/[^']+';/g, "$1'';");
      assert.doesNotMatch(contents, /https:\/\/(?:www\.gstatic\.com|cdn\.jsdelivr\.net)/);
      return { contents };
    });
  },
};

async function bundle(payload) {
  const { build } = require(join(modules, 'esbuild'));
  const result = await build({
    absWorkingDir: front, bundle: true, entryPoints: [entry], outfile: 'offline-hall.js',
    target: 'es2022', format: 'iife', platform: 'browser', write: false, metafile: true,
    minify: true, charset: 'utf8', jsx: 'automatic', legalComments: 'inline',
    define: {
      'process.env.NODE_ENV': '"production"',
      __HALL_DIGEST__: JSON.stringify(hash(payload)),
      __MODEL_DIGEST__: JSON.stringify(inputs[modelName]),
    },
    plugins: [classroom],
  });
  const files = result.outputFiles;
  assert.equal(files.length, 2);
  const js = files.find(f => f.path.endsWith('.js')).text.replace(/\r\n?/g, '\n');
  const css = files.find(f => f.path.endsWith('.css')).text.replace(/\r\n?/g, '\n');
  assert.doesNotMatch(js, /<\/script|(?:www\.gstatic\.com|cdn\.jsdelivr\.net)|\blocalStorage\b|\bsessionStorage\b/i);
  assert.doesNotMatch(css, /<\/style|url\s*\(|@import/i);
  const paths = Object.keys(result.metafile.inputs);
  const packages = new Set();
  for (const path of paths) {
    if (path.startsWith('src/')) {
      assert.match(path, /^src\/(features\/(viewer|lingling)\/|ui\/|styles\/|lib\/crypto\.ts$)/);
    } else {
      const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1];
      assert.ok(name, '请核对依赖路径 ' + path);
      packages.add(name);
    }
  }
  for (const feature of ['Viewer.tsx', 'ViewerPanel.tsx', 'useModelLifecycle.ts', 'useHallEffects.ts', 'useCameraControls.ts']) {
    assert.ok(paths.includes('src/features/viewer/' + feature));
  }
  const notices = ['古建修缮局 · 听雨轩拆解课\n原创教学模型由 scripts/build_song_hall.py 生成，五个环境光文件由 scripts/hall_light.py 生成。',
    'Offline edition modifications: Three.js GLTFLoader uses TextureLoader for embedded JPEG/PNG; ' +
    'unused Meshopt disabled. @google/model-viewer optional CDN decoder defaults removed.'];
  for (const name of [...packages].sort()) {
    const dir = join(modules, name);
    const { version } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    notices.push(name + ' ' + version + '\n' + await readFile(join(dir, 'LICENSE'), 'utf8'));
  }
  // Lit places its built-in stylesheet in model-viewer's shadow root.
  const template = await readFile(join(modules, '@google/model-viewer/lib/template.js'), 'utf8');
  const shadow = template.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\r\n?/g, '\n');
  return { js, css, shadow, notices: notices.join('\n\n') };
}

async function render(out = output) {
  const payload = await materials();
  const { js, css, shadow, notices } = await bundle(payload);
  const csp = "default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; " +
    "img-src blob:; style-src 'sha256-" + hash(css, 'base64') + "' 'sha256-" + hash(shadow, 'base64') +
    "'; script-src 'sha256-" + hash(js, 'base64') + "'";
  const html = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">',
    '<title>听雨轩拆解课 · 古建修缮局</title><style>' + css + '</style></head><body>',
    '<div id="root"><p role="status">正在核对离线模型。若一直停在这里，请用浏览器打开完整 HTML 文件并启用脚本。</p></div>',
    '<script id="hall-files" type="application/json">' + payload + '</script>',
    '<script>' + js + '</script>',
    '<template id="hall-licenses">' + notices.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</template>',
    '</body></html>', '',
  ].join('\n');
  assert.ok(Buffer.byteLength(html) < 11 * 1024 * 1024, '请复核离线课堂体积');
  await mkdir(dirname(out), { recursive: true });
  try { await writeFile(out, html, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (hash(await readFile(out)) !== hash(html)) throw Error('文件已存在，请另选一个全新 HTML 路径。');
  }
  console.log(out, Buffer.byteLength(html), 'bytes', hash(html));
}

if (require.main === module) {
  assert.ok(process.argv.length <= 3, '用法 node scripts/render_hall_lesson.cjs [全新输出文件.html]');
  const path = resolve(process.argv[2] || output);
  assert.match(path, /\.html$/i);
  render(path).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { inputs, output, render };
