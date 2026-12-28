import * as T from 'three';
import { random, surface } from './craft';

// 仅用于玻璃幕墙里的远景反光。保持原有构图坐标，避免按整屏逐像素计算玻璃上的颗粒。
export function backdrop(night: boolean, city: boolean) {
  const c = surface(512, 288);
  const ctx = c.getContext('2d')!,
    r = random(city ? 83 : 72);
  ctx.scale(0.25, 0.25);
  const grad = ctx.createLinearGradient(0, 0, 0, 1152);
  const colors = night
    ? ['#10212e', '#304651', '#54707a', '#273f47', '#112832']
    : ['#bcc9c8', '#ebe8dc', '#fcf4df', '#e8e4d9', '#cbc8ba'];
  [0, 0.37, 0.62, 0.8, 1].forEach((v, i) => grad.addColorStop(v, colors[i]));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 1152);
  const light = ctx.createRadialGradient(1440, 405, 5, 1440, 405, 995);
  light.addColorStop(0, night ? '#a7c4ce42' : '#fff7deef');
  light.addColorStop(1, '#ffedc900');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 2048, 1152);
  for (let k = 0; k < 5; k++) {
    const floor = 744 + 32 * k;
    const g = ctx.createLinearGradient(0, 370 + 72 * k, 0, floor + 15);
    g.addColorStop(0, night ? '#071b2566' : '#617c7c5a');
    g.addColorStop(0.63, night ? '#142b3766' : '#6b85863a');
    g.addColorStop(1, night ? '#142b3700' : '#758f8f00');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, floor + 20);
    let drift = 0;
    for (let i = 0; i < 2049; i++) {
      const x = i / 211 + k * 1.84;
      drift = 0.976 * drift + (r() - 0.5) * 5;
      let h =
        (Math.sin(x * 1.67) * 57 +
          Math.cos(3.48 * x) * 32 +
          Math.sin(9 * x) * 12 +
          Math.sin(18 * x) * 6 +
          Math.cos(46 * x) * 3 +
          drift) *
        (1 - k * 0.108);
      ctx.lineTo(i, (city ? 610 : 534) + 55 * k + h * (city ? 0.48 : 0.85) - 54 * Math.cos(i / 480));
    }
    ctx.lineTo(2048, floor + 20);
    ctx.closePath();
    ctx.fill();
    if (city && k >= 2) {
      for (let i = 0; i < 170; i++) {
        const x = r() * 2048,
          w = r() * 32 + 5,
          h = (r() ** 3 * 143 + 12) * (1 - 0.24 * (k - 2));
        ctx.fillRect(x, floor - h, w, h + 15);
        ctx.fillRect(x + 5, floor - h - 8, w - 8, 8);
      }
    }
  }
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}
