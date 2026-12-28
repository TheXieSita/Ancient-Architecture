import * as T from 'three';
import { pi, random, texture, Yard, V, type Ink } from './craft';

// 外滩银行建筑风貌。拱券从窗洞内缘向外挤出，石缝由分块砌体形成。
export function bund(m: Ink, night: boolean) {
  const y = new Yard(m),
    rand = random(361);
  // 把灯槽的投光烘进材质。曲面和立柱按自己的截面取样，不为每盏灯增加光源。
  const lit = (base: T.MeshStandardMaterial, stops: [number, string][]) => {
    const mat = base.clone();
    if (night) {
      mat.emissive.set(0xffffff);
      mat.emissiveMap = texture(128, (ctx) => {
        const g = ctx.createLinearGradient(0, 128, 0, 0);
        for (const [height, color] of stops) g.addColorStop(height, color);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
      });
      mat.emissiveMap.wrapT = T.ClampToEdgeWrapping;
    }
    return mat;
  };
  const copper = new T.MeshStandardMaterial({ color: '#437569', metalness: 0.46, roughness: 0.46 });
  const patina = lit(copper, [[0, '#8c7052'], [.11, '#346462'], [.4, '#0b3134'], [.91, '#152f33'], [1, '#886331']]);
  const warm = lit(m.gold, [[0, '#94512c'], [.36, '#f2bc75'], [.85, '#ffd691'], [1, '#996036']]);
  const pane = lit(m.pane, [[0, '#152937'], [.6, '#1b2e3b'], [1, '#385364']]);
  const wash = lit(m.trim, [[0, '#f5b56a'], [.18, '#956233'], [.55, '#482b1c'], [.87, '#a16c3a'], [1, '#efb972']]);
  const bronze = new T.MeshStandardMaterial({
    color: '#af8b52', metalness: .57, roughness: .42, emissive: night ? '#835528' : '#000000',
  });
  const light = night ? m.glow : m.trim;
  const ash = ['#f8f5eb', '#fffffc', '#e7ddce', '#fbf6ef', '#f1ede6'];
  const stone = () => ash[Math.floor(rand() * 5)];
  const lathe = (x: number, z: number, mat: T.Material, profile: number[][], segments = 32) => {
    y.surface(
      mat,
      new T.LatheGeometry(
        profile.map(([a, b]) => new T.Vector2(a, b)),
        segments,
      ).translate(x, 0, z),
    );
  };
  const archRadius = .68;
  function archGeometry(r: number) {
    const s = new T.Shape();
    s.absarc(0, 0, r, 0, pi, false);
    s.lineTo(-r - 0.13, 0);
    s.absarc(0, 0, r + 0.13, pi, 0, true);
    s.closePath();
    return new T.ExtrudeGeometry(s, {
      depth: 0.22, bevelThickness: 0.02, bevelSize: 0.016, bevelSegments: 2,
    });
  }
  const archFrame = archGeometry(archRadius);
  type Facade = Pick<Yard, 'box' | 'branch' | 'surface' | 'pole'>;
  function arch(y: Facade, x: number, h: number, z: number) {
    const r = archRadius;
    y.surface(m.trim, archFrame.clone().translate(x, h, z));
    for (let i = 0; i <= 12; i++) {
      const a = (pi * i) / 12;
      y.box(
        m.stone,
        x + (r + 0.07) * Math.cos(a),
        h + (r + 0.07) * Math.sin(a),
        z + 0.18,
        i === 6 ? 0.26 : 0.16,
        i === 6 ? 0.2 : 0.022,
        0.15,
        0,
        0,
        a,
      );
      if (i % 2 === 0)
        y.branch(m.gold, V(x, h, z + 0.03), V(x + r * Math.cos(a), h + r * Math.sin(a), z + 0.03), 0.021);
    }
  }
  function front(count: number, side: boolean) {
    const w = count * 2.12;
    // 对面的石块、窗格、拱券也进入同一材质批次。只在建造时换算一次朝向。
    const faces = [1, -1].map((sign) => {
      const angle = (side ? pi / 2 : 0) + (sign < 0 ? pi : 0);
      const origin = side ? V(sign * 11.66, 0, 0) : V(0, 0, sign * 5.3);
      const matrix = new T.Matrix4().makeRotationY(angle).setPosition(origin);
      return { angle, matrix };
    });
    const p = V(0, 0, 0);
    const f: Facade = {
      box(mat, x, h, z, w, height, d, rx = 0, ry = 0, rz = 0, color) {
        for (const { angle, matrix } of faces) {
          p.set(x, h, z).applyMatrix4(matrix);
          y.box(mat, p.x, p.y, p.z, w, height, d, rx, ry + angle, rz, color);
        }
      },
      pole(mat, x, h, z, r, height) {
        for (const { matrix } of faces) {
          p.set(x, h, z).applyMatrix4(matrix);
          y.pole(mat, p.x, p.y, p.z, r, height);
        }
      },
      branch(mat, a, b, r) {
        for (const { matrix } of faces) y.branch(mat, a.clone().applyMatrix4(matrix), b.clone().applyMatrix4(matrix), r);
      },
      surface(mat, geometry) {
        for (const { matrix } of faces) y.surface(mat, geometry.clone().applyMatrix4(matrix));
      },
    };
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * 2.12;
      for (let j = 0; j < 21; j++) {
        for (const s of [-1, 1]) {
          const ew = j < 7 ? 0.36 : j === 7 ? 0.46 : j === 8 ? 0.69 : 0.45;
          f.box(
            m.stone,
            x + s * (1.06 - ew * 0.5),
            0.52 + j * 0.427,
            0.09,
            ew,
            0.423,
            0.39,
            0,
            0,
            0,
            stone(),
          );
        }
        if ([0, 9, 10, 14, 15, 19, 20].includes(j))
          f.box(m.stone, x, 0.52 + j * 0.427, 0.09, 1.413, 0.423, 0.385, 0, 0, 0, stone());
      }
      for (const [level, h] of [
        [0.79, 3.55],
        [5.03, 1.38],
        [7.16, 1.38],
      ]) {
        const high = level < 1,
          r = high ? archRadius : 0.57;
        const open = rand() > (night ? 0.48 : 0.75) || (night && high && !side && Math.abs(x) < 4.5);
        f.box(open ? warm : pane, x, level + h / 2, 0.044, 2 * r + 0.09, h, 0.15);
        for (const s of [-1, 1]) {
          f.box(
            m.trim,
            x + s * (r + 0.065),
            level + (high ? 1.27 : h / 2),
            0.3,
            0.125,
            high ? 2.54 : h,
            0.235,
          );
          f.box(m.black, x + s * r * 0.45, level + h * 0.45, 0.169, 0.041, h * 0.9, 0.072);
        }
        for (const k of high ? [0.35, 0.7] : [0.51, 0.97])
          f.box(m.black, x, level + k * h, 0.168, 2 * r, 0.056, 0.089);
        f.box(m.trim, x, level - 0.065, 0.32, 2 * r + 0.45, 0.126, 0.44);
        if (high) arch(f, x, 3.3, 0.19);
        else {
          f.box(m.trim, x, level + h, 0.27, 1.54, 0.13, 0.37);
          f.box(m.stone, x, level + h + 0.094, 0.3, 1.72, 0.073, 0.44);
        }
      }
      for (const sign of [-1, 1]) {
        if (i > 0 && sign === -1) continue;
        f.box(wash, x + sign * 1.06, 6.62, 0.34, 0.245, 4.26, 0.19);
      }
      for (let k = -2; k <= 2; k++) {
        f.box(m.trim, x + k * 0.42, 9.22, 0.42, 0.21, 0.21, 0.42);
        f.pole(m.stone, x + k * 0.42, 9.91, 0.13, 0.067, 0.6);
      }
      f.box(m.stone, x + 1.04, 9.92, 0.13, 0.29, 0.68, 0.43);
    }
    for (const [h, d, b] of [
      [0.18, 0.36, 0.55],
      [0.47, 0.19, 0.49],
      [4.52, 0.19, 0.55],
      [4.72, 0.1, 0.68],
      [6.78, 0.12, 0.48],
      [9, 0.2, 0.47],
      [9.39, 0.12, 0.62],
      [9.51, 0.18, 0.75],
      [10.26, 0.15, 0.49],
    ])
      f.box(h === 9 || h === 4.52 ? wash : m.trim, 0, h, 0.16, w + 0.52, d, b + 0.28);
  }
  front(11, false);
  front(5, true);
  y.box(m.edge, 0, 0.13, 0, 23.85, 0.27, 11.21);
  y.box(m.stone, 0, 4.7, 0, 22.28, 9.39, 9.86);
  y.box(m.edge, 0, 9.56, 0, 23.63, 0.19, 10.83);
  // 在柱身截面直接刻出十六道凹槽，不额外堆叠细圆柱。
  const column = new T.LatheGeometry([
      [0.55, 0.89],
      [0.55, 1.19],
      [0.43, 1.24],
      [0.46, 1.31],
      [0.42, 1.43],
      [0.36, 1.47],
      [0.325, 6.98],
      [0.39, 7.05],
      [0.38, 7.17],
      [0.55, 7.42],
      [0.55, 7.55],
    ].map(([r, h]) => new T.Vector2(r, h)), 64);
  const positions = column.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const h = positions.getY(i);
    if (h >= 1.47 && h <= 6.99) {
      const groove = 1 - .076 * Math.sin(Math.atan2(positions.getX(i), positions.getZ(i)) * 8) ** 2;
      positions.setXYZ(i, positions.getX(i) * groove, h, positions.getZ(i) * groove);
    }
    column.getAttribute('uv').setY(i, (h - .89) / 6.66);
  }
  column.computeVertexNormals();
  for (let i = 0; i < 6; i++) {
    const x = 1.94 * (i - 2.5), z = 6.59;
    y.surface(wash, column.clone().translate(x, 0, z));
    lathe(x, z, bronze, [[.43, 1.32], [.47, 1.34], [.47, 1.39], [.43, 1.4]]);
    lathe(x, z, bronze, [[.37, 7.08], [.42, 7.1], [.42, 7.15], [.37, 7.17]]);
    for (let j = 0; j < 12; j++) {
      const a = j * pi / 6;
      y.box(m.stone, x + .49 * Math.sin(a), 7.3, z + .49 * Math.cos(a), .106, .3, .12, .44, a);
    }
    y.box(m.trim, x, 7.55, z, 1.16, 0.22, 1.17);
  }
  for (const [h, w, d] of [
    [0.66, 11.65, 1],
    [7.96, 11.7, 0.77],
    [8.4, 12.03, 0.16],
    [8.69, 11.8, 0.44],
    [9.03, 12.21, 0.19],
    [9.23, 12.43, 0.18],
  ]) {
    y.box(h === 7.96 ? wash : m.trim, 0, h, 6.26, w, d, 2.37);
  }
  for (let j = 0; j < 8; j++) {
    y.box(m.stone, 0, 0.071 + j * 0.134, 9.45 - j * 0.29, 11.81, 0.15, 0.62);
    y.box(m.edge, 0, 0.116 + j * 0.134, 9.769 - j * 0.29, 11.81, 0.029, 0.044);
  }
  for (let i = -15; i <= 15; i++) y.box(m.stone, i * 0.373, 8.87, 7.49, 0.17, 0.24, 0.25);
  // 门廊檐带、凹板和转角压石
  for (const s of [-1, 1])
    for (const d of [-1, 1]) {
      y.box(m.stone, s * 11.65, 4.79, d * 5.3, 0.68, 9.51, 0.68);
      for (const h of [0.38, 4.49, 9.36]) y.box(m.trim, s * 11.65, h, d * 5.3, 0.86, 0.24, 0.86);
    }
  for (const h of [7.72, 8.21]) y.box(bronze, 0, h, 7.465, 11.63, 0.085, 0.13);
  for (let k = -2; k <= 2; k++) {
    y.box(m.stone, k * 1.94, 7.96, 7.45, 1.71, 0.32, 0.055);
    y.box(wash, k * 1.94, 7.96, 7.49, 1.55, 0.21, 0.052);
    y.box(bronze, k * 1.94, 7.96, 7.54, .19, .19, .08, 0, 0, pi / 4);
  }
  // 阶前铸铜灯柱和乳白球罩。
  for (const s of [-1, 1]) {
    const x = s * 5.54, z = 7.42;
    y.box(m.stone, x, 1.19, z, .62, .64, .62);
    y.box(m.trim, x, 1.51, z, .72, .14, .72);
    lathe(x, z, bronze, [[.26, 1.58], [.25, 1.72], [.12, 1.83], [.078, 2.62], [.18, 2.76], [.15, 2.81]], 16);
    y.ball(light, x, 3.03, z, .265, .29, .265);
    for (const k of [-1, 1]) {
      y.branch(bronze, V(x, 2.26, z), V(x + .34 * k, 2.55, z), .047);
      y.ball(light, x + .34 * k, 2.66, z, .155, .17, .155);
    }
  }
  // 氧化铜穹顶，鼓座、放射肋与采光亭
  lathe(
    0,
    0,
    m.trim,
    [
      [5, 9.5],
      [5, 9.97],
      [4.62, 10.12],
      [4.4, 10.31],
      [4.4, 10.61],
      [4.2, 10.7],
      [4.16, 12.43],
      [4.41, 12.51],
      [4.41, 12.77],
      [4.12, 12.87],
    ],
    64,
  );
  const dome = Array.from({ length: 25 }, (_, i) => [
    4.14 * Math.cos((pi * i) / 48),
    12.8 + 3.84 * Math.sin((pi * i) / 48),
  ]);
  lathe(0, 0, patina, dome, 96);
  lathe(0, 0, bronze, [[4.36, 10.54], [4.47, 10.55], [4.47, 10.63], [4.2, 10.66]], 64);
  lathe(0, 0, bronze, [[4.4, 12.7], [4.46, 12.72], [4.46, 12.79], [4.08, 12.88]], 64);
  for (let j = 0; j < 24; j++) {
    const a = (j * pi) / 12,
      rad = (r: number, h: number) => V(Math.sin(a) * r, h, Math.cos(a) * r);
    const path = new T.CatmullRomCurve3(dome.slice(0, 22).map(([r, h]) => rad(r + .035, h)));
    y.surface(j % 2 ? copper : bronze, new T.TubeGeometry(path, 21, .056, 5));
    const trim = (mat: T.Material, d: number, x: number, h: number, w: number, height: number, depth: number) => {
      const p = rad(d, h);
      y.box(mat, p.x + x * Math.cos(a), h, p.z - x * Math.sin(a), w, height, depth, 0, a);
    };
    if (j % 2) {
      trim(warm, 4.21, 0, 11.55, .86, 1.39, .095);
      for (const x of [-.45, 0, .45]) trim(m.black, 4.28, x, 11.55, .064, 1.43, .08);
      for (const h of [10.86, 11.81, 12.24]) trim(m.black, 4.28, 0, h, .95, .061, .08);
      for (const h of [10.77, 12.34]) trim(m.trim, 4.29, 0, h, 1.15, .13, .3);
    } else {
      trim(wash, 4.26, 0, 11.54, .32, 1.68, .25);
      for (const h of [10.77, 12.35]) trim(m.trim, 4.27, 0, h, .54, .18, .4);
    }
  }
  lathe(0, 0, copper, [
    [1.1, 16.44],
    [1.1, 16.65],
    [0.77, 16.82],
    [0.47, 16.86],
    [0.47, 17.47],
    [0.89, 17.53],
    [0.8, 17.7],
    [0.15, 18.04],
    [0.036, 18.88],
    [0, 18.99],
  ]);
  lathe(0, 0, warm, [[.756, 16.8], [.756, 17.52]]);
  lathe(0, 0, bronze, [[1.14, 16.58], [1.14, 16.66], [.83, 16.76]]);
  lathe(0, 0, bronze, [[.89, 17.53], [.91, 17.59], [.75, 17.62]]);
  y.ball(light, 0, 18.87, 0, .087, .087, .087);
  for (let i = 0; i < 10; i++)
    y.pole(bronze, 0.79 * Math.sin((i * pi) / 5), 17.13, 0.79 * Math.cos((i * pi) / 5), 0.046, 0.72);
  y.shade(0, 0, 1, 42, 28);
  y.shade(0, 0, 7, 24, 11);
  return y.finish();
}
