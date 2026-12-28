/**
 * 宋韵「只此青绿」水墨山水田园五景长卷绘卷引擎 v3（1920x1080）
 * 采用错落独立叠峰 + 连续湿画法石青/石绿/赭石晕染（零斜条纹、零对称 U 谷）：
 *  1. bg-desk.jpg    : 溪山春耕（青绿叠峰、之字春溪、江南柔丘梯田、古拱桥、粉墙黛瓦、烟柳归雁）
 *  2. bg-case.jpg    : 古刹松风（峻岭叠嶂、云海古塔、隐松飞檐亭阁、悬崖苍松、晴空双鹤）
 *  3. bg-tingyu.jpg  : 竹院听雨（双侧水墨翠竹、烟雨远峰、临水书院水榭、曲桥、静水荷塘莲叶）
 *  4. bg-gallery.jpg : 云壑飞檐（千峰青绿云海、云巅宋式殿阁、幽谷岩缝双瀑、苍松飞鸟）
 *  5. bg-study.jpg   : 荷塘归舟（平远淡墨远山、烟波浩渺、乌篷渔舟、秋芦垂柳、临水草亭）
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const OUT_DIR = fileURLToPath(new URL('../frontend/public/backgrounds/', import.meta.url));
mkdirSync(OUT_DIR, { recursive: true });

const HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#efe9db;overflow:hidden}</style></head>
<body>
<canvas id="c" width="1920" height="1080"></canvas>
<script>
const W = 1920, H = 1080;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function makeNoise1D(seed) {
  const rng = mulberry32(seed);
  const perm = new Float32Array(512);
  for (let i = 0; i < 512; i++) perm[i] = rng();
  const sample = x => {
    const xi = Math.floor(x);
    const xf = x - xi;
    const u = xf * xf * (3 - 2 * xf);
    const a = perm[((xi % 512) + 512) % 512];
    const b = perm[(((xi + 1) % 512) + 512) % 512];
    return a + (b - a) * u;
  };
  return (x, octaves = 5) => {
    let val = 0, amp = 0.5, freq = 1, norm = 0;
    for (let o = 0; o < octaves; o++) {
      val += sample(x * freq) * amp;
      norm += amp;
      amp *= 0.50;
      freq *= 2.04;
    }
    return val / norm;
  };
}

function paintSilkXuanPaper(ctx, seed, topHex, midHex, botHex, warmGlow = 'rgba(255, 246, 224, 0.56)') {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, topHex);
  g.addColorStop(0.54, midHex);
  g.addColorStop(1, botHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const sun = ctx.createRadialGradient(W * 0.72, H * 0.16, 10, W * 0.72, H * 0.16, W * 0.56);
  sun.addColorStop(0, warmGlow);
  sun.addColorStop(0.45, 'rgba(250, 244, 228, 0.22)');
  sun.addColorStop(1, 'rgba(250, 244, 228, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, W, H);

  const rng = mulberry32(seed);
  for (let i = 0; i < 18; i++) {
    const x = rng() * W, y = rng() * H;
    const r = 260 + rng() * 460;
    const rg = ctx.createRadialGradient(x, y, 20, x, y, r);
    const c = i % 3 === 0 ? '216, 204, 178' : i % 3 === 1 ? '184, 206, 198' : '250, 246, 236';
    rg.addColorStop(0, 'rgba(' + c + ', 0.13)');
    rg.addColorStop(1, 'rgba(' + c + ', 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

function finishPaperGrain(ctx, seed) {
  const rng = mulberry32(seed + 777);
  ctx.save();
  const vig = ctx.createRadialGradient(W * 0.5, H * 0.48, W * 0.30, W * 0.5, H * 0.5, W * 0.74);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(128, 114, 88, 0.10)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2800; i++) {
    const x = rng() * W, y = rng() * H;
    const len = 4 + rng() * 14;
    const ang = (rng() - 0.5) * 0.45;
    ctx.strokeStyle = rng() > 0.45 ? 'rgba(138, 122, 94, 0.032)' : 'rgba(255, 252, 244, 0.05)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 绘制一座独立宋韵青绿峰峦（无任何条纹！用连续柔焦湿画明暗体面 + 自然水脉脊线 + 峰脚融雾）
 * cx: 峰顶中心 x, baseY: 峰底基准 y, width: 峰底宽, height: 峰高
 */
