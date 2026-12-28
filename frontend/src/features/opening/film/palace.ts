import * as T from 'three';
import { Yard, pi, type Ink } from './craft';
import { hangLanterns } from './garden';
import { polychrome, screens } from './ornament';

// 两层翼角下悬风铎，翻口和铎舌并入原有的金饰批次。
function cornerBells(y: Yard, scale: number, offset: number, stretch: number) {
  const m = y.ink;
  const profile = [
    [0.156, 0], [0.19, 0], [0.19, 0.036], [0.146, 0.074], [0.116, 0.24],
    [0.102, 0.273], [0.046, 0.31], [0.042, 0.36], [0, 0.36],
  ].map(([r, h]) => new T.Vector2(r, h));
  const bell = new T.LatheGeometry(profile, 12);
  const size = scale / 2.32;
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      const x = side * 3.55 * scale * stretch;
      const z = (0.18 + end * 2.55) * scale;
      const h = offset + 3.23 * scale - 0.72 * size;
      y.surface(m.gold, bell.clone().scale(size, size, size).translate(x, h, z));
      y.pole(m.gold, x, h + 0.54 * size, z, 0.027 * size, 0.47 * size);
      y.pole(m.red, x, h - 0.12 * size, z, 0.021 * size, 0.29 * size);
      y.ball(m.gold, x, h - 0.043 * size, z, 0.065 * size, 0.064 * size, 0.065 * size);
      y.box(m.red, x, h - 0.31 * size, z, 0.156 * size, 0.156 * size, 0.032 * size, 0, 0, pi / 4);
    }
}

