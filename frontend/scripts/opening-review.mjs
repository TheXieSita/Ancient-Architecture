// Run from frontend against a local build. New, isolated contexts only.
import { chromium } from 'playwright';
import { resolve, join } from 'node:path';
import { mkdirSync } from 'node:fs';
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:8000';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname))
  throw Error('Expected a local build');
const out = resolve(process.argv[2] || '../work/opening-review');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : ['--enable-gpu'],
});
const names=['01-modern-shanghai','02-historic-shanghai','03-jiangnan-garden','04-imperial-pavilion','05-song-hall','06-final-brand'];
const gallery=[1830,4250,7000,10150,13300,17530];
const frames = [
  0,1750,2550,4250,5410,7000,8330,10150,11230,13300,15700,17530,18250,18900,19160,19500,19600,
];
const sizes = [
  ['day', 1440, 900],
  ['night', 1440, 900],
  ['day', 390, 844],['day',430,932],
  ['night', 390, 844],
  ['day', 1366, 768],
  ['day', 1920, 1080],
  ['night', 2560, 1440],
  ['dawn', 768, 1024],
  ['dusk', 812, 375],
];
async function review(phase, width, height, kind) {
  const name = phase + '-' + width;
  const viewport = { width, height };
  const context = await browser.newContext({
    baseURL,
    viewport,
    deviceScaleFactor: 1,
    hasTouch: width <= 812,
    recordVideo: kind === 'record' ? { dir: resolve('../work/opening-raw'), size: viewport } : undefined,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error'||/GL_INVALID|INVALID_OPERATION/.test(m.text())) errors.push(m.text().slice(0, 320));
  });
  await page.addInitScript(
    ({ phase, kind }) => {
      localStorage.setItem(
        'gujian-atmosphere-v2',
        JSON.stringify({ mode: 'manual', time: phase, weather: 'clear' }),
      );
      if (['frames','gallery','sequence'].includes(kind)) {
        // Only stop the film's WAAPI clock. Allow screenshots to exceed the production watchdog.
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (...args) {
          const a = animate.apply(this, args);
          if (a.id === 'tracing-light') {
            window.film = a;
            a.pause();
            a.currentTime = 0;
          }
          return a;
        };
        const delay = window.setTimeout;
        window.setTimeout = (f, n, ...args) =>
          delay(f, n === 21100 || n === 3400 || n === 7000 ? 300000 : n, ...args);
      } else if (kind === 'perf') {
        window.ticks = [];
        function tick(t) {
          const c = document.querySelector('.op-screen canvas');
          if (c?.dataset.era && c.dataset.time !== undefined) {
            window.ticks.push([t, c.dataset.time, c.width]);
            if (!window.gpu) {
              const gl = c.getContext('webgl2'),
                ext = gl.getExtension('WEBGL_debug_renderer_info');
              window.gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unavailable';
            }
          } else if (ticks.length) return;
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      }
    },
    { phase, kind },
  );
  await page.goto('/');
  const opening = page.locator('.opening');
  await page.locator('.opening[data-film="running"] canvas[data-hall="loaded"]').waitFor({ timeout: 11000 });
  if (['frames','gallery','sequence'].includes(kind)) {
    const sequence = kind === 'sequence';
    const fps = Number(process.argv[7] || 60);
    const times = sequence
      ? Array.from({ length: Math.round(fps * 19.80) }, (_, i) => Math.round((1000 * i) / fps))
      : kind==='gallery'?gallery: width === 1440 || width === 390
        ? frames
        : [...gallery,19160,19600];
    for (const [i, t] of times.entries()) {
      if (t < 19600) {
        await page.evaluate((ms) => {
          window.film.currentTime = ms;
        }, t);
        await page.waitForFunction(
          (ms) => document.querySelector('.op-screen canvas')?.dataset.time === String(ms),
          t,
        );
      } else if (await opening.count()) {
        await page.evaluate(() => window.film.finish());
        await opening.waitFor({ state: 'detached' });
      }
      if(kind==='gallery'){
        const path=join(out,name==='day-1920'?'':name,names[i]+'.png');
        await page.screenshot({path});
        continue;
      }
      const filename = sequence ? String(i).padStart(4, '0') : name + '-' + t;
      await page.screenshot({ path: join(out, filename + '.jpg'), quality: sequence ? 94 : 91 });
    }
  } else {
    await opening.waitFor({ state: 'detached', timeout: 26500 });
    await page.waitForTimeout(500);
    if (kind === 'perf')
      console.log(
        name,
        await page.evaluate(() => {
          if (+ticks.at(-1)[1] < 19000) throw Error('3D stopped early');
          const dt = ticks.at(-1)[0] - ticks[0][0];
          const intervals = ticks
            .slice(1)
            .map(([t], i) => t - ticks[i][0])
            .sort((a, b) => a - b);
          return {
            gpu,
            startAfterNavigation: ticks[0][0],
            elapsed: dt,
            callbacks: ticks.length,
            rate: (intervals.length * 1000) / dt,
            p95: intervals[Math.floor(0.95 * intervals.length)],
            max: intervals.at(-1),
            delays: ticks
              .slice(1)
              .flatMap(([t, ms], i) => (t - ticks[i][0] > 50 ? [[ms, Math.round(t - ticks[i][0])]] : [])),
            lastWidth: ticks.at(-1)[2],
            remaining: document.getAnimations().filter((a) => a.constructor.name === 'Animation').length,
            backgroundLoads: performance
              .getEntriesByType('resource')
              .filter((r) => r.name.includes('bg-desk')).length,
          };
        }),
      );
  }
  const video = page.video();
  await context.close();
  if (video) await video.saveAs(join(out, name + '.webm'));
  if (errors.length) throw Error(errors.join('\n'));
  console.log(name, kind, 'OK');
}
// A separate browser process is preferable for this probe. The values describe
// V8 and DOM objects after collection, not the driver's private GPU allocations.
async function checkReplays() {
  const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const client = await page.context().newCDPSession(page);
  await page.goto('/?settings=1');
  await page.getByRole('button', { name: /界面意境/ }).click();
  const counts = [];
  for (let i = 0; i < 6; i++) {
    await page.getByRole('button', { name: '重新播放开场动画' }).click();
    // Playwright's element handles can be retained by DevTools. Return only a boolean.
    const lost = await page.evaluate(async () => {
      const until = performance.now() + 8000;
      while (performance.now() < until) {
        const canvas = document.querySelector('.opening[data-film=running] canvas[data-hall=loaded]');
        if (canvas) {
          const gl = canvas.getContext('webgl2');
          document.querySelector('.op-skip').click();
          await new Promise((resolve) => requestAnimationFrame(resolve));
          return gl.isContextLost() && !document.querySelector('.opening');
        }
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return false;
    });
    if (!lost) throw Error('Opening did not release its WebGL context');
    await page.waitForTimeout(350);
    await client.send('HeapProfiler.collectGarbage');
    const { usedSize } = await client.send('Runtime.getHeapUsage');
    const { nodes, jsEventListeners } = await client.send('Memory.getDOMCounters');
    counts.push({ nodes, jsEventListeners });
    console.log({ cycle: i + 1, usedSize, nodes, jsEventListeners });
  }
  await page.close();
  // Allow one warm-up. A detached opening retains over 180 nodes per replay.
  if (counts.slice(2).every(({ nodes }, i) => nodes > counts[i + 1].nodes + 100))
    errors.push('Detached opening nodes accumulate on replay');
  if (errors.length) throw Error(errors.join('\n'));
}
try {
  const mode = process.argv[3] || 'all';
  if (mode === 'cycles') await checkReplays();
  else if(mode==='gallery'){
    for(const [phase,w,h] of sizes){
      if(process.argv[4]&&!process.argv[4].split(',').includes(phase+'-'+w))continue;
      await review(phase,w,h,mode)
    }
  }
  else if (mode === 'sequence')
    await review(
      process.argv[4] || 'day',
      Number(process.argv[5] || 1280),
      Number(process.argv[6] || 720),
      mode,
    );
  else
    for (const kind of ['frames', 'perf', 'record']) {
      if (mode !== 'all' && mode !== kind) continue;
      for (const [phase, width, height] of sizes) {
        if (process.argv[4] && !process.argv[4].split(',').includes(phase + '-' + width)) continue;
        await review(phase, width, height, kind);
      }
    }
} finally {
  await browser.close();
}