function paintPeak(ctx, opts) {
  const {
    seed, cx, baseY, width, height,
    skew = 0.0,
    azurite = 'rgba(56, 102, 106, 0.82)',
    malachite = 'rgba(94, 138, 118, 0.68)',
    ochre = 'rgba(194, 162, 116, 0.46)',
    shadowTone = 'rgba(34, 62, 70, 0.30)',
    highlightTone = 'rgba(232, 206, 158, 0.22)',
    ridgeInk = 'rgba(36, 64, 66, 0.42)',
    blurPx = 0,
    detail = 1.0,
    fadeBase = 85,
  } = opts;

  const n1 = makeNoise1D(seed);
  const n2 = makeNoise1D(seed + 317);
  const rng = mulberry32(seed + 613);

  const halfW = width * 0.5;
  const x0 = Math.max(-40, cx - halfW);
  const x1 = Math.min(W + 40, cx + halfW);
  const pts = [];
  const step = 4;

  // 峰脊最高点记录
  let peakX = cx, peakY = baseY;

  for (let x = x0; x <= x1; x += step) {
    // 归一化参数 u ∈ [-1, 1]
    let u = (x - cx) / halfW;
    // 轻微不对称斜偏，呈现自然山势
    const uSkew = u - skew * (1 - u * u) * 0.35;
    const bell = Math.exp(-3.4 * uSkew * uSkew);
    // 边缘平缓归零（余弦窗口），保证与云雾无缝相融
    const win = Math.pow(Math.max(0, Math.cos(u * Math.PI * 0.5)), 1.35);
    const shape = bell * win * (0.76 + 0.34 * n1((x / W) * 6.5 + 1.2, 5) + (n2((x / W) * 16 + 3.1, 3) - 0.5) * 0.14);
    const y = baseY - height * shape;
    pts.push({ x, y, shape });
    if (y < peakY) { peakY = y; peakX = x; }
  }
  if (pts.length < 4) return { peakX, peakY };

  const off = document.createElement('canvas');
  off.width = W; off.height = H;
  const o = off.getContext('2d');

  // 1. 山体主轮廓填充（石青 -> 石绿 -> 赭石 -> 融于云雾）
  o.save();
  o.beginPath();
  o.moveTo(pts[0].x, baseY + fadeBase);
  for (const p of pts) o.lineTo(p.x, p.y);
  o.lineTo(pts[pts.length - 1].x, baseY + fadeBase);
  o.closePath();

  const mg = o.createLinearGradient(0, peakY, 0, baseY + fadeBase);
  mg.addColorStop(0, azurite);
  mg.addColorStop(0.38, malachite);
  mg.addColorStop(0.72, ochre);
  mg.addColorStop(1, 'rgba(242, 238, 228, 0)');
  o.fillStyle = mg;
  o.fill();
  o.clip();

  // 2. 连续柔焦湿画明暗分面（受光来自右上方：峰脊左侧一整块温润花青背阴，右侧一整块暖赭石向阳）
  //    通过大半径 blur 渲染单一连续山脊面，彻底消除任何条纹！
  const spineEndX = peakX - halfW * 0.18 + skew * halfW * 0.15;
  const spineCtrlX = peakX - halfW * 0.08 + (rng() - 0.5) * 40;
  const spineCtrlY = (peakY + baseY) * 0.5;

  o.save();
  o.filter = 'blur(26px)';
  // 左侧背阴花青面
  const shG = o.createLinearGradient(peakX, peakY, cx - halfW * 0.55, baseY);
  shG.addColorStop(0, shadowTone);
  shG.addColorStop(0.65, shadowTone);
  shG.addColorStop(1, 'rgba(34, 62, 70, 0)');
  o.fillStyle = shG;
  o.beginPath();
  o.moveTo(pts[0].x - 20, baseY + fadeBase);
  for (const p of pts) {
    if (p.x <= peakX + 8) o.lineTo(p.x, p.y);
  }
  o.quadraticCurveTo(spineCtrlX, spineCtrlY, spineEndX, baseY + fadeBase);
  o.closePath();
  o.fill();

  // 右侧向阳暖赭石柔光面
  const hiG = o.createLinearGradient(peakX, peakY, cx + halfW * 0.5, baseY);
  hiG.addColorStop(0, highlightTone);
  hiG.addColorStop(0.7, 'rgba(226, 202, 154, 0.10)');
  hiG.addColorStop(1, 'rgba(226, 202, 154, 0)');
  o.fillStyle = hiG;
  o.beginPath();
  o.moveTo(peakX, peakY);
  for (const p of pts) {
    if (p.x >= peakX) o.lineTo(p.x, p.y);
  }
  o.lineTo(pts[pts.length - 1].x + 20, baseY + fadeBase);
  o.lineTo(spineEndX, baseY + fadeBase);
  o.quadraticCurveTo(spineCtrlX, spineCtrlY, peakX, peakY);
  o.closePath();
  o.fill();

  // 峰顶额外一抹灵动石青矿彩晕染
  const capG = o.createRadialGradient(peakX, peakY + height * 0.14, 6, peakX, peakY + height * 0.18, width * 0.34);
  capG.addColorStop(0, azurite);
  capG.addColorStop(1, 'rgba(56, 102, 106, 0)');
  o.fillStyle = capG;
  o.fillRect(peakX - width * 0.4, peakY - 20, width * 0.8, height * 0.65);
  o.restore();

  // 3. 极雅致的一条主山脉脊线与 2~3 条柔和次级山谷褶皱（淡墨柔弧，绝不杂乱）
  if (detail > 0.45) {
    o.strokeStyle = 'rgba(34, 60, 62, ' + (0.20 * detail).toFixed(3) + ')';
    o.lineWidth = 2.0;
    o.lineCap = 'round';
    o.beginPath();
    o.moveTo(peakX, peakY + 4);
    o.quadraticCurveTo(spineCtrlX, spineCtrlY, spineEndX, baseY - 12);
    o.stroke();

    for (let k = 0; k < 3; k++) {
      const idx = Math.floor(pts.length * (0.24 + k * 0.24 + (rng() - 0.5) * 0.06));
      const p = pts[Math.max(4, Math.min(pts.length - 5, idx))];
      if (!p || p.shape < 0.28) continue;
      const dir = p.x < peakX ? -1 : 1;
      const drop = height * p.shape * (0.42 + rng() * 0.28);
      o.strokeStyle = 'rgba(40, 66, 66, ' + (0.13 * detail).toFixed(3) + ')';
      o.lineWidth = 1.3;
      o.beginPath();
      o.moveTo(p.x, p.y + 6);
      o.quadraticCurveTo(p.x + dir * 24, p.y + drop * 0.48, p.x + dir * 56, p.y + drop);
      o.stroke();
    }
  }

  // 4. 沿山脊高处轻点青绿苔点（米点皴）
  if (detail > 0.6) {
    for (let i = 6; i < pts.length - 6; i += 4) {
      const p = pts[i];
      if (p.shape < 0.35 || rng() > 0.28 * detail) continue;
      o.fillStyle = 'rgba(34, 62, 54, ' + (0.26 + rng() * 0.24).toFixed(3) + ')';
      o.beginPath();
      o.ellipse(p.x + (rng() - 0.5) * 8, p.y + 6 + rng() * 24, 3 + rng() * 4.5, 1.8 + rng() * 2.2, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
      o.fill();
    }
  }

  // 5. 温润山脊细轮廓（仅在峰身明显处显影，两端柔和隐没）
  o.lineWidth = 1.5;
  o.lineJoin = 'round';
  o.strokeStyle = ridgeInk;
  for (let i = 1; i < pts.length; i++) {
    const a = Math.min(1, pts[i].shape * 2.2);
    if (a < 0.08) continue;
    o.globalAlpha = a;
    o.beginPath();
    o.moveTo(pts[i - 1].x, pts[i - 1].y);
    o.lineTo(pts[i].x, pts[i].y);
    o.stroke();
  }
  o.globalAlpha = 1;
  o.restore();

  // 6. 底部柔雾自然晕出（绝无底部黑边！）
  o.save();
  o.globalCompositeOperation = 'destination-out';
  const fadeG = o.createLinearGradient(0, baseY - 25, 0, baseY + fadeBase);
  fadeG.addColorStop(0, 'rgba(0,0,0,0)');
  fadeG.addColorStop(1, 'rgba(0,0,0,1)');
  o.fillStyle = fadeG;
  o.fillRect(x0 - 20, baseY - 25, x1 - x0 + 40, fadeBase + 40);
  o.restore();

  ctx.save();
  if (blurPx > 0) ctx.filter = 'blur(' + blurPx + 'px)';
  ctx.drawImage(off, 0, 0);
  ctx.restore();

  return { peakX, peakY };
}

function paintCloudBand(ctx, yCenter, bandHeight, alpha, seed, rgb = '245, 241, 232') {
  const rng = mulberry32(seed);
  ctx.save();
  for (let i = 0; i < 14; i++) {
    const cx = (i / 13) * W + (rng() - 0.5) * 200;
    const cy = yCenter + (rng() - 0.5) * bandHeight * 0.65;
    const rw = 260 + rng() * 340;
    const rh = bandHeight * (0.45 + rng() * 0.45);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, rh / rw);
    const rg = ctx.createRadialGradient(0, 0, 8, 0, 0, rw);
    const a = alpha * (0.55 + rng() * 0.45);
    rg.addColorStop(0, 'rgba(' + rgb + ', ' + a.toFixed(3) + ')');
    rg.addColorStop(0.55, 'rgba(' + rgb + ', ' + (a * 0.40).toFixed(3) + ')');
    rg.addColorStop(1, 'rgba(' + rgb + ', 0)');
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(0, 0, rw, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function paintInkFoliageCluster(ctx, cx, cy, rx, ry, seed, palette) {
  const rng = mulberry32(seed);
  const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(rx, ry));
  bg.addColorStop(0, palette[0]);
  bg.addColorStop(0.68, palette[1]);
  bg.addColorStop(1, 'rgba(80, 110, 90, 0)');
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  const dots = Math.round((rx * ry) / 42);
  for (let i = 0; i < dots; i++) {
    const a = rng() * Math.PI * 2;
    const d = Math.pow(rng(), 0.62);
    const x = cx + Math.cos(a) * rx * d;
    const y = cy + Math.sin(a) * ry * d;
    ctx.fillStyle = palette[i % palette.length];
    ctx.beginPath();
    ctx.ellipse(x, y, 3.6 + rng() * 6.8, 2.2 + rng() * 3.8, (rng() - 0.5) * 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 江南柔美烟柳（先画干再晕烟叶与柔丝，枝藏叶中自然如画） */
function paintMistyWillow(ctx, x, y, scale, flip, seed) {
  const rng = mulberry32(seed);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * flip, scale);

  // 1. 底层柔美柳烟
  const palBack = ['rgba(120, 152, 112, 0.30)', 'rgba(146, 172, 126, 0.24)', 'rgba(92, 126, 94, 0.26)'];
  paintInkFoliageCluster(ctx, -36, -112, 72, 46, seed + 1, palBack);
  paintInkFoliageCluster(ctx, 36, -124, 80, 50, seed + 2, palBack);

  // 2. 柔婉古干（微弯、上细下粗，不生硬分叉）
  ctx.strokeStyle = 'rgba(78, 66, 54, 0.72)';
  ctx.lineCap = 'round';
  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-8, -36, 16, -72, 2, -112);
  ctx.stroke();
  ctx.lineWidth = 3.6;
  ctx.beginPath(); ctx.moveTo(5, -88); ctx.quadraticCurveTo(-20, -108, -46, -118); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(4, -96); ctx.quadraticCurveTo(28, -114, 52, -122); ctx.stroke();

  // 3. 前景轻笼一层柳叶与风中垂丝（遮掩上端枝头，尽显江南烟柳意境）
  const palFront = ['rgba(98, 134, 96, 0.34)', 'rgba(132, 160, 112, 0.28)', 'rgba(74, 108, 84, 0.30)'];
  paintInkFoliageCluster(ctx, -6, -142, 68, 40, seed + 3, palFront);
  paintInkFoliageCluster(ctx, 44, -118, 52, 34, seed + 4, palFront);

  for (let i = 0; i < 42; i++) {
    const sx = -92 + rng() * 188;
    const sy = -152 + rng() * 58;
    const len = 68 + rng() * 102;
    const wind = 16 + rng() * 26;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(88, 124, 88, 0.34)' : 'rgba(126, 154, 106, 0.28)';
    ctx.lineWidth = 0.85 + rng() * 0.55;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx + wind * 0.4, sy + len * 0.35, sx + wind, sy + len * 0.7, sx + wind * 0.72, sy + len);
    ctx.stroke();
  }
  ctx.restore();
}

/** 宋画苍松（干在前、针云交叠） */
function paintSongPine(ctx, x, y, scale, flip, seed) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * flip, scale);

  ctx.strokeStyle = 'rgba(54, 46, 40, 0.84)';
  ctx.lineCap = 'round';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-20, -45, 26, -86, 10, -148);
  ctx.stroke();

  const boughs = [
    [6, -78, 96, -92, 58],
    [12, -106, -68, -118, 50],
    [14, -128, 74, -146, 54],
    [8, -148, -6, -166, 62],
  ];
  const pinePal = ['rgba(40, 72, 60, 0.56)', 'rgba(62, 96, 78, 0.46)', 'rgba(28, 54, 46, 0.52)'];
  for (let idx = 0; idx < boughs.length; idx++) {
    const [sx, sy, ex, ey, rad] = boughs[idx];
    ctx.strokeStyle = 'rgba(54, 46, 40, 0.80)';
    ctx.lineWidth = 4.4 - idx * 0.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo((sx + ex) * 0.5, sy - 14, ex, ey);
    ctx.stroke();
    paintInkFoliageCluster(ctx, ex, ey - 8, rad, rad * 0.34, seed + idx * 17, pinePal);
    paintInkFoliageCluster(ctx, ex - rad * 0.34, ey - 2, rad * 0.72, rad * 0.28, seed + idx * 17 + 5, pinePal);
    paintInkFoliageCluster(ctx, ex + rad * 0.34, ey - 4, rad * 0.68, rad * 0.26, seed + idx * 17 + 9, pinePal);
  }
  ctx.restore();
}

