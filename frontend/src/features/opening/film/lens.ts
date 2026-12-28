import * as T from 'three';
export type Landing = { cx: number; cy: number; width: number };

// 平移和缩放只作用于听雨轩的投影，水面与远景保持稳定。抛物线在两端速度归零。
const crop = new T.Matrix4();
export function flyToSeal(
  camera: T.PerspectiveCamera,
  home: Landing,
  progress: number,
  span: number,
  modelHeight: number,
) {
  const as = camera.aspect;
  const width = span / (10 * as);
  const ratio = (home.width * 0.78) / width;
  const startX = as < 1.1 ? 0.5 : 0.722;
  const startY = 0.571 + (1.78 - span * modelHeight * 0.5) / 10;
  const x = T.MathUtils.lerp(startX, home.cx, progress);
  const y = T.MathUtils.lerp(startY, home.cy, progress) - 0.092 * Math.sin(Math.PI * progress);
  const scale = T.MathUtils.lerp(1, ratio, progress * (1.33 - 0.33 * progress));
  crop.makeScale(scale, scale, 1);
  crop.setPosition(2 * x - 1 - scale * (2 * startX - 1), 1 - 2 * y - scale * (1 - 2 * startY), 0);
  camera.projectionMatrix.premultiply(crop);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
