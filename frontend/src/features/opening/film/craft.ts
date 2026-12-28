import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
export const pi = Math.PI;
export const smooth = (t: number, a: number, b: number) => T.MathUtils.smoothstep(t, a, b);
export function random(seed: number) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
export function surface(width: number, height = width) {
  if (typeof document === 'undefined') return new OffscreenCanvas(width, height);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}
type Brush = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export function texture(size: number, draw: (ctx: Brush, r: () => number) => void) {
  const c = surface(size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  draw(ctx, random(size + 129));
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

function masonry(kind: 'brick' | 'tile' | 'rock' | 'timber' | 'lime') {
  const map = texture(512, (c, r) => {
    c.fillStyle = kind === 'brick' ? '#a89682' : '#635f55';
    c.fillRect(0, 0, 512, 512);
    const [w, h, tone] = {
      brick: [85.33333, 32, 180],
      tile: [32, 64, 146],
      rock: [128, 85.33333, 181],
      timber: [512, 512, 163],
      lime: [512, 512, 240],
    }[kind];
    for (let j = 0; j < Math.round(512 / h); j++)
      for (let i = -1; i < Math.round(512 / w); i++) {
        let x = i * w + (kind === 'tile' ? 0 : ((j % 2) * w) / 2),
          y = j * h;
        let v = tone + (r() - 0.5) * (kind === 'brick' ? 71 : 36);
        if (kind === 'tile') {
          const g = c.createLinearGradient(x, 0, x + w, 0);
          for (const [p, m] of [
            [0, 0.45],
            [0.16, 0.78],
            [0.3, 1.15],
            [0.48, 1.28],
            [0.8, 0.9],
            [1, 0.58],
          ])
            g.addColorStop(p, 'rgb(' + [v * m, v * m, v * m].join(',') + ')');
          c.fillStyle = g;
        } else c.fillStyle = 'rgb(' + [v, v * 0.98, v * 0.95].join(',') + ')';
        const seam = kind === 'timber' || kind === 'lime' ? 0 : 2;
        c.fillRect(x, y, w - seam, h - seam);
        if (seam) {
          c.fillStyle = '#ffffff24';
          c.fillRect(x, y, w - 2, 2);
          c.fillStyle = '#241a1340';
          c.fillRect(x, y + h - 4, w, 3);
        }
      }
    const data = c.getImageData(0, 0, 512, 512),
      d = data.data;
    for (let y = 0; y < 512; y++)
      for (let x = 0; x < 512; x++) {
        const streak =
          kind === 'timber'
            ? Math.sin(x * 0.64 + Math.sin(y / 95 + x / 18) * 3) * 17 + Math.sin(x * 0.18 + y / 96) * 18
            : Math.sin(x / 15 + y / 32) * 4;
        const v = streak + (r() - 0.5) * 37 + Math.sin(x / 55 + y / 8) * 4;
        for (let k = 0; k < 3; k++) d[(y * 512 + x) * 4 + k] += v;
      }
    c.putImageData(data, 0, 0);
  });
  return map;
}
export function palette() {
  const plain = (color: string, roughness = 0.78, metalness = 0.03) =>
    new T.MeshStandardMaterial({ color, roughness, metalness });
  const textured = (kind: Parameters<typeof masonry>[0], color: string, roughness: number) => {
    const map = masonry(kind);
    return new T.MeshStandardMaterial({
      map,
      color,
      roughness,
      bumpMap: map,
      bumpScale: kind === 'lime' ? 0.016 : 0.045,
    });
  };
  const light = (color: string) => new T.MeshBasicMaterial({ color });
  const rock = textured('rock', '#b7b7ac', 0.52);
  const wood = textured('timber', '#ac7650', 0.67);
  const plaster = textured('lime', '#fffbed', 0.93);
  const shadow = new T.MeshBasicMaterial({
    map: texture(128, (c) => {
      const g = c.createRadialGradient(64, 64, 1, 64, 64, 64);
      g.addColorStop(0, '#11202061');
      g.addColorStop(0.48, '#1822203a');
      g.addColorStop(1, '#1b232300');
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
    }),
    depthWrite: false,
    transparent: true,
  });
  return {rock, wood, plaster, shadow,
    dark:plain('#293535'),stone:plain('#ccc4ae'),edge:plain('#82857e'),trim:plain('#e5dbc4'),
    black:plain('#242323'),jade:plain('#355552'),red:plain('#783b31'),gold:plain('#b09060',0.36,0.42),
    pane:plain('#41575b',.23,.73),glow:light('#efcf9a'),trunk:plain('#47362c'),
  };
}
// 倒角截面沿高度收口，所有同类梁、窗格、檐线共享网格。
function moulding(){
 const shape=new T.Shape();
 const pts=[[-.47,-.5],[.47,-.5],[.5,-.47],[.5,.47],[.47,.5],[-.47,.5],[-.5,.47],[-.5,-.47]];
 pts.forEach(([x,y],i)=> i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
 const g=new T.ExtrudeGeometry(shape,{depth:.976,bevelSize:.012,bevelThickness:.012,bevelSegments:1}).translate(0,0,-.488).scale(.977,.977,1);
 const p=g.getAttribute('position'),uv=g.getAttribute('uv');
 for(let i=0;i<p.count;i++)uv.setXY(i,p.getX(i)+.5,p.getY(i)+.5);
 return g;
}
export type Ink = ReturnType<typeof palette>;
type Shape = 'box' | 'pole' | 'ball';
type Paint = T.Material;
type Batch = { shape: Shape; mat: Paint; matrices: T.Matrix4[]; colors: T.Color[] };
// 单个街区内按几何和材质批量提交。批次之间独立裁剪。
export class Yard {
  group = new T.Group();
  private batches = new Map<string, Batch>();
  private pieces = new Map<Paint, T.BufferGeometry[]>();
  constructor(public ink: Ink) {}
  private place(
    shape: Shape,
    m: Paint,
    point: T.Vector3,
    size: T.Vector3,
    rot: T.Quaternion,
    color: number | string = 0xffffff,
  ) {
    const key = m.uuid + shape;
    if (!this.batches.has(key)) this.batches.set(key, { shape, mat: m, matrices: [], colors: [] });
    const batch = this.batches.get(key)!;
    batch.matrices.push(new T.Matrix4().compose(point, rot, size));
    batch.colors.push(new T.Color(color));
  }
  box(
    m: Paint,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
    color: number | string = 0xffffff,
  ) {
    this.place(
      'box',
      m,
      V(x, y, z),
      V(w, h, d),
      new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz, 'YXZ')),
      color,
    );
  }
  pole(m: Paint, x: number, y: number, z: number, r: number, h: number, rx = 0, rz = 0) {
    this.place('pole', m, V(x, y, z), V(r, h, r), new T.Quaternion().setFromEuler(new T.Euler(rx, 0, rz)));
  }
  branch(m: Paint, a: T.Vector3, b: T.Vector3, r: number) {
    const d = b.clone().sub(a);
    this.place(
      'pole',
      m,
      a.clone().lerp(b, 0.5),
      V(r, d.length(), r),
      new T.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()),
    );
  }
  ball(
    m: Paint,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number | string = 0xffffff,
  ) {
    this.place('ball', m, V(x, y, z), V(w, h, d), new T.Quaternion(), color);
  }
  surface(m: Paint, g: T.BufferGeometry) {
    if (!this.pieces.has(m)) this.pieces.set(m, []);
    this.pieces.get(m)!.push(g.index ? g.toNonIndexed() : g);
  }
  shade(x: number, y: number, z: number, w: number, d: number) {
    this.surface(this.ink.shadow, new T.PlaneGeometry(w, d).rotateX(-pi / 2).translate(x, y + 0.012, z));
  }
  finish() {
    const shapes: Partial<Record<Shape, T.BufferGeometry>> = {};
    for (const { mat, matrices, colors, shape } of this.batches.values()) {
      const geom = (shapes[shape] ??=
        shape === 'box'
          ? moulding()
          : shape === 'pole'
            ? new T.LatheGeometry([[0,-.5],[.94,-.5],[1,-.49],[.975,.34],[.948,.49],[.91,.5],[0,.5]].map(([x,y])=>new T.Vector2(x,y)),12)
            : new T.SphereGeometry(1, 18, 12));
      const inst = new T.InstancedMesh(geom, mat, matrices.length);
      matrices.forEach((a, i) => {
        inst.setMatrixAt(i, a);
        inst.setColorAt(i, colors[i]);
      });
      this.group.add(inst);
    }
    for (const [mat, list] of this.pieces) this.group.add(new T.Mesh(mergeGeometries(list), mat));
    this.group.traverse((obj) => {
      if (obj instanceof T.Mesh && !obj.material.transparent) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    return this.group;
  }
}