function paintBambooGrove(ctx, baseX, baseY, count, spread, height, leanDir, seed) {
  const rng = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const x0 = baseX + (rng() - 0.5) * spread;
    const h = height * (0.64 + rng() * 0.44);
    const lean = leanDir * (38 + rng() * 92);
    const depth = 0.36 + rng() * 0.64;
    const segs = 7;
    let px = x0, py = baseY;
    const wBase = (5.2 + rng() * 4.4) * depth;

    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const nx = x0 + lean * t * t;
      const ny = baseY - h * t;
      ctx.strokeStyle = 'rgba(58, 92, 74, ' + (0.24 + depth * 0.44).toFixed(3) + ')';
      ctx.lineWidth = wBase * (1 - t * 0.52);
      ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(nx, ny); ctx.stroke();

      ctx.strokeStyle = 'rgba(34, 62, 50, ' + (0.30 + depth * 0.36).toFixed(3) + ')';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(nx - wBase * 0.65, ny); ctx.lineTo(nx + wBase * 0.65, ny); ctx.stroke();

      if (s >= 2) {
        const twigs = 2 + Math.floor(rng() * 2);
        for (let tw = 0; tw < twigs; tw++) {
          const dir = (tw % 2 === 0 ? 1 : -1) * (0.65 + rng() * 0.55);
          const tx = nx + dir * (28 + rng() * 54) * depth;
          const ty = ny - 8 - rng() * 26;
          ctx.strokeStyle = 'rgba(48, 80, 64, ' + (0.22 + depth * 0.30).toFixed(3) + ')';
          ctx.lineWidth = 1.15 * depth;
          ctx.beginPath(); ctx.moveTo(nx, ny); ctx.quadraticCurveTo((nx + tx) * 0.5, ny - 6, tx, ty); ctx.stroke();

          const leaves = 3 + Math.floor(rng() * 3);
          for (let lf = 0; lf < leaves; lf++) {
            const ang = (dir > 0 ? 0.34 : Math.PI - 0.34) + (lf - 1.5) * 0.40 + (rng() - 0.5) * 0.25;
            const lLen = (24 + rng() * 28) * depth;
            const lWid = (3.4 + rng() * 2.2) * depth;
            ctx.save();
            ctx.translate(tx + (rng() - 0.5) * 14, ty + (rng() - 0.5) * 10);
            ctx.rotate(ang);
            ctx.fillStyle = lf % 2 === 0
              ? 'rgba(48, 84, 66, ' + (0.30 + depth * 0.46).toFixed(3) + ')'
              : 'rgba(84, 120, 88, ' + (0.26 + depth * 0.36).toFixed(3) + ')';
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.quadraticCurveTo(lLen * 0.4, -lWid, lLen, 0);
            ctx.quadraticCurveTo(lLen * 0.4, lWid, 0, 0);
            ctx.fill();
            ctx.restore();
          }
        }
      }
      px = nx; py = ny;
    }
  }
}

