import * as T from 'three';
import { Yard, pi, V, type Ink } from './craft';
import { pine, rockery, screens } from './ornament';

// 借用听雨轩成对的八瓣灯，按灯钩的锚点安放，保留灯筋、穗子和透光灯绢。
export function hangLanterns(y: Yard, hall: T.Object3D, scale: number, height: number, z: number) {
  const pair = hall.getObjectByName('Lanterns')?.clone();
  if (!pair) return;
  pair.scale.setScalar(scale);
  pair.position.set(0, height - 2.63 * scale, z - 2.02 * scale);
  y.group.add(pair);
}

// 月洞内留出远山，几枝竹只在右侧探入。叶片按枝条方向收尖，合成一批。
function bamboo(y: Yard) {
  const m = y.ink;
  const leaves: number[] = [];
  for (let j = 0; j < 3; j++) {
    const base = V(5.84 + 0.22 * j, 0.6, -0.36 - j * 0.29);
    const tip = V(5.38 + 0.51 * j, 3.09 + j * 0.16, base.z);
    y.branch(m.jade, base, tip, 0.024);
    for (let i = 1; i <= 4; i++) {
      const p = base.clone().lerp(tip, i * 0.205);
      const dir = (j + i) % 2 ? 1 : -1;
      const end = p.clone().add(V(dir * (0.26 + 0.03 * i), 0.22, 0.02));
      y.branch(m.jade, p, end, 0.013);
      for (let k = 0; k < 7; k++) {
        const a = end.clone().lerp(p, k * 0.1);
        const angle = 0.85 - (k % 4) * 0.53 - i * 0.14;
        const length = 0.24 + 0.1 * Math.sin(3 * i + k * 1.4);
        const b = a.clone().add(V(dir * length * Math.cos(angle), length * Math.sin(angle), 0.03));
        const mid = a.clone().lerp(b, 0.46);
        const w = V(-0.033 * Math.sin(angle), 0.033 * dir * Math.cos(angle), 0);
        const left = mid.clone().add(w), right = mid.clone().sub(w);
        for (const v of [a, right, b, a, b, left]) leaves.push(v.x, v.y, v.z);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(leaves, 3));
  g.computeVertexNormals();
  y.surface(m.jade, g);
}

export function garden(m: Ink, hall: T.Object3D) {
  const y = new Yard(m);
  // 退进的临水轩廊与实墙，中间八扇花窗
  y.box(m.rock, 0, 0.24, -0.8, 14, 0.53, 7);
  y.box(m.stone, 0, 0.55, -0.8, 14.1, 0.12, 7.1);
  y.box(m.plaster, 0, 1.82, -1.67, 7.84, 2.5, 0.22);
  for (const s of [-1, 1]) {
    y.box(m.plaster, s * 3.88, 1.81, 0.05, 0.18, 2.51, 3.73);
    y.box(m.plaster, s * 3.16, 1.81, 1.82, 1.5, 2.51, 0.27);
    y.box(m.edge, s * 3.15, 0.81, 1.97, 1.48, 0.4, 0.045);
    y.box(m.wood, s * 3.15, 2.06, 1.994, 1.06, 1.19, 0.082);
    const cx = s * 3.15;
    y.box(m.glow, cx, 2.06, 2.04, 0.94, 1.07, 0.052, 0, 0, 0, '#b49473');
    y.box(m.stone, cx, 1.44, 2.04, 1.23, 0.09, 0.29);
    // 四合如意窗。格心和外框留一道浅浅的透光缝。
    for (const k of [-1, 1]) {
      y.box(m.wood, cx + k * 0.39, 2.06, 2.081, 0.038, 1.07, 0.058);
      y.box(m.wood, cx, 2.06 + k * 0.45, 2.081, 0.94, 0.038, 0.058);
      for (const l of [-1, 1])
        y.box(m.wood, cx + k * 0.272, 2.06 + l * 0.334, 2.078, 0.34, 0.043, 0.041, 0, 0, k * l * pi / 4);
    }
    for (let i = 0; i < 4; i++) {
      const angle = i * pi / 2;
      y.surface(m.wood, new T.TorusGeometry(0.155, 0.023, 5, 22)
        .translate(cx + Math.cos(angle) * 0.19, 2.06 + Math.sin(angle) * 0.19, 2.09));
    }
    y.box(m.wood, cx, 2.06, 2.09, 0.114, 0.114, 0.06, 0, 0, pi / 4);
    for (const x of [2.41, 3.87, 0.8]) y.pole(m.wood, x * s, 1.87, 2.19, 0.093, 2.57);
  }
  screens(y, 8, 0.6, 2.22, 0.62, 1.87);
  y.box(m.wood, 0, 2.98, 2.17, 8.21, 0.29, 0.26);
  y.box(m.edge, 0, 0.692, 2.21, 5.03, 0.14, 0.39);
  y.box(m.stone, 0, 0.632, 2.55, 5.24, 0.07, 0.36);
  hangLanterns(y, hall, 1.47, 2.91, 2.4);
  y.shade(0, 0.62, 0, 12, 6);
  const roof = hall.getObjectByName('Roof')!.clone();
  roof.scale.set(1.34, 0.89, 1.02);
  roof.position.set(0, 0.61, -0.24);
  y.group.add(roof);
  // 月洞由墙体挤出时直接扣除
  const shape = new T.Shape();
  shape.moveTo(-2, 0);
  shape.lineTo(2, 0);
  shape.lineTo(2, 2.98);
  shape.lineTo(-2, 2.98);
  shape.closePath();
  const gate = new T.Path();
  gate.absarc(0, 1.34, 1.22, 0, pi * 2, true);
  shape.holes.push(gate);
  y.surface(
    m.plaster,
    new T.ExtrudeGeometry(shape, { depth: 0.23, bevelEnabled: false, curveSegments: 36 }).translate(5.3, 0.55, 0.34),
  );
  // 青砖券口用放射状楔砖拼合，内圈沿洞深包边，外圈压一道细石线。
  y.surface(m.dark, new T.RingGeometry(1.19, 1.428, 72).translate(5.3, 1.89, 0.577));
  y.surface(m.dark, new T.TorusGeometry(1.205, 0.045, 7, 72).translate(5.3, 1.89, 0.647));
  y.surface(m.edge, new T.TorusGeometry(1.433, 0.026, 6, 72).translate(5.3, 1.89, 0.611));
  const wedge = new T.BoxGeometry(1, 1, 0.083);
  const p = wedge.getAttribute('position');
  const count = 44;
  for (let i = 0; i < p.count; i++) {
    const r = 1.318 + 0.17 * p.getX(i), a = 1.83 * pi / count * p.getY(i);
    p.setXYZ(i, r * Math.cos(a), r * Math.sin(a), p.getZ(i));
  }
  wedge.computeVertexNormals();
  for (let i = 0; i < count; i++) {
    const a = 2 * pi * i / count;
    if (Math.sin(a) > -0.9)
      y.surface(i % 4 ? m.edge : m.rock, wedge.clone().rotateZ(a).translate(5.3, 1.89, 0.609));
  }
  y.box(m.edge, 5.3, 0.685, 0.48, 2.17, 0.15, 0.68);
  y.box(m.stone, 5.3, 0.775, 0.48, 2.11, 0.054, 0.74);
  bamboo(y);
  for (let j = 0; j < 36; j++) y.pole(m.dark, 3.36 + j * 0.112, 3.56, 0.42, 0.066, 0.79, pi / 2);
  y.box(m.dark, 5.3, 3.52, 0.42, 4.15, 0.12, 0.8);
  // 石桥位于右侧，由独立楔形拱石承托
  const bridge = new Yard(m);
  for (let j = 0; j < 29; j++) {
    const a = (j * pi) / 29,
      b = ((j + 1) * pi) / 29 - 0.002;
    const s = new T.Shape();
    for (const [i, [t, r]] of [
      [a, 1],
      [b, 1],
      [b, 1.34],
      [a, 1.34],
    ].entries()) {
      const x = 7.56 - 2.42 * r * Math.cos(t),
        v = 1.16 * r * Math.sin(t);
      if (i) s.lineTo(x, v);
      else s.moveTo(x, v);
    }
    s.closePath();
    bridge.surface(
      j % 4 ? m.stone : m.trim,
      new T.ExtrudeGeometry(s, {
        depth: 1.42,
        bevelSize: 0.012,
        bevelThickness: 0.012,
        bevelSegments: 1,
      }).translate(0, 0, 2.46),
    );
  }
  for (const z of [2.53, 3.8])
    for (let j = 0; j <= 12; j++) {
      const p = (k: number, h: number) =>
        V(7.56 + (k - 6) * 0.49, h + 1.554 * Math.sqrt(1 - ((k - 6) / 6.62) ** 2), z);
      const a = p(j, 0.252);
      bridge.pole(m.edge, a.x, a.y, a.z, 0.061, 0.68);
      bridge.ball(m.stone, a.x, a.y + 0.352, z, 0.075, 0.082, 0.075);
      if (j < 12) bridge.branch(m.edge, p(j, 0.5), p(j + 1, 0.5), 0.055);
    }
  for (const side of [-1, 1]) {
    const x = 7.56 + side * 3.18;
    bridge.box(m.rock, x, 0.345, 3.17, 0.78, 0.71, 1.66);
    bridge.box(m.stone, x, 0.71, 3.17, 0.87, 0.09, 1.71);
    for (let i = 0; i < 3; i++)
      bridge.box(m.rock, x + side * (0.59 + 0.31 * i), 0.31 - 0.08 * i, 3.17, 0.36, 0.62 - 0.16 * i, 1.62);
  }
  // 接入园门前的岸台，桥头不再止于水中。
  y.box(m.rock, 4.79, 0.25, 3.12, 1.42, 0.51, 1.65);
  y.box(m.stone, 4.79, 0.546, 3.12, 1.52, 0.08, 1.68);
  for (const side of [-1, 1]) {
    y.box(m.wood, side * 2.92, 2.91, 2.28, 0.96, 0.14, 0.34);
    y.box(m.wood, side * 3.81, 2.84, 0.12, 0.27, 0.22, 4.23);
  }
  const arch = bridge.finish();
  arch.scale.set(0.74, 0.79, 0.85);
  arch.position.set(1.62, 0, 0.78);
  y.group.add(arch);
  // 湖石后的折墙收住岸线
  y.box(m.plaster, -5.54, 1.64, -0.91, 3.95, 2.26, 0.24);
  y.box(m.dark, -5.54, 2.81, -0.91, 4.09, 0.16, 0.61);
  y.box(m.edge, -5.54, 0.84, -0.91, 4.01, 0.63, 0.29);
  pine(y, -5.51, 1, 5.73, 317, 0.46);
  rockery(y, -5.85, 2.56, 1.57, 8);
  rockery(y, 9.8, 2.76, 1.16, 1);
  return y.finish();
}
