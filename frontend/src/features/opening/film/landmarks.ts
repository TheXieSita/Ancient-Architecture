import * as T from 'three';
import { Yard, pi, V, texture, type Ink } from './craft';

// 各景按镜头比例建造。轮廓、分层和构造用于辨识，不是测绘尺寸。
function spun(y: Yard, m: T.Material, profile: number[][], segments = 64) {
  y.surface(
    m,
    new T.LatheGeometry(
      profile.map(([r, h]) => new T.Vector2(r, h)),
      segments,
    ),
  );
}
const radial = (r: number, h: number, a: number) => V(r * Math.sin(a), h, r * Math.cos(a));

export function pearl(m: Ink, night: boolean) {
  const y = new Yard(m);
  // 菱形镀膜和投光共用一张小贴图。摄像机退远时由 mipmap 滤掉细线。
  const enamel = texture(256, (ctx, rand) => {
    const light = ctx.createLinearGradient(0, 0, 0, 256);
    light.addColorStop(0, '#662139');
    light.addColorStop(0.32, '#f27c90');
    light.addColorStop(0.54, '#c63b69');
    light.addColorStop(0.81, '#7f204a');
    light.addColorStop(1, '#381734');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#ffdcc17a';
    ctx.lineWidth = 0.65;
    for (let j = 0; j <= 16; j++) {
      for (let i = 0; i <= 16; i++) {
        const x = i * 16 - (j % 2) * 8, t = j * 16;
        ctx.beginPath();
        ctx.moveTo(x - 8, t);
        ctx.lineTo(x, t - 16);
        ctx.lineTo(x + 8, t);
        ctx.lineTo(x, t + 16);
        ctx.closePath();
        ctx.fillStyle = rand() > 0.57 ? '#ffd2ae20' : '#1e123521';
        ctx.fill();
        ctx.stroke();
      }
    }
  });
  const rose = new T.MeshStandardMaterial({
    color: '#91365c', emissive: 0xffffff, emissiveMap: enamel,
    emissiveIntensity: night ? 0.82 : 0.18, roughness: 0.32, metalness: 0.3,
  });
  const light = night ? m.glow : m.trim;
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * pi) / 3;
    y.branch(m.trim, radial(0.83, 0, a), radial(0.83, 19, a), 0.238);
    y.branch(m.edge, radial(4, 0, a), radial(0.84, 7.5, a), 0.32);
    y.branch(m.trim, radial(3.54, 0, a), radial(0.84, 7.5, a), 0.12);
    y.branch(light, radial(1.055, 9.8, a), radial(1.055, 16.86, a), 0.032);
    y.branch(light, radial(3.66, 1.48, a), radial(1.97, 5.51, a), 0.04);
  }
  for (const [h, r] of [
    [7.5, 2.49],
    [18.54, 2.13],
    [23, 0.92],
  ]) {
    y.surface(rose, new T.SphereGeometry(r, 48, 32).translate(0, h, 0));
    // 观光层按球面相交处的最大半径放样，避免低边数圆柱穿入球面。
    for (const k of r < 1 ? [0] : [-1, 0, 1]) {
      const mid = h + r * 0.31 * k, half = r * (k ? 0.048 : 0.104);
      const radius = Math.sqrt(r * r - Math.max(0, Math.abs(mid - h) - half) ** 2) + 0.028;
      const lo = mid - half, hi = mid + half;
      spun(y, m.pane, [[radius, lo], [radius, hi]], 48);
      for (const z of [lo, hi]) {
        spun(y, light, [[radius - 0.12, z - 0.025], [radius + 0.036, z - 0.025],
          [radius + 0.036, z + 0.025], [radius - 0.12, z + 0.025]], 48);
      }
      if (!k) {
        for (let i = 0; i < 32; i++) {
          const a = i * pi / 16, p = radial(radius + 0.002, h, a);
          y.box(i % 4 ? m.gold : light, p.x, h, p.z, 0.05, 2 * half, 0.044, 0, a);
        }
      }
    }
  }
  for (let j = 0; j < 5; j++) {
    const level = 10.87 + j * 1.17;
    y.ball(rose, 0, level, 0, 0.83, 0.48, 0.83);
    y.pole(light, 0, level, 0, 0.87, 0.084);
  }
  spun(y, m.trim, [
    [0.61, 19],
    [0.37, 22.65],
    [0.21, 24.1],
    [0.092, 28.5],
    [0.035, 30.1],
    [0, 30.18],
  ]);
  for (let i = 0; i < 5; i++) y.pole(m.red, 0, 24 + i * 1.21, 0, 0.238 - i * 0.037, 0.48);
  y.ball(m.glow, 0, 30.14, 0, 0.095, 0.095, 0.095);
  const group = y.finish();
  group.position.set(-9, 0, 1.25);
  return group;
}