function paintGroundedPavilion(ctx, x, y, scale, seed) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  const pal = ['rgba(62, 96, 78, 0.46)', 'rgba(92, 126, 98, 0.36)', 'rgba(44, 72, 62, 0.40)'];
  paintInkFoliageCluster(ctx, -46, -24, 48, 30, seed + 1, pal);
  paintInkFoliageCluster(ctx, 48, -22, 46, 28, seed + 2, pal);

  ctx.fillStyle = 'rgba(128, 134, 126, 0.82)';
  ctx.beginPath();
  ctx.moveTo(-58, 0); ctx.lineTo(58, 0); ctx.lineTo(68, 15); ctx.lineTo(-68, 15);
  ctx.closePath(); ctx.fill();

  ctx.fillStyle = 'rgba(244, 238, 224, 0.90)';
  ctx.fillRect(-40, -38, 80, 38);
  ctx.fillStyle = 'rgba(154, 66, 52, 0.86)';
  for (const cx of [-42, -16, 16, 42]) ctx.fillRect(cx - 2.3, -40, 4.6, 40);
  ctx.fillStyle = 'rgba(66, 70, 62, 0.62)';
  ctx.fillRect(-10, -28, 20, 28);
  ctx.fillRect(-33, -27, 11, 14);
  ctx.fillRect(22, -27, 11, 14);

  ctx.fillStyle = 'rgba(40, 56, 58, 0.88)';
  ctx.beginPath();
  ctx.moveTo(-82, -37);
  ctx.quadraticCurveTo(-46, -44, -24, -70);
  ctx.lineTo(24, -70);
  ctx.quadraticCurveTo(46, -44, 82, -37);
  ctx.quadraticCurveTo(60, -30, 46, -34);
  ctx.lineTo(-46, -34);
  ctx.quadraticCurveTo(-60, -30, -82, -37);
  ctx.closePath(); ctx.fill();

  ctx.strokeStyle = 'rgba(40, 56, 58, 0.88)';
  ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(-26, -71); ctx.lineTo(26, -71); ctx.stroke();

  const pal2 = ['rgba(74, 108, 86, 0.44)', 'rgba(104, 136, 104, 0.34)'];
  paintInkFoliageCluster(ctx, -56, 8, 34, 18, seed + 3, pal2);
  paintInkFoliageCluster(ctx, 56, 10, 36, 18, seed + 4, pal2);
  ctx.restore();
}

function paintPagoda(ctx, x, y, scale, tiers = 5) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  let cy = 0;
  for (let i = 0; i < tiers; i++) {
    const f = 1 - i * 0.13;
    const bw = 32 * f, ew = 54 * f, h = 22 * (1 - i * 0.05);
    ctx.fillStyle = 'rgba(240, 234, 220, 0.86)';
    ctx.fillRect(-bw * 0.5, cy - h, bw, h);
    ctx.fillStyle = 'rgba(44, 58, 58, 0.58)';
    ctx.fillRect(-bw * 0.14, cy - h * 0.65, bw * 0.28, h * 0.65);
    ctx.fillStyle = 'rgba(42, 58, 60, 0.88)';
    ctx.beginPath();
    ctx.moveTo(-ew * 0.5, cy - h + 4);
    ctx.quadraticCurveTo(-bw * 0.42, cy - h - 2, -bw * 0.36, cy - h - 9);
    ctx.lineTo(bw * 0.36, cy - h - 9);
    ctx.quadraticCurveTo(bw * 0.42, cy - h - 2, ew * 0.5, cy - h + 4);
    ctx.quadraticCurveTo(bw * 0.40, cy - h + 7, 0, cy - h + 5);
    ctx.quadraticCurveTo(-bw * 0.40, cy - h + 7, -ew * 0.5, cy - h + 4);
    ctx.closePath(); ctx.fill();
    cy -= h + 4;
  }
  ctx.strokeStyle = 'rgba(42, 58, 60, 0.85)';
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(0, cy - 24); ctx.stroke();
  ctx.restore();
}