export function palace(m: Ink, hall: T.Object3D) {
  const colour = polychrome();
  const lower = new Yard(m),
    upper = new Yard(m);
  const roof = hall.getObjectByName('Roof'),
    brackets = hall.getObjectByName('Dougong');
  if (!roof || !brackets) throw Error('听雨轩缺少屋面或铺作');
  lower.box(m.rock, 0, 0.46, 0, 14, 0.92, 10);
  lower.shade(0, 0, 0, 30, 23);
  lower.box(m.stone, 0, 0.96, 0, 14.55, 0.19, 10.55);
  lower.box(m.edge, 0, 0.2, 0, 14.5, 0.25, 10.5);
  // 踏跺的鼻口朝外，踏面与两侧垂带共用同一坡度。
  for (let i = 0; i < 7; i++) {
    const h = (i + 1) * 0.15, z = 6.82 - i * 0.256;
    lower.box(m.rock, 0, h / 2, z, 5.2, h, 0.266);
    lower.box(m.stone, 0, h - 0.027, z + 0.06, 5.2, 0.06, 0.18);
  }
  for (const z of [-3.57, 4.23]) {
    lower.box(m.wood, 0, 5.68, z, 12.2, 0.47, 0.4);
    lower.box(colour, 0, 5.64, z + 0.23, 12.18, 0.35, 0.055);
    lower.box(m.gold, 0, 5.43, z + 0.23, 12.18, 0.041, 0.08);
  }
  for (const s of [-1, 1]) {
    const slope = Math.atan2(0.15, 0.256);
    lower.box(m.stone, s * 2.78, 0.62, 6.04, 0.39, 0.41, 2.24, slope);
    lower.box(m.trim, s * 2.78, 0.81, 6.14, 0.42, 0.063, 2.24, slope);
    lower.box(m.edge, s * 2.78, 0.184, 7.04, 0.5, 0.38, 0.44);
    lower.box(m.stone, s * 2.78, 0.386, 7.04, 0.53, 0.088, 0.46);
    for (let j = 0; j < 6; j++) {
      const px = s * (2.83 + j * 0.78);
      lower.box(m.stone, px, 1.62, 5, 0.24, 1.21, 0.24);
      lower.box(m.trim, px, 2.13, 5, 0.31, 0.086, 0.31);
      lower.ball(m.stone, px, 2.29, 5, 0.147, 0.19, 0.147);
      if (j < 5) {
        lower.box(m.stone, px + s * 0.39, 1.54, 5, 0.63, 0.54, 0.13);
        lower.box(m.edge, px + s * 0.39, 1.59, 5.074, 0.45, 0.24, 0.02);
        lower.box(m.stone, px + s * 0.39, 1.59, 5.092, 0.155, 0.155, 0.03, 0, 0, pi / 4);
        lower.box(m.trim, px + s * 0.39, 1.95, 5, 0.65, 0.12, 0.21);
      }
    }
    for (const x of [2.28, 5.9])
      for (const z of [-3.57, 0, 4.23]) {
        lower.pole(m.red, s * x, 3.46, z, 0.253, 4.85);
        lower.pole(m.gold, s * x, 5.48, z, 0.26, 0.034);
        for (const [height, r, d, mat] of [
          [1.24, 0.39, 0.41, m.edge],
          [1.5, 0.33, 0.16, m.stone],
          [1.61, 0.28, 0.067, m.gold],
          [5.63, 0.295, 0.12, m.gold],
        ] as const)
          lower.pole(mat, s * x, height, z, r, d);
        for (let k = 0; k < 16; k++) {
          const a = (k * pi) / 8;
          lower.box(
            m.trim,
            s * x + 0.325 * Math.sin(a),
            1.385,
            z + 0.325 * Math.cos(a),
            0.086,
            0.15,
            0.11,
            0,
            a,
            pi / 4,
          );
        }
        lower.shade(s * x, 1.06, z, 2.6, 2.6);
      }
    lower.box(m.wood, 5.88 * s, 5.67, 0.28, 0.43, 0.43, 7.89);
    lower.box(colour, 6.12 * s, 5.64, 0.28, 7.89, 0.36, 0.065, 0, pi / 2);
    // 花栏石望柱与束腰
    for (let i = 0; i < 12; i++) {
      const z = 5 - i * 0.84;
      lower.pole(m.stone, s * 6.89, 1.57, z, 0.115, 1.22);
      lower.ball(m.trim, s * 6.89, 2.22, z, 0.124, 0.171, 0.124);
      if (i < 11) lower.box(m.stone, s * 6.89, 1.54, z - 0.42, 0.122, 0.66, 0.76);
    }
    lower.box(m.trim, s * 6.89, 1.94, 0.4, 0.18, 0.11, 9.35);
  }
  lower.box(m.wood, 0, 3.32, -0.3, 10.27, 4.46, 6.07);
  // 隔扇后留一层暖窗纸，明暗由中间向两侧退去。
  for (let i = 0; i < 7; i++) {
    const tint = ['#a57b58', '#875f46', '#6d5041', '#493d39'][Math.abs(i - 3)];
    lower.box(m.glow, (i - 3) * 1.45, 3.53, 2.78, 1.45, 3.86, 0.1, 0, 0, 0, tint);
  }
  hangLanterns(lower, hall, 3.11, 5.62, 4.73);
  screens(lower, 14, 0.725, 4.08, 1.06, 2.91, true);
  const side = new Yard(m);
  side.box(m.glow, 0, 3.36, 0, 6.02, 3.52, 0.09, 0, 0, 0, '#544039');
  screens(side, 9, 0.67, 4.06, 1.07, 0.105, true);
  const wall = side.finish();

  upper.box(m.wood, 0, 9.67, 0.17, 8.24, 2.9, 5.31);
  const loft = new Yard(m);
  loft.box(m.glow, 0, 9.61, 0, 5.36, 1.98, 0.14, 0, 0, 0, '#ae8058');
  screens(loft, 9, 0.72, 2.06, 8.51, 0.135, true);
  const gallery = loft.finish();
  for (const s of [-1, 1]) {
    const flank = s > 0 ? wall : wall.clone(),
      upperFlank = s > 0 ? gallery : gallery.clone();
    flank.position.set(s * 5.19, 0, -0.3);
    flank.rotation.y = (s * pi) / 2;
    lower.group.add(flank);
    upperFlank.rotation.y = (s * pi) / 2;
    upperFlank.position.set(s * 4.19, 0, 0.16);
    upper.group.add(upperFlank);
    upper.box(m.jade, 4.18 * s, 10.69, 0.16, 0.44, 0.32, 6.63);
    upper.box(colour, 4.407 * s, 10.69, 0.16, 6.6, 0.28, 0.036, 0, pi / 2);
    for (const h of [9, 9.56, 9.69]) upper.box(m.red, 4.39 * s, h, 0, 0.09, 0.073, 6.77);
    for (let n = -6; n <= 6; n++) upper.pole(m.red, s * 4.39, 9.17, n * 0.55, 0.051, 1.08);
    // 抱柱、栏板和承托挑梁在廊角收口。
    for (const z of [-3.35, 3.35]) {
      upper.pole(m.red, s * 4.39, 9.75, z, 0.134, 2.46);
      upper.box(m.gold, s * 4.39, 10.65, z, 0.34, 0.088, 0.34);
    }
    for (let j = 0; j < 4; j++) lower.box(m.red, s * 5.98, 5.03, 0.26 + (j - 1.5) * 2.06, 1.49, 0.19, 0.22);
  }
  // 瓦垄接到回廊下方的暗层，避免逆光时在挑台两端透出天空。
  upper.box(m.wood, 0, 7.83, 0.41, 8.42, 1.06, 6.72);
  upper.box(m.red, 0, 8.226, 0.33, 8.78, 0.17, 7.03);
  upper.box(m.red, 0, 8.43, 0.2, 9.6, 0.27, 7.9);
  upper.box(m.gold, 0, 8.6, 0.2, 9.7, 0.073, 7.94);
  for (const sign of [-1, 1]) {
    for (let j = -8; j <= 8; j++) upper.pole(m.red, j * 0.522, 9.17, sign * 3.35, 0.051, 1.08);
    for (const dh of [9, 9.56, 9.69]) upper.box(m.red, 0, dh, sign * 3.35, 8.72, 0.073, 0.09);
  }
  for (const s of [-1, 1]) {
    upper.box(m.jade, 0, 10.57, s * 3.01, 8.41, 0.44, 0.28);
    upper.box(colour, 0, 10.61, s * 3.29, 8.41, 0.38, 0.06);
    upper.box(m.gold, 0, 10.407, s * 3.29, 8.46, 0.041, 0.09);
    upper.box(m.red, 0, 10.89, s * 3.29, 8.68, 0.17, 0.37);
    for (let i = -4; i <= 4; i++) {
      const tint = ['#e5b681', '#c69465', '#9a714e', '#775542', '#644b40'][Math.abs(i)];
      upper.box(m.glow, i * 0.88, 9.57, s * 3.19, 0.74, 1.59, 0.065, 0, 0, 0, tint);
      upper.box(m.red, i * 0.88 + 0.39, 9.68, s * 3.25, 0.16, 2.82, 0.16);
      for (let j = -2; j <= 2; j++)
        upper.box(m.gold, i * 0.88 + j * 0.125, 9.71, s * 3.26, 0.026, 1.35, 0.04);
    }
  }
  // 上层檐口更窄，深色筒瓦配金色正脊。沿中轴保留完整通道。
  function tier(scale: number, offset: number, stretch: number, lowerTier = false) {
    const block = new T.Group();
    block.scale.x = stretch;
    cornerBells(lower, scale, offset, stretch);
    const b = brackets!.clone(),
      r = roof!.clone();
    // 重檐的下檐只有四坡。去掉原单檐屋顶的正脊和山花，避免刺穿上层侧窗。
    if (lowerTier) {
      r.getObjectByName('Gables')?.removeFromParent();
      r.getObjectByName('MainRidge')?.removeFromParent();
    }
    for (const o of [r, b]) {
      o.scale.setScalar(scale);
      o.position.y = offset;
      o.traverse((child) => {
        if (child instanceof T.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          const name = child.material.name;
          if (name.includes('瓦脊')) child.material = m.gold;
          else if (name.includes('朱漆')) child.material = m.red;
        }
      });
      block.add(o);
    }
    return block;
  }
  // 柱头出跳，下昂以弧底收尖，承接原模型的斗栱和挑檐枋。
  const arm = new T.Shape();
  arm.moveTo(-0.74, 0.09);
  arm.lineTo(0.74, 0.09);
  arm.quadraticCurveTo(0.72, -0.13, 0.49, -0.14);
  arm.bezierCurveTo(0.23, -0.15, 0.22, -0.47, 0, -0.48);
  arm.bezierCurveTo(-0.22, -0.47, -0.23, -0.15, -0.49, -0.14);
  arm.quadraticCurveTo(-0.72, -0.13, -0.74, 0.09);
  for (const x of [-5.9, -4.06, -2.28, 0, 2.28, 4.06, 5.9]) {
    lower.surface(
      m.jade,
      new T.ExtrudeGeometry(arm, {
        depth: 0.25,
        bevelSize: 0.018,
        bevelThickness: 0.018,
        curveSegments: 5,
        bevelSegments: 1,
      }).translate(x, 5.48, 4.4),
    );
    lower.box(m.gold, x, 5.39, 4.69, 0.175, 0.175, 0.068, 0, 0, pi / 4);
    lower.box(m.jade, x, 5.34, 4.739, 0.093, 0.093, 0.048, 0, 0, pi / 4);
    for (const s of [-1, 1]) {
      lower.box(m.red, x + s * 0.47, 5.61, 4.58, 0.23, 0.134, 0.31);
      lower.box(m.gold, x + s * 0.47, 5.682, 4.58, 0.26, 0.049, 0.34);
    }
    lower.box(m.jade, x, 5.735, 4.68, 1.19, 0.082, 0.25);
    lower.box(m.red, x, 5.88, 4.71, 0.19, 0.15, 1.14, 0.22);
    lower.box(m.gold, x, 5.77, 5.26, 0.21, 0.16, 0.11, 0.22);
  }
  // 脊端卷尾穿空，内嵌青釉与金珠。两端合入同一金饰网格。
  for (const s of [-1, 1]) {
    const tail = new T.Shape();
    tail.moveTo(-0.27 * s, 0.06);
    tail.bezierCurveTo(-0.14 * s, 0.49, 0.78 * s, 0.6, 0.49 * s, 1.21);
    tail.bezierCurveTo(1.2 * s, 0.72, 0.67 * s, 0.25, 0.75 * s, 0.13);
    tail.lineTo(0.41 * s, -0.23);
    tail.lineTo(0.08 * s, 0.05);
    tail.closePath();
    const hole = new T.Path();
    hole.absarc(0.403 * s, 0.29, 0.141, 0, 2 * pi, s > 0);
    tail.holes.push(hole);
    lower.surface(m.gold, new T.ExtrudeGeometry(tail, {
      depth: 0.27, bevelSize: 0.023, bevelThickness: 0.029, bevelSegments: 1, curveSegments: 9,
    }).translate(3.9 * s, 14.08, 0.2));
    lower.ball(m.jade, 4.303 * s, 14.37, 0.34, 0.137, 0.137, 0.158);
    lower.ball(m.gold, 4.303 * s, 14.37, 0.5, 0.059, 0.059, 0.042);
  }
  const first = tier(2.32, -0.52, 1, true),
    second = tier(1.88, 5.37, 1.06);
  const base = lower.finish(), body = upper.finish();
  // 下檐的瓦垄收至 x≈5.30，二层墙面要包住脊下的收口。
  body.scale.x = 1.31;
  const all = new T.Group();
  all.add(base, body, first, second);
  return all;
}