// 以逐层旋转的圆角三角截面生成幕墙。另一座塔在梯形洞口处分片封边，保留透空。
export function pudong(m: Ink, night: boolean, environment: T.Texture) {
  const y = new Yard(m);
  const glass = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { skyline: { value: environment }, night: { value: night ? 1 : 0 } },
    vertexShader: `
  varying vec3 ray, outward;
  varying vec2 grid;
  void main(){
    grid = uv;
    vec4 eye = modelViewMatrix * vec4(position, 1.);
    ray = eye.xyz;
    outward = normalMatrix * normal;
    gl_Position = projectionMatrix * eye;
  }`,
    fragmentShader: `
  varying vec3 ray, outward;
  varying vec2 grid;
  uniform float night;
  uniform sampler2D skyline;
  float hash(vec2 v) {
    vec3 p = fract(v.xyx * vec3(.1031, .11369, .13787));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
  }
  float stripe(float p, float w) {
    float aa = clamp(.55 * fwidth(p), .001, .5);
    return (1. - smoothstep(w - aa, w + aa, abs(fract(p + .5) - .5))) * min(1., w / aa + .12);
  }
  void main() {
    vec3 eye = normalize(ray), n = normalize(outward);
    vec3 r = reflect(eye, n);
    float rim = pow(clamp(1. - abs(dot(n, eye)), 0., 1.), 3.);
    float twist = 1. - step(60., grid.x);
    float h = grid.y / mix(32., 41., twist);
    vec2 pane = grid * vec2(mix(1.35, 2., twist), 3.);
    vec2 cell = floor(pane);
    float k = hash(cell);
    vec2 st = vec2(atan(r.z, r.x) / 6.28318 + .5, clamp(.52 + r.y * .73, .02, .97));
    vec3 sky = texture2D(skyline, st + vec2(.003, .009) * (k - .5)).rgb;
    vec3 wall = sky * (.32 + .24 * k + rim) + vec3(.009, .043, .081) * (.3 + h);
    float moon = pow(max(0., dot(r, normalize(vec3(-.81,.16,-.55)))), 19.);
    wall += vec3(.17, .37, .52) * moon * (.55 + .45 * h);
    wall *= mix(2., 1., night);

    // 以办公室为单位亮灯，保留连续暗层。窗间墙和横梁随远近做像素过滤。
    float room = hash(vec2(floor((cell.x + mod(cell.y, 3.)) / mix(2., 3., twist)), cell.y));
    float occupancy = smoothstep(.73, .92, room) * (.56 + .44 * k);
    vec3 bulbs = mix(vec3(.97, .57, .23), vec3(.38, .72, .94), smoothstep(.65, .81, hash(cell.yx * .67)));
    float mullion = stripe(pane.x, .07), lintel = stripe(pane.y, .16);
    float floorBand = stripe(grid.y / 4.5, .017);
    float shimmer = 1. - smoothstep(.47, 1.55, max(fwidth(pane.x), fwidth(pane.y)));
    wall += bulbs * mix(.053, occupancy, shimmer) * (.08 + .84 * night);
    wall *= 1. - (.31 * mullion + .53 * lintel) * shimmer;
    wall = mix(wall, vec3(.066,.14,.18), .72 * floorBand);
    wall *= .62 + .38 * smoothstep(0., .48, h);

    // 上海中心三根主棱随截面旋转。塔冠和避难层楼板形成横向节奏。
    float ribLight = stripe(grid.x / 16., .0135);
    float helix = stripe(grid.x / 16., .063);
    float cap = smoothstep(.935, .998, h);
    vec3 ice = vec3(.35, .79, 1.);
    vec3 amber = vec3(1., .65, .3);
    vec3 trim = mix(ice, amber, .17 + .37 * h);
    wall += twist * (trim * (.62 * ribLight + .104 * helix) + ice * .082 * floorBand);
    wall += cap * mix(ice, trim, twist) * (.69 - .27 * mullion);
    wall += ice * rim * .23;
    gl_FragColor = vec4(wall, 1.);
    #include <colorspace_fragment>
  }`,
  });

  const p: number[] = [], uv: number[] = [], ix: number[] = [];
  const vertex = (v: T.Vector3, u: number) => {
    p.push(v.x, v.y, v.z);
    uv.push(u, v.y);
  };
  const quad = (k: number, row: number) => ix.push(k, k + row, k + 1, k + 1, k + row, k + row + 1);
  function point(t: number, i: number) {
    const a = i * pi / 24, r = (3.78 - 1.41 * t) * (1 + .099 * Math.cos(3 * a)), b = a + .65 + 2.1 * t;
    const crown = .42 * (1 - Math.cos(b)) * T.MathUtils.smoothstep(t, .94, 1);
    return V(1 + r * Math.cos(b), 41 * t - crown, -1 + r * Math.sin(b));
  }
  // 共享相邻楼层的顶点，保留展开幕墙两端的纹理坐标。
  const light = night ? m.glow : m.trim;
  for (let i = 0; i <= 42; i++) {
    for (let j = 0; j <= 48; j++) {
      vertex(point(i / 42, j), j);
      if (i < 42 && j < 48) quad(i * 49 + j, 49);
    }
  }
  const crown = Array.from({ length: 48 }, (_, j) => point(1, j));
  y.surface(light, new T.TubeGeometry(new T.CatmullRomCurve3(crown, true), 48, .055, 5, true));
  const panel = (a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, u: number, n: number) => {
    quad(p.length / 3, 2);
    vertex(a, u);
    vertex(b, u + n);
    vertex(c, u);
    vertex(d, u + n);
  };
  // 环球金融中心两侧向塔冠收窄，单独封闭观景天桥的底面和洞口内侧。
  const at = (h: number, u: number, v: number) => {
    const f = h / 32, w = 3.12 - .74 * f, d = 2.24 - 1.83 * f * f;
    return V(9.6 + u * w + .31 * v * d, h, -2.5 + v * d - u * w * .31);
  };
  const span = (h: number) => .54 + (h - 26.6) * .043;
  const silver = new T.MeshStandardMaterial({
    color: '#9daeb2', metalness: .52, roughness: .34, emissive: night ? '#78c4e8' : '#000000',
  });
  for (const sign of [-1, 1]) {
    const face = (h: number, u: number) => at(h, u, sign);
    for (let j = 0; j < 64; j++) {
      const h = j * .5, H = h + .5;
      if (h >= 27 && h < 31.5) {
        panel(at(h, sign * span(h), 1), at(h, sign * span(h), -1),
          at(H, sign * span(H), 1), at(H, sign * span(H), -1), 90, 2);
        for (const k of [-1, 1]) {
          panel(face(h, k * span(h)), face(h, k), face(H, k * span(H)), face(H, k), 70, 3);
        }
      } else panel(face(h, -1), face(h, 1), face(H, -1), face(H, 1), 78, 22);
      panel(at(h, sign, -1), at(h, sign, 1), at(H, sign, -1), at(H, sign, 1), 102, 9);
    }
    for (const k of [-1, 1]) {
      const edge = Array.from({ length: 9 }, (_, i) => face(i * 4, k));
      y.surface(silver, new T.TubeGeometry(new T.CatmullRomCurve3(edge), 24, .05, 5));
      y.branch(light, face(27, k * span(27)), face(31.5, k * span(31.5)), .052);
    }
    for (const h of [27, 31.5, 32]) y.branch(h === 32 ? silver : light, face(h, -1), face(h, 1), .047);
  }
  for (const h of [27, 31.5, 32]) {
    const s = h === 32 ? 1 : span(h);
    panel(at(h, -s, -1), at(h, s, -1), at(h, -s, 1), at(h, s, 1), 78, 22);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(ix);
  g.computeVertexNormals();
  // 首尾两列是同一条棱线，平均法线以消除转动时的反射断层。
  const normals = g.getAttribute('normal');
  for (let i = 0; i <= 42; i++) {
    const first = i * 49, last = first + 48;
    const normal = V(0, 0, 0).fromBufferAttribute(normals, first)
      .add(V(0, 0, 0).fromBufferAttribute(normals, last)).normalize();
    normals.setXYZ(first, normal.x, normal.y, normal.z);
    normals.setXYZ(last, normal.x, normal.y, normal.z);
  }
  y.surface(glass, g);
  for (const [x, z, w, d] of [[-9, 1, 8, 8], [1, -1, 8, 8], [9.6, -2.5, 7, 6]]) {
    y.shade(x, 0, z, w * 2, d * 2);
    y.box(m.edge, x, .94, z, w, .29, d);
    y.box(m.pane, x, 1.28, z, w - .38, .4, d - .38);
    y.box(m.edge, x, 1.54, z, w - .14, .13, d - .14);
    for (let i = -7; i <= 7; i++) y.box(light, x + i * .41, 1.27, z + d / 2 - .188, .28, .21, .04);
  }
  // 逐级后退的滨江步道，在水面留下断续的灯影。
  for (let k = 0; k < 4; k++) y.box(k === 1 ? m.edge : m.stone, 0, .12 + k * .18, 0, 28 - k * .6, .2, 13 - k * .6);
  for (let i = -12; i <= 12; i++) {
    y.box(m.edge, i, .88, 5.42, .15, .34, .15);
    y.box(light, i, 1.08, 5.42, .13, .16, .13);
  }
  const block = y.finish();
  block.add(pearl(m, night));
  return block;
}
