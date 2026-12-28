import * as T from 'three';
import { random, surface } from './craft';
const clamp = (x: number) => Math.max(0, Math.min(1, x)),
  lerp = (a: number, b: number, u: number) => a + (b - a) * u,
  s = (t: number) => t * t * (3 - 2 * t);
function field(n: number) {
  const rnd = random(314129 + n);
  const a = new Float32Array(n * n);
  for (let i = 0; i < a.length; i++) a[i] = rnd();
  const g = (x: number, y: number) => a[(x & (n - 1)) + n * (y & (n - 1))];
  return (x: number, y: number) => {
    let i = Math.floor(x),
      j = Math.floor(y),
      u = s(x - i),
      v = s(y - j);
    return lerp(lerp(g(i, j), g(i + 1, j), u), lerp(g(i, j + 1), g(i + 1, j + 1), u), v);
  };
}
const f = field(256);
function tex(p: Uint8Array, w: number, h: number) {
  const t = new T.DataTexture(p, w, h);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
export function weather() {
  const rnd = random(314129);
  const pixels = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < 65536; i++) {
    let x = (i % 256) / 256,
      y = (i >> 8) / 256,
      b = 0.5,
      a = 0.42;
    for (let k = 4; k <= 256; k *= 2) {
      b += a * (fieldCache(k)(x * k, y * k) - 0.5);
      a *= 0.6;
    }
    pixels[i * 4] = rnd() * 255;
    pixels[i * 4 + 1] = clamp(b) * 255;
    pixels[i * 4 + 2] = rnd() * 255;
    pixels[i * 4 + 3] = rnd() * 255;
  }
  const r = new Uint8Array(4096 * 6 * 4);
  for (let j = 0; j < 6; j++) {
    for (let i = 0; i < 4096; i++) {
      let x = i / 4096;
      let v = 0.5;
      for (let a = 0.61, k = 16; k <= 4096; k *= 2, a *= 0.59) v += a * (f(k * x + 6 * j, 18 * j) - 0.5);
      const cliff = f(x * 39 + 7, 5 * j);
      v += cliff * 0.24 - 0.1;
      let pines = rnd() ** 4 * 0.031;
      const off = 4 * (i + j * 4096);
      r[off] = clamp(0.47 + 0.84 * (v + pines - 0.47)) * 255;
      r[off + 1] = f(479 * x, 9 * j) * 255;
      r[off + 3] = 255;
    }
  }
  const ridge = tex(r, 4096, 6);
  ridge.generateMipmaps = false;
  ridge.minFilter = T.LinearFilter;
  const c = surface(4096, 512);
  const ctx = c.getContext('2d')!;
  for (let j = 0; j < 3; j++) {
    for (let x = 0; x < c.width;) {
      const w = 8 + rnd() * 48,
        h = Math.round((20 + rnd() ** 2.7 * 266) * (1 - 0.28 * j) + 60 * f(x / 180, 14 + j));
      ctx.fillStyle = ['#2f5065', '#173143', '#0c2034'][j];
      ctx.fillRect(x, 512 - h, w, h);
      ctx.fillStyle = '#000c1c42';
      ctx.fillRect(x + w * .7, 512 - h, w * .3, h);
      ctx.fillRect(x + 4, 505 - h, w * 0.62, 9);
      if (w > 21 && h > 85) {
        ctx.fillStyle = j === 2 ? '#e1ac73b0' : '#91deff9c';
        ctx.fillRect(x + 1, 513 - h, w * .67, 1.6);
        ctx.fillRect(x + 1, 513 - h, 1, h * .17);
      }
      if (rnd() < 0.23) {
        ctx.fillRect(x + 6, 491 - h, 2, 22);
        ctx.fillStyle = '#c98a67';
        ctx.fillRect(x + 6, 490 - h, 2, 2);
      }
      for (let a = 2; a < w - 3; a += 4)
        for (let k = 3; k < h; k += 6) {
          if (rnd() > 0.23) continue;
          ctx.fillStyle = rnd() < 0.53 ? '#ffb45f' : '#bfdbe7';
          ctx.globalAlpha = 0.41 + rnd() * 0.54;
          ctx.fillRect(x + a, 512 - k, 2.9, 2.6);
          ctx.globalAlpha = 1;
        }
      x += w + 2 + rnd() * 9;
    }
  }
  // 滨江岸线，成排路灯和间歇的树影共用远景贴图，倒影由同一画面采样。
  ctx.fillStyle = '#081a29';
  ctx.fillRect(0, 499, c.width, 13);
  for (let x = 0; x < c.width; x += 16) {
    const y = 494 + Math.round(2 * f(x / 140, 7));
    ctx.fillStyle = '#f3aa6640';
    ctx.fillRect(x, y + 7, 16, 1.5);
    if (f(x / 72, 3) < .36 || rnd() < .11) continue;
    const lamp = ctx.createRadialGradient(x, y, 1, x, y, 12);
    lamp.addColorStop(0, '#ffb75586');
    lamp.addColorStop(1, '#ffa74600');
    ctx.fillStyle = lamp;
    ctx.fillRect(x - 12, y - 12, 24, 24);
    ctx.fillStyle = '#fff3c5';
    ctx.fillRect(x - 1.5, y - 1, 3, 3);
  }
  const shore = new T.CanvasTexture(c);
  shore.wrapS = T.RepeatWrapping;
  return { noiseMap: { value: tex(pixels, 256, 256) }, heights: { value: ridge }, shore: { value: shore } };
}
const fields: Record<number, ReturnType<typeof field>> = {};
function fieldCache(k: number) {
  return (fields[k] ??= field(k));
}