/** 之字蜿蜒溪岸 + 江南柔软丘陵梯田（无对称 V 字切口！） */
function paintJiangnanValley(ctx, seed) {
  const rng = mulberry32(seed);
  // 底部淡碧溪水
  const water = ctx.createLinearGradient(0, 760, 0, H);
  water.addColorStop(0, 'rgba(180, 202, 196, 0.30)');
  water.addColorStop(1, 'rgba(134, 168, 162, 0.46)');
  ctx.fillStyle = water;
  ctx.fillRect(0, 760, W, H - 760);

  // 左岸伸向中右的绵长柔丘梯田
  ctx.save();
  const lh = ctx.createLinearGradient(0, 780, 0, H);
  lh.addColorStop(0, 'rgba(148, 176, 138, 0.68)');
  lh.addColorStop(0.55, 'rgba(176, 178, 134, 0.58)');
  lh.addColorStop(1, 'rgba(116, 146, 118, 0.72)');
  ctx.fillStyle = lh;
  ctx.beginPath();
  ctx.moveTo(-20, 785);
  ctx.bezierCurveTo(320, 760, 620, 815, 920, 882);
  ctx.bezierCurveTo(1060, 916, 1160, 965, 1180, H + 20);
  ctx.lineTo(-20, H + 20);
  ctx.closePath();
  ctx.fill();
  ctx.clip();
  for (let r = 0; r < 9; r++) {
    const y = 805 + r * 32;
    const w = (rng() - 0.5) * 20;
    ctx.strokeStyle = 'rgba(82, 110, 84, ' + (0.24 + r * 0.02).toFixed(3) + ')';
    ctx.lineWidth = 1.6 + r * 0.12;
    ctx.beginPath();
    ctx.moveTo(-20, y);
    ctx.bezierCurveTo(340, y - 16 + w, 720, y + 32, 1180, y + 86);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(248, 246, 236, 0.28)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-10, y + 7);
    ctx.bezierCurveTo(340, y - 8 + w, 720, y + 36, 1220, y + 92);
    ctx.stroke();
  }
  ctx.restore();

  // 右岸轻绕向前的青绿田埂
  ctx.save();
  const rh = ctx.createLinearGradient(0, 790, 0, H);
  rh.addColorStop(0, 'rgba(138, 168, 134, 0.66)');
  rh.addColorStop(0.6, 'rgba(168, 172, 132, 0.56)');
  rh.addColorStop(1, 'rgba(110, 142, 116, 0.72)');
  ctx.fillStyle = rh;
  ctx.beginPath();
  ctx.moveTo(W + 20, 780);
  ctx.bezierCurveTo(1620, 765, 1320, 808, 1080, 868);
  ctx.bezierCurveTo(1240, 902, 1350, 965, 1320, H + 20);
  ctx.lineTo(W + 20, H + 20);
  ctx.closePath();
  ctx.fill();
  ctx.clip();
  for (let r = 0; r < 8; r++) {
    const y = 802 + r * 34;
    ctx.strokeStyle = 'rgba(80, 108, 84, ' + (0.24 + r * 0.02).toFixed(3) + ')';
    ctx.lineWidth = 1.6 + r * 0.12;
    ctx.beginPath();
    ctx.moveTo(W + 20, y);
    ctx.bezierCurveTo(1560, y - 14, 1320, y + 26, 1060, y + 66);
    ctx.stroke();
  }
  ctx.restore();
}

function paintGroundedBridge(ctx, cx, cy, span) {
  ctx.save();
  const bankGrad = ctx.createLinearGradient(0, cy - 8, 0, cy + 40);
  bankGrad.addColorStop(0, 'rgba(116, 144, 118, 0.64)');
  bankGrad.addColorStop(1, 'rgba(132, 154, 134, 0)');
  ctx.fillStyle = bankGrad;
  ctx.beginPath();
  ctx.ellipse(cx - span * 0.58, cy + 12, span * 0.34, 18, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + span * 0.58, cy + 12, span * 0.34, 18, 0, 0, Math.PI * 2);
  ctx.fill();

  const hw = span * 0.5;
  ctx.fillStyle = 'rgba(112, 118, 112, 0.86)';
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy + 12);
  ctx.quadraticCurveTo(cx, cy - span * 0.28, cx + hw, cy + 12);
  ctx.lineTo(cx + hw * 0.52, cy + 14);
  ctx.arc(cx, cy + 14, hw * 0.52, 0, Math.PI, true);
  ctx.closePath(); ctx.fill();

  ctx.strokeStyle = 'rgba(56, 66, 64, 0.62)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - hw * 0.96, cy + 10);
  ctx.quadraticCurveTo(cx, cy - span * 0.31, cx + hw * 0.96, cy + 10);
  ctx.stroke();
  ctx.restore();
}

function paintCottageGroup(ctx, x, y, scale, seed) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const pal = ['rgba(78, 114, 88, 0.48)', 'rgba(112, 142, 104, 0.38)', 'rgba(54, 86, 68, 0.42)'];
  paintInkFoliageCluster(ctx, -48, -16, 46, 28, seed + 1, pal);
  paintInkFoliageCluster(ctx, 56, -12, 42, 26, seed + 2, pal);

  ctx.fillStyle = 'rgba(246, 241, 230, 0.92)';
  ctx.fillRect(-38, -32, 66, 32);
  ctx.fillStyle = 'rgba(42, 54, 56, 0.88)';
  ctx.beginPath();
  ctx.moveTo(-46, -30); ctx.quadraticCurveTo(-24, -44, -18, -48);
  ctx.lineTo(18, -48); ctx.quadraticCurveTo(28, -42, 36, -30);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(232, 226, 212, 0.88)';
  ctx.fillRect(16, -24, 38, 24);
  ctx.fillStyle = 'rgba(50, 62, 64, 0.86)';
  ctx.beginPath();
  ctx.moveTo(12, -23); ctx.lineTo(24, -36); ctx.lineTo(48, -36); ctx.lineTo(60, -23);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(62, 54, 46, 0.68)';
  ctx.fillRect(-10, -20, 12, 20);
  ctx.fillRect(-28, -22, 9, 9);
  ctx.fillRect(28, -16, 9, 8);
  ctx.restore();
}

