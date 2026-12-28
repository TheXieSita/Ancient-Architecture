import {useEffect, useRef} from 'react';

/** 顺滑凹弧六芒星 SVG 路径（用于侧栏微标，与点击弹跳六芒星统一造型） */
function starPath(points: number, outer: number, inner: number, cx = 12, cy = 12) {
  let d = '';
  for (let i = 0; i < points; i++) {
    const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / points;
    const a1 = -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / points;
    const mid = (a0 + a1) / 2;
    const x0 = cx + Math.cos(a0) * outer;
    const y0 = cy + Math.sin(a0) * outer;
    const mx = cx + Math.cos(mid) * inner;
    const my = cy + Math.sin(mid) * inner;
    const x1 = cx + Math.cos(a1) * outer;
    const y1 = cy + Math.sin(a1) * outer;
    if (i === 0) d += `M${x0.toFixed(2)} ${y0.toFixed(2)}`;
    d += `Q${mx.toFixed(2)} ${my.toFixed(2)} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  return d + 'Z';
}

const SIX_STAR_PATH = starPath(6, 11.6, 2.2);

export function GeminiStar({size = 14, className = ''}: {size?: number; className?: string}) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <linearGradient id="nav-hexstar" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#f0d8a8"/>
        <stop offset="50%" stopColor="#d9ae5f"/>
        <stop offset="100%" stopColor="#b88430"/>
      </linearGradient>
    </defs>
    <path d={SIX_STAR_PATH} fill="url(#nav-hexstar)"/>
  </svg>;
}

type Particle = {
  x: number; y: number;
  vx: number; vy: number;
  rot: number; vrot: number;
  size: number;
  points: 6 | 4;
  age: number;
  life: number;
  hueShift: number;
};

/** 在离屏贴图上预绘高清四色渐变凹弧六芒星/四芒星，保证点击连发也满帧 120fps */
function makeStarSprite(points: 6 | 4, pixelSize = 72) {
  const c = document.createElement('canvas');
  c.width = c.height = pixelSize;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const half = pixelSize / 2;
  const outer = half * 0.90;
  const inner = points === 6 ? half * 0.16 : half * 0.14;

  ctx.translate(half, half);
  ctx.beginPath();
  for (let i = 0; i < points; i++) {
    const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / points;
    const a1 = -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / points;
    const mid = (a0 + a1) / 2;
    const x0 = Math.cos(a0) * outer;
    const y0 = Math.sin(a0) * outer;
    const mx = Math.cos(mid) * inner;
    const my = Math.sin(mid) * inner;
    const x1 = Math.cos(a1) * outer;
    const y1 = Math.sin(a1) * outer;
    if (i === 0) ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(mx, my, x1, y1);
  }
  ctx.closePath();

  // 宋韵泥金与朱砂微芒：温润克制，呼应宣纸与朱砂印泥
  if (typeof ctx.createConicGradient === 'function') {
    const grad = ctx.createConicGradient(-Math.PI / 2, 0, 0);
    grad.addColorStop(0.00, '#f0d8a8');
    grad.addColorStop(0.28, '#d9ae5f');
    grad.addColorStop(0.55, '#bf8f38');
    grad.addColorStop(0.78, '#c44b3b');
    grad.addColorStop(1.00, '#f0d8a8');
    ctx.fillStyle = grad;
  } else {
    const grad = ctx.createLinearGradient(-outer, -outer, outer, outer);
    grad.addColorStop(0, '#f0d8a8');
    grad.addColorStop(0.55, '#d9ae5f');
    grad.addColorStop(1, '#c44b3b');
    ctx.fillStyle = grad;
  }
  ctx.fill();

  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, outer * 0.45);
  core.addColorStop(0, 'rgba(255, 250, 236, 0.72)');
  core.addColorStop(1, 'rgba(255, 250, 236, 0)');
  ctx.fillStyle = core;
  ctx.fill();

  return c;
}

const GRAVITY = 1280; // px/s² 真实重力加速度

/**
 * 全页面任意点击弹跳六芒星：
 * 点到哪就在哪弹出一簇四色流光六芒星（配少量小四芒星），按真实抛体自由落体弧线弹起、旋转下落并渐隐消失；
 * 无粒子时自动暂停 rAF，静置 0% 性能占用。
 */
export function SparkleLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const hexSprite = makeStarSprite(6, 56);
    const quadSprite = makeStarSprite(4, 48);
    const particles: Particle[] = [];
    let raf = 0;
    let last = 0;
    let width = 0;
    let height = 0;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();

    function spawn(x: number, y: number) {
      // 轻盈泥金星砂微芒（4–5 颗小巧星点，不喧宾夺主）
      const specs: {size: number; points: 6 | 4; vxMin: number; vxMax: number; vyMin: number; vyMax: number; life: number}[] = [
        {size: 16, points: 6, vxMin: -52, vxMax: 52, vyMin: -250, vyMax: -185, life: 0.72},
        {size: 12, points: 6, vxMin: -115, vxMax: -36, vyMin: -220, vyMax: -145, life: 0.66},
        {size: 11, points: 4, vxMin: 36, vxMax: 115, vyMin: -215, vyMax: -140, life: 0.64},
        {size: 9, points: 4, vxMin: -85, vxMax: 85, vyMin: -280, vyMax: -195, life: 0.58},
      ];
      for (const s of specs) {
        const vx = s.vxMin + Math.random() * (s.vxMax - s.vxMin);
        const vy = s.vyMin + Math.random() * (s.vyMax - s.vyMin);
        particles.push({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 6,
          vx,
          vy,
          rot: (Math.random() - 0.5) * 0.9,
          vrot: (Math.random() < 0.5 ? -1 : 1) * (2.6 + Math.random() * 3.8),
          size: s.size,
          points: s.points,
          age: 0,
          life: s.life + Math.random() * 0.14,
          hueShift: Math.random() * Math.PI * 2,
        });
      }
      // 防止狂点堆积过多粒子
      if (particles.length > 72) particles.splice(0, particles.length - 72);
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    }

    function tick(now: number) {
      const dt = Math.min((now - last) / 1000, 0.04);
      last = now;
      ctx!.clearRect(0, 0, width, height);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          particles.splice(i, 1);
          continue;
        }
        // 牛顿抛体与自由落体方程：v_y += g * dt，轻微空气阻尼
        p.vy += GRAVITY * dt;
        p.vx *= Math.pow(0.988, dt * 60);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;

        const t = p.age / p.life;
        // 弹出瞬间轻弹放大 -> 空中饱满 -> 下落末段柔和渐隐缩小
        const scale = t < 0.12
          ? 0.35 + (t / 0.12) * 0.78
          : t < 0.68
            ? 1.13 - ((t - 0.12) / 0.56) * 0.16
            : Math.max(0.2, 0.97 * (1 - (t - 0.68) / 0.32));
        const alpha = t < 0.08
          ? t / 0.08
          : t < 0.65
            ? 1
            : Math.max(0, 1 - (t - 0.65) / 0.35);

        const drawSize = p.size * scale;
        ctx!.save();
        ctx!.globalAlpha = alpha * 0.78;
        ctx!.translate(p.x, p.y);
        ctx!.rotate(p.rot);
        ctx!.drawImage(p.points === 6 ? hexSprite : quadSprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
        ctx!.restore();
      }

      if (particles.length > 0) {
        raf = requestAnimationFrame(tick);
      } else {
        ctx!.clearRect(0, 0, width, height);
        raf = 0;
      }
    }

    function onPointerDown(e: PointerEvent) {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      // 在画选区框或旋转 3D 模型时不干扰拖拽视线，页面其他任意位置点击都弹跳六芒星
      if (target?.closest('.detail-plane.selecting, .supp-plane, model-viewer')) return;
      spawn(e.clientX, e.clientY);
    }

    window.addEventListener('resize', resize);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('resize', resize);
      document.removeEventListener('pointerdown', onPointerDown, true);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return <canvas ref={canvasRef} className="sparkle-canvas" aria-hidden="true"/>;
}
