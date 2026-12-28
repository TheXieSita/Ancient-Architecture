// Run from frontend after a production build with an isolated local server.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:8171';
const bundle = fs.readdirSync('dist/assets').find((f) => /^model-viewer\.min-.*\.js$/.test(f));
if (!bundle) throw Error('Please build the app first.');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const file of process.argv.slice(2)) {
    const src = path.resolve(file);
    const content = fs.readFileSync(src);
    const doc = JSON.parse(content.subarray(20, 20 + content.readUInt32LE(12)).toString());
    let triangles = 0,
      primitives = 0;
    for (const mesh of doc.meshes)
      for (const p of mesh.primitives) {
        triangles += doc.accessors[p.indices].count / 3;
        primitives++;
      }
    const page = await browser.newPage({
      baseURL,
      viewport: { width: 900, height: 560 },
      deviceScaleFactor: 1,
    });
    await page.route('**/benchmark', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<body style="margin:0"></body>' }),
    );
    await page.route('**/benchmark.glb', (r) => r.fulfill({ path: src, contentType: 'model/gltf-binary' }));
    await page.goto('/benchmark');
    await page.addScriptTag({ type: 'module', url: '/assets/' + bundle });
    const result = await page.evaluate(async () => {
      await customElements.whenDefined('model-viewer');
      let calls = 0;
      const proto = WebGL2RenderingContext.prototype;
      const draw = proto.drawElements;
      proto.drawElements = function (...args) {
        calls++;
        return draw.apply(this, args);
      };
      const m = document.createElement('model-viewer');
      m.style.cssText = 'width:900px;height:560px';
      m.setAttribute('environment-image', 'neutral');
      m.setAttribute('shadow-intensity', '.85');
      m.setAttribute('auto-rotate-delay', '0');
      m.setAttribute('camera-orbit', '28deg 76deg 17m');
      const ready = new Promise((resolve, reject) => {
        m.addEventListener('load', resolve, { once: true });
        m.addEventListener('error', () => reject(Error('GLB load failed')));
      });
      const start = performance.now();
      m.src = '/benchmark.glb';
      document.body.append(m);
      await ready;
      const loadMs = Math.round(performance.now() - start);
      m.setAttribute('auto-rotate', '');
      await new Promise((r) => setTimeout(r, 1100));
      const t = performance.now();
      let frames = 0;
      calls = 0;
      let prev = 0;
      while (performance.now() - t < 5000) {
        await new Promise(requestAnimationFrame);
        if (calls > prev) frames++;
        prev = calls;
      }
      return {
        loadMs,
        frames,
        elapsed: Math.round(performance.now() - t),
        calls,
        rotation: m.turntableRotation,
      };
    });
    console.log(
      JSON.stringify({
        file,
        bytes: content.length,
        triangles,
        primitives,
        nodes: doc.nodes.length,
        materials: doc.materials.length,
        ...result,
      }),
    );
    await page.close();
  }
} finally {
  await browser.close();
}