/** 藏于青松崖缝中的山涧飞瀑（带深岩谷口与升腾水汽） */
function paintCleftWaterfall(ctx, x, y0, y1, width, seed) {
  const rng = mulberry32(seed);
  ctx.save();
  // 深墨岩缝口，让水流自然自崖壑涌出
  const cleft = ctx.createRadialGradient(x, y0 + 10, 4, x, y0 + 18, width * 2.2);
  cleft.addColorStop(0, 'rgba(34, 58, 58, 0.45)');
  cleft.addColorStop(1, 'rgba(34, 58, 58, 0)');
  ctx.fillStyle = cleft;
  ctx.beginPath(); ctx.arc(x, y0 + 18, width * 2.2, 0, Math.PI * 2); ctx.fill();

  for (let s = 0; s < 6; s++) {
    const ox = x + (s - 2.5) * (width * 0.22);
    const w = width * (0.24 + rng() * 0.20);
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(250, 252, 248, 0.08)');
    g.addColorStop(0.14, 'rgba(250, 252, 248, 0.72)');
    g.addColorStop(0.68, 'rgba(234, 244, 240, 0.52)');
    g.addColorStop(1, 'rgba(244, 246, 240, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(ox - w * 0.35, y0);
    ctx.quadraticCurveTo(ox + (rng() - 0.5) * 14, (y0 + y1) * 0.5, ox - w * 0.8, y1);
    ctx.lineTo(ox + w * 0.8, y1);
    ctx.quadraticCurveTo(ox + (rng() - 0.5) * 14, (y0 + y1) * 0.5, ox + w * 0.35, y0);
    ctx.closePath(); ctx.fill();
  }
  // 谷口遮掩小树丛
  const pal = ['rgba(44, 76, 64, 0.56)', 'rgba(68, 102, 82, 0.46)'];
  paintInkFoliageCluster(ctx, x - width * 1.1, y0 + 4, width * 1.1, 18, seed + 1, pal);
  paintInkFoliageCluster(ctx, x + width * 1.1, y0 + 8, width * 1.0, 16, seed + 2, pal);

  const mg = ctx.createRadialGradient(x, y1 - 8, 8, x, y1 - 8, width * 4.8);
  mg.addColorStop(0, 'rgba(250, 249, 244, 0.88)');
  mg.addColorStop(0.55, 'rgba(242, 244, 238, 0.45)');
  mg.addColorStop(1, 'rgba(242, 244, 238, 0)');
  ctx.fillStyle = mg;
  ctx.beginPath(); ctx.arc(x, y1 - 8, width * 4.8, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function paintLotusPond(ctx, yStart, seed) {
  const rng = mulberry32(seed);
  const wg = ctx.createLinearGradient(0, yStart, 0, H);
  wg.addColorStop(0, 'rgba(182, 200, 194, 0.16)');
  wg.addColorStop(0.45, 'rgba(148, 174, 168, 0.34)');
  wg.addColorStop(1, 'rgba(104, 136, 130, 0.50)');
  ctx.fillStyle = wg;
  ctx.fillRect(0, yStart, W, H - yStart);

  ctx.strokeStyle = 'rgba(252, 250, 244, 0.34)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 46; i++) {
    const x = rng() * W, y = yStart + 18 + rng() * (H - yStart - 24);
    const len = 38 + rng() * 120;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.stroke();
  }

  for (const cl of [{ cx: 230, cy: H - 72, n: 11 }, { cx: 520, cy: H - 44, n: 7 }, { cx: 1410, cy: H - 48, n: 8 }, { cx: 1690, cy: H - 76, n: 12 }]) {
    for (let i = 0; i < cl.n; i++) {
      const lx = cl.cx + (rng() - 0.5) * 290;
      const ly = cl.cy + (rng() - 0.5) * 90;
      const rx = 24 + rng() * 36, ry = rx * (0.28 + rng() * 0.14);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(66, 106, 86, 0.54)' : 'rgba(96, 130, 102, 0.44)';
      ctx.beginPath();
      ctx.ellipse(lx, ly, rx, ry, (rng() - 0.5) * 0.18, 0.18, Math.PI * 2 - 0.18);
      ctx.lineTo(lx, ly); ctx.closePath(); ctx.fill();
      if (rng() < 0.25) {
        ctx.strokeStyle = 'rgba(62, 96, 76, 0.56)';
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.moveTo(lx + 12, ly); ctx.lineTo(lx + 16, ly - 32); ctx.stroke();
        ctx.fillStyle = 'rgba(220, 134, 144, 0.78)';
        ctx.beginPath(); ctx.ellipse(lx + 16, ly - 36, 6, 11, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
}

function paintSkiff(ctx, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = 'rgba(56, 74, 76, 0.18)';
  ctx.beginPath(); ctx.ellipse(0, 13, 86, 10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(56, 48, 42, 0.88)';
  ctx.beginPath();
  ctx.moveTo(-88, -6); ctx.quadraticCurveTo(-24, 12, 88, -4);
  ctx.quadraticCurveTo(68, 12, 48, 12); ctx.lineTo(-56, 12);
  ctx.quadraticCurveTo(-76, 10, -88, -6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(78, 68, 54, 0.86)';
  ctx.beginPath();
  ctx.moveTo(-34, 0); ctx.quadraticCurveTo(-8, -32, 26, -24);
  ctx.quadraticCurveTo(36, -12, 34, 2); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(84, 72, 54, 0.74)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(46, 2); ctx.lineTo(108, -44); ctx.stroke();
  ctx.restore();
}

function paintThatchedPavilion(ctx, x, y, scale, seed) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const pal = ['rgba(86, 116, 88, 0.44)', 'rgba(116, 142, 102, 0.34)'];
  paintInkFoliageCluster(ctx, -46, -4, 42, 24, seed + 1, pal);
  ctx.fillStyle = 'rgba(114, 122, 110, 0.74)';
  ctx.beginPath();
  ctx.moveTo(-92, 10); ctx.quadraticCurveTo(0, -6, 94, 14); ctx.lineTo(116, 28); ctx.lineTo(-114, 28);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(72, 56, 42, 0.84)';
  ctx.lineWidth = 4;
  for (const cx of [-34, 34]) { ctx.beginPath(); ctx.moveTo(cx, 6); ctx.lineTo(cx, -44); ctx.stroke(); }
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-36, -12); ctx.lineTo(36, -12); ctx.stroke();
  ctx.fillStyle = 'rgba(148, 126, 88, 0.90)';
  ctx.beginPath();
  ctx.moveTo(-64, -36); ctx.quadraticCurveTo(-24, -56, 0, -76);
  ctx.quadraticCurveTo(24, -56, 64, -36); ctx.quadraticCurveTo(0, -32, -64, -36);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function paintReeds(ctx, x0, x1, baseY, count, seed) {
  const rng = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const x = x0 + rng() * (x1 - x0);
    const h = 75 + rng() * 145;
    const bend = 18 + rng() * 44;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(92, 104, 82, 0.50)' : 'rgba(122, 124, 96, 0.40)';
    ctx.lineWidth = 1.4 + rng() * 1.1;
    ctx.beginPath(); ctx.moveTo(x, baseY); ctx.quadraticCurveTo(x + bend * 0.4, baseY - h * 0.55, x + bend, baseY - h); ctx.stroke();
    if (rng() < 0.52) {
      ctx.fillStyle = 'rgba(218, 206, 180, 0.72)';
      ctx.beginPath(); ctx.ellipse(x + bend + 3, baseY - h - 4, 4.2, 13, 0.35, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function paintBirds(ctx, birds, color = 'rgba(46, 60, 58, 0.58)') {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  for (const [x, y, s] of birds) {
    ctx.lineWidth = Math.max(1.2, s * 0.13);
    ctx.beginPath();
    ctx.moveTo(x - s, y + s * 0.24);
    ctx.quadraticCurveTo(x - s * 0.45, y - s * 0.34, x, y + s * 0.08);
    ctx.quadraticCurveTo(x + s * 0.45, y - s * 0.34, x + s, y + s * 0.24);
    ctx.stroke();
  }
}

// ---- 5. 五景主画卷（错落叠峰，每幅独具山水气象） ----
window.renderScene = function(sceneName) {
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  if (sceneName === 'desk') {
    // 1. 溪山春耕
    paintSilkXuanPaper(ctx, 101, '#f2ede0', '#f6f2e7', '#e7e6da');
    // 远山群峰（柔焦青黛）
    const far = { azurite: 'rgba(116, 152, 152, 0.48)', malachite: 'rgba(150, 180, 170, 0.32)', ochre: 'rgba(208, 194, 166, 0.16)', shadowTone: 'rgba(82, 114, 118, 0.20)', ridgeInk: 'rgba(78, 110, 110, 0.22)', blurPx: 2.8, detail: 0.35 };
    paintPeak(ctx, { ...far, seed: 101, cx: 340, baseY: 590, width: 980, height: 245, skew: -0.2 });
    paintPeak(ctx, { ...far, seed: 102, cx: 1120, baseY: 600, width: 920, height: 175, skew: 0.15 });
    paintPeak(ctx, { ...far, seed: 103, cx: 1680, baseY: 585, width: 880, height: 260, skew: 0.25 });
    paintCloudBand(ctx, 595, 115, 0.70, 112);

    // 中景错落青绿叠峰
    const mid = { azurite: 'rgba(58, 106, 104, 0.78)', malachite: 'rgba(96, 140, 118, 0.62)', ochre: 'rgba(194, 162, 114, 0.42)', shadowTone: 'rgba(34, 62, 68, 0.28)', ridgeInk: 'rgba(40, 70, 68, 0.40)', blurPx: 0.6, detail: 0.95 };
    paintPeak(ctx, { ...mid, seed: 121, cx: 195, baseY: 755, width: 860, height: 325, skew: -0.25 });
    paintPeak(ctx, { ...mid, seed: 122, cx: 560, baseY: 775, width: 620, height: 195, skew: 0.2 });
    paintPeak(ctx, { ...mid, seed: 123, cx: 1620, baseY: 755, width: 860, height: 290, skew: 0.2 });
    paintPeak(ctx, { ...mid, seed: 124, cx: 1890, baseY: 770, width: 640, height: 240, skew: -0.15 });
    paintCloudBand(ctx, 745, 120, 0.80, 125);

    // 之字溪流与柔丘梯田
    paintJiangnanValley(ctx, 131);
    paintGroundedBridge(ctx, 1040, 868, 220);
    paintCottageGroup(ctx, 1465, 818, 1.04, 141);
    paintCottageGroup(ctx, 295, 822, 0.92, 142);

    paintMistyWillow(ctx, 112, 985, 1.54, 1, 151);
    paintMistyWillow(ctx, 1805, 995, 1.60, -1, 152);
    paintMistyWillow(ctx, 1280, 872, 0.76, -1, 153);
    paintBirds(ctx, [[1320, 210, 15], [1365, 226, 13], [1408, 242, 11], [1282, 232, 12], [1448, 256, 10]]);
  }
  else if (sceneName === 'case') {
    // 2. 古刹松风
    paintSilkXuanPaper(ctx, 202, '#efeae0', '#f5f1e7', '#e5e3d8');
    const far = { azurite: 'rgba(104, 136, 142, 0.50)', malachite: 'rgba(142, 170, 166, 0.32)', ochre: 'rgba(202, 186, 158, 0.16)', shadowTone: 'rgba(72, 102, 110, 0.22)', ridgeInk: 'rgba(66, 94, 98, 0.22)', blurPx: 3.0, detail: 0.35 };
    paintPeak(ctx, { ...far, seed: 201, cx: 290, baseY: 575, width: 920, height: 295, skew: -0.2 });
    paintPeak(ctx, { ...far, seed: 202, cx: 920, baseY: 590, width: 820, height: 185, skew: 0.1 });
    paintPeak(ctx, { ...far, seed: 203, cx: 1580, baseY: 575, width: 960, height: 325, skew: 0.22 });
    paintCloudBand(ctx, 590, 130, 0.76, 212);

    const mid = { azurite: 'rgba(50, 92, 96, 0.80)', malachite: 'rgba(86, 128, 114, 0.64)', ochre: 'rgba(182, 148, 104, 0.42)', shadowTone: 'rgba(30, 56, 62, 0.30)', ridgeInk: 'rgba(34, 62, 64, 0.44)', blurPx: 0.5, detail: 1.0 };
    paintPeak(ctx, { ...mid, seed: 221, cx: 240, baseY: 790, width: 840, height: 345, skew: -0.18 });
    paintPeak(ctx, { ...mid, seed: 222, cx: 1640, baseY: 790, width: 920, height: 385, skew: 0.18 });
    paintPeak(ctx, { ...mid, seed: 223, cx: 1320, baseY: 820, width: 640, height: 215, skew: -0.2 });

    paintPagoda(ctx, 1680, 565, 1.24, 5);
    paintGroundedPavilion(ctx, 1465, 765, 1.0, 231);
    paintGroundedPavilion(ctx, 265, 745, 0.92, 232);
    paintCloudBand(ctx, 830, 135, 0.84, 225);

    // 近景左右青岩崖坡（平顺没入画幅底边，零切边）
    const near = { azurite: 'rgba(52, 78, 74, 0.84)', malachite: 'rgba(86, 112, 98, 0.68)', ochre: 'rgba(156, 134, 98, 0.46)', shadowTone: 'rgba(28, 48, 46, 0.30)', ridgeInk: 'rgba(32, 50, 48, 0.50)', blurPx: 0, detail: 1.0, fadeBase: 140 };
    paintPeak(ctx, { ...near, seed: 241, cx: 165, baseY: 1110, width: 920, height: 310, skew: -0.25 });
    paintPeak(ctx, { ...near, seed: 242, cx: 1755, baseY: 1110, width: 960, height: 320, skew: 0.25 });

    paintSongPine(ctx, 142, 985, 1.66, 1, 251);
    paintSongPine(ctx, 365, 1045, 1.06, 1, 252);
    paintSongPine(ctx, 1785, 980, 1.72, -1, 253);
    paintSongPine(ctx, 1545, 1040, 1.02, -1, 254);
    paintBirds(ctx, [[1220, 220, 20], [1295, 258, 16]], 'rgba(46, 62, 60, 0.62)');
  }
  else if (sceneName === 'tingyu') {
    // 3. 竹院听雨
    paintSilkXuanPaper(ctx, 303, '#ecefe8', '#f3f3eb', '#e0e7e0', 'rgba(246, 250, 244, 0.52)');
    const far = { azurite: 'rgba(102, 140, 132, 0.48)', malachite: 'rgba(140, 172, 162, 0.34)', ochre: 'rgba(196, 204, 192, 0.16)', shadowTone: 'rgba(66, 102, 98, 0.20)', ridgeInk: 'rgba(62, 94, 88, 0.22)', blurPx: 2.8, detail: 0.35 };
    paintPeak(ctx, { ...far, seed: 301, cx: 420, baseY: 675, width: 1040, height: 220, skew: -0.15 });
    paintPeak(ctx, { ...far, seed: 302, cx: 1180, baseY: 680, width: 960, height: 185, skew: 0.2 });
    paintPeak(ctx, { ...far, seed: 303, cx: 1720, baseY: 675, width: 780, height: 205, skew: 0.1 });
    paintCloudBand(ctx, 685, 125, 0.82, 312, '238, 244, 240');

    paintLotusPond(ctx, 775, 321);
    paintGroundedPavilion(ctx, 1495, 762, 1.12, 331);
    paintGroundedBridge(ctx, 1215, 795, 185);

    paintBambooGrove(ctx, 108, H + 30, 12, 270, 840, 1, 341);
    paintBambooGrove(ctx, 1812, H + 30, 12, 270, 850, -1, 342);
    paintBambooGrove(ctx, 295, H + 20, 5, 145, 520, 1, 343);
    paintBambooGrove(ctx, 1625, H + 20, 5, 145, 540, -1, 344);
  }
  else if (sceneName === 'gallery') {
    // 4. 云壑飞檐
    paintSilkXuanPaper(ctx, 404, '#eeeae1', '#f4f1e8', '#e3e6e0');
    const far = { azurite: 'rgba(92, 136, 138, 0.54)', malachite: 'rgba(136, 172, 168, 0.34)', ochre: 'rgba(198, 184, 154, 0.18)', shadowTone: 'rgba(58, 96, 102, 0.22)', ridgeInk: 'rgba(54, 90, 92, 0.24)', blurPx: 3.0, detail: 0.4 };
    paintPeak(ctx, { ...far, seed: 401, cx: 320, baseY: 560, width: 960, height: 305, skew: -0.2 });
    paintPeak(ctx, { ...far, seed: 402, cx: 1060, baseY: 575, width: 880, height: 205, skew: 0.1 });
    paintPeak(ctx, { ...far, seed: 403, cx: 1620, baseY: 560, width: 940, height: 320, skew: 0.2 });
    paintCloudBand(ctx, 565, 130, 0.78, 412);

    const mid = { azurite: 'rgba(48, 98, 96, 0.82)', malachite: 'rgba(88, 136, 120, 0.66)', ochre: 'rgba(186, 152, 106, 0.42)', shadowTone: 'rgba(28, 60, 62, 0.30)', ridgeInk: 'rgba(32, 62, 60, 0.44)', blurPx: 0.5, detail: 1.0 };
    paintPeak(ctx, { ...mid, seed: 421, cx: 235, baseY: 795, width: 860, height: 350, skew: -0.2 });
    paintPeak(ctx, { ...mid, seed: 422, cx: 1665, baseY: 795, width: 900, height: 390, skew: 0.18 });
    paintPeak(ctx, { ...mid, seed: 423, cx: 1380, baseY: 815, width: 620, height: 225, skew: -0.18 });

    // 自中景岩壑涌出的山涧双瀑
    paintCleftWaterfall(ctx, 1525, 625, 845, 28, 425);
    paintCleftWaterfall(ctx, 1585, 660, 835, 16, 426);

    paintGroundedPavilion(ctx, 285, 695, 1.22, 431);
    paintGroundedPavilion(ctx, 138, 756, 0.82, 432);
    paintCloudBand(ctx, 840, 145, 0.86, 422);

    const near = { azurite: 'rgba(54, 86, 80, 0.82)', malachite: 'rgba(92, 118, 104, 0.64)', ochre: 'rgba(164, 140, 102, 0.44)', shadowTone: 'rgba(30, 52, 48, 0.28)', ridgeInk: 'rgba(34, 54, 50, 0.48)', blurPx: 0, detail: 0.95, fadeBase: 140 };
    paintPeak(ctx, { ...near, seed: 441, cx: 150, baseY: 1110, width: 880, height: 290, skew: -0.2 });
    paintPeak(ctx, { ...near, seed: 442, cx: 1765, baseY: 1110, width: 920, height: 300, skew: 0.2 });

    paintSongPine(ctx, 1755, 985, 1.62, -1, 451);
    paintSongPine(ctx, 178, 1015, 1.32, 1, 452);
    paintBirds(ctx, [[540, 210, 16], [588, 232, 13], [634, 248, 11]]);
  }
  else {
    // 5. 荷塘归舟
    paintSilkXuanPaper(ctx, 505, '#f3efe3', '#f7f3ea', '#e7e6dd');
    const far = { azurite: 'rgba(114, 144, 140, 0.44)', malachite: 'rgba(150, 176, 168, 0.28)', ochre: 'rgba(206, 194, 168, 0.14)', shadowTone: 'rgba(74, 104, 104, 0.18)', ridgeInk: 'rgba(72, 98, 96, 0.20)', blurPx: 3.0, detail: 0.3 };
    paintPeak(ctx, { ...far, seed: 501, cx: 460, baseY: 715, width: 1120, height: 175, skew: -0.15 });
    paintPeak(ctx, { ...far, seed: 502, cx: 1320, baseY: 720, width: 1180, height: 165, skew: 0.18 });
    paintCloudBand(ctx, 725, 115, 0.78, 512);

    const lake = ctx.createLinearGradient(0, 745, 0, H);
    lake.addColorStop(0, 'rgba(182, 200, 194, 0.16)');
    lake.addColorStop(0.5, 'rgba(150, 174, 170, 0.32)');
    lake.addColorStop(1, 'rgba(116, 144, 140, 0.46)');
    ctx.fillStyle = lake;
    ctx.fillRect(0, 745, W, H - 745);

    paintThatchedPavilion(ctx, 265, 868, 1.24, 521);
    paintMistyWillow(ctx, 128, 932, 1.48, 1, 522);
    paintSkiff(ctx, 1445, 898, 1.35);
    paintReeds(ctx, 1580, 1915, 1035, 58, 531);
    paintReeds(ctx, 8, 225, 1042, 42, 532);
    paintMistyWillow(ctx, 1825, 955, 1.36, -1, 523);

    ctx.strokeStyle = 'rgba(254, 252, 246, 0.38)';
    ctx.lineWidth = 1.2;
    const rng = mulberry32(599);
    for (let i = 0; i < 40; i++) {
      const rx = rng() * W, ry = 780 + rng() * 270, rl = 44 + rng() * 124;
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx + rl, ry); ctx.stroke();
    }
    paintBirds(ctx, [[1390, 260, 14], [1435, 274, 12], [1474, 286, 10]]);
  }

  finishPaperGrain(ctx, sceneName.charCodeAt(0) * 97);
  return true;
};
</script>
</body>
</html>`;

const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.setContent(HTML);

for (const name of ['desk', 'case', 'tingyu', 'gallery', 'study']) {
  await page.evaluate(n => window.renderScene(n), name);
  const dataUrl = await page.evaluate(() => document.getElementById('c').toDataURL('image/jpeg', 0.88));
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
  const outPath = resolve(OUT_DIR, `bg-${name}.jpg`);
  writeFileSync(outPath, buf);
  console.log(`Painted v3 bg-${name}.jpg (${(buf.length / 1024).toFixed(0)} KB)`);
}

await browser.close();
