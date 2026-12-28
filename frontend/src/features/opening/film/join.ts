import * as T from 'three';
import { random, surface, V } from './craft';
// 字符、线稿与表面用同一局部坐标计算成形时刻，镜头变化时三层保持重合。
const shared = `
uniform float age,era,veil,sec,sunlight,depart;
uniform mat4 backToLocal;
uniform vec4 course;
float when(vec3 v) {
 vec3 p=v;
 float x=p.x,y=p.y,z=p.z;
 // 听雨轩按构件放样，减掉当前吊装高度，让已出现的纹理随木件移动。
 if(era>3.5)return course.x+course.y*abs(x)+course.z*(y-course.w);
 float grain=.013*cos(floor(127.*x)+floor(y*71.)*3.);
 float a=.0;
 if(era<.5){
  float level=floor(y*31.)/31.;
  a=.265+.17*sin(level*7.1+x*10.+cos(z*13.))+.29*abs(x*2.3)+.16*sin(x*26.-level*7.)+.064*cos(z*23.);
 }else if(era<1.5){
  float bay=floor(x*14.+.5)/14.;
  a=.155+abs(abs(bay)-.285)*1.14+.22*floor(y*5.)*.2+.08*cos(25.*bay)+.11*sin(7.*z+bay*7.)+.137*step(.515,y);
 }else if(era<2.5){
  a=.15+abs(x-.29)*.62+.083*cos(13.*x+18.*z)+.39*y+.055*sin(y*24.+x*7.);
 }else{
  float beam=floor(12.*x+.5);
  a=.12+.034*abs(beam)+.08*cos(beam*4.+floor(z*3.))+.12*y;
  if(y>.334)a=.375+.39*abs(x)+.068*sin(12.*x)+.027*cos(floor(z*20.));
  if(y>.52)a=.43+.084*cos(beam*4.+floor(z*3.))+.026*abs(beam);
  if(y>.655)a=.617+.48*abs(x)+.058*sin(9.*x)+.025*cos(floor(x*43.)*3.);
 }
 return clamp(a+grain,.055,.94);
}
vec3 gold(){return mix(vec3(.24,.81,1.),vec3(1.,.66,.238),smoothstep(.1,3.1,era));}
`;
export function chars() {
  const el = surface(512);
  const c = el.getContext('2d')!;
  c.fillStyle = '#fff';
  c.font = '500 50px Consolas, monospace';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  Array.from('01[]{}()<>/;:.,=*>+-xzyuv03458612abcdefABCDEF94278@#[]//%()01010')
    .slice(0, 64)
    .forEach((ch, i) => c.fillText(ch, 32 + 64 * (i % 8), 32 + 64 * Math.floor(i / 8)));
  let tx = new T.CanvasTexture(el);
  tx.flipY = false;
  return tx;
}
type Uniform = { value: number };

// 两个精度的 GLB 都沿用 build_song_hall.py 的构件名及米制坐标。
// 每组有独立的放样起点、横向及竖向时差。吊装平移真实节点，倒影和阴影随之移动。
function hallAssembly(root: T.Object3D, span: number) {
  const courses = new Map<T.Mesh, { timing: T.Vector4; materials: Map<T.Material, T.Material> }>();
  const drops: ((age: number) => void)[] = [];
  function layer(
    names: string[],
    start: number,
    across: number,
    upwards: number,
    drop?: [lift: number, begin: number, seated: number],
  ) {
    const course = {
      timing: new T.Vector4(start, across, upwards, 0),
      materials: new Map<T.Material, T.Material>(),
    };
    const parts: { node: T.Object3D; restY: number }[] = [];
    for (const name of names) {
      const part = root.getObjectByName(name);
      if (!part) continue;
      part.traverseVisible((child) => {
        if (child instanceof T.Mesh) courses.set(child, course);
      });
      if (drop) parts.push({ node: part, restY: part.position.y });
    }
    const shift = { value: 0 };
    if (drop) {
      const [lift, begin, seated] = drop;
      drops.push((age) => {
        const dy = lift * (1 - T.MathUtils.smoothstep(age, begin, seated));
        for (const { node, restY } of parts) node.position.y = restY + dy;
        shift.value = dy;
        course.timing.w = dy / span;
      });
    }
    return shift;
  }
  layer(['Foundation', 'Stairs', 'Floor'], 0.025, 0.18, 0.36);
  layer(['Columns'], 0.075, 0.1, 0.51);
  layer(['Railings'], 0.1, 0.2, 0.55);
  layer(['Beams'], 0.214, 0.26, 0.06, [0.63, 0.28, 0.411]);
  layer(['Interior', 'Walls', 'Doors', 'Windows'], 0.26, 0.036, 0.52);
  layer(['Plaque', 'Lanterns'], 0.395, 0.21, 0.063, [0.21, 0.438, 0.541]);
  layer(['ColumnSets'], 0.31, 0.049, 0.13, [0.68, 0.37, 0.492]);
  layer(['CornerSets'], 0.334, 0.049, 0.13, [0.68, 0.395, 0.517]);
  layer(['IntermediateSets'], 0.396, 0.049, 0.13, [0.68, 0.439, 0.559]);
  layer(['Purlins'], 0.46, 0.17, 0.08, [0.79, 0.492, 0.625]);
  layer(['Lining', 'Eaves'], 0.466, 0.18, 0.1, [0.88, 0.56, 0.728]);
  const roof = layer(['Tiles', 'Hips', 'Gables', 'Drips'], 0.412, -0.115, 0.52, [0.89, 0.644, 0.892]);
  layer(['MainRidge'], 0.86, -0.225, 0.04, [0.61, 0.809, 0.968]);
  return { courses, roof, update: (age: number) => drops.forEach((move) => move(age)) };
}

// 用柱心、榫肩、瓦垄的实际曲线作底稿，避免将三角面内部的斜边也画出来。
function hallDrawing(age: Uniform, veil: Uniform, roof: Uniform) {
  const points: number[] = [];
  const times: number[] = [];
  type Point = [number, number, number];
  function stroke(a: Point, b: Point, from: number, to: number, lock: number, liftA = 0, liftB = liftA) {
    points.push(...a, ...b);
    times.push(from, lock, liftA, to, lock, liftB);
  }
  for (const x of [-2.55, -0.95, 0.95, 2.55]) {
    const at = 0.016 * Math.abs(x);
    for (const z of [1.88, 1.08, -1.52]) {
      for (const side of [-1, 1]) {
        const u = x + 0.092 * side;
        stroke([u, 0.6, z], [u, 2.72, z], at - 0.07, at + 0.17, 0.31);
      }
      // 对位线穿过柱头，止于待落位的铺作。榫肩依次亮起后隐去。
      stroke([x, 2.54, z], [x, 3.79, z], at + 0.148, at + 0.32, 0.519);
      for (const y of [2.52, 2.735]) {
        stroke([x - 0.162, y, z + 0.108], [x + 0.162, y, z + 0.108], 0.22, 0.29, 0.411);
      }
    }
  }
  for (const side of [-1, 1]) {
    const z = 0.18 + side * 1.7;
    for (const y of [2.52, 2.735, 3.19]) {
      const at = y > 3 ? 0.32 : 0.133;
      stroke([-2.68, y, z], [2.68, y, z], at, at + 0.15, y > 3 ? 0.625 : 0.411);
      stroke([side * 2.55, y, -1.52], [side * 2.55, y, 1.88], at, at + 0.15, y > 3 ? 0.625 : 0.411);
    }
    // 歇山顶上段止于博风板，下段在坡长 48% 处展开，四角随坡上翘。
    function slope(u: number, t: number): Point {
      const x = u * (2.24 + 1.41 * Math.max(0, (t - 0.48) / 0.52));
      const y = 4.6 - 1.69 * (1.41 * t - 0.41 * t * t) + 0.36 * (Math.abs(x) * t / 3.65) ** 3;
      return [x, y, 0.18 + side * 2.65 * t];
    }
    for (let i = -11; i <= 11; i++) {
      const u = i / 11;
      const at = 0.403 - 0.064 * Math.abs(u);
      // 透视下前后坡会交叉成网格，背坡只描两条戗脊。
      if (side < 0 && Math.abs(i) !== 11) continue;
      for (let j = 0; j < 12; j++) {
        const t = at + 0.114 - j * 0.0095;
        stroke(slope(u, j / 12), slope(u, (j + 1) / 12), t, t - 0.0095, 0.735, 1);
      }
      if (side > 0 && i < 11) {
        stroke(slope(u, 1), slope((i + 1) / 11, 1), at - 0.028, at - 0.028, 0.735, 1);
      }
      if (Math.abs(i) === 11) {
        const tip = slope(u, 1);
        stroke(tip, tip, 0.302, at, 0.892, 0, 1);
      }
    }
  }
  stroke([-2.3, 4.637, 0.18], [2.3, 4.637, 0.18], 0.408, 0.532, 0.892, 1);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  g.setAttribute('trace', new T.Float32BufferAttribute(times, 3));
  return new T.LineSegments(g, new T.ShaderMaterial({
    uniforms: { age, veil, roof },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec3 trace;
      uniform float roof;
      varying vec2 timing;
      void main(){
        timing=trace.xy;
        vec3 p=position+vec3(0.,trace.z*roof,0.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      uniform float age,veil;
      varying vec2 timing;
      void main(){
        float draw=age-timing.x, lock=age-timing.y;
        float edge=max(exp(-abs(draw-.025)*51.),exp(-abs(lock)*41.));
        float alpha=smoothstep(-.012,.025,draw)*(1.-smoothstep(.0,.037,lock))*(1.-veil);
        vec3 ink=mix(vec3(.019,.097,.099),vec3(1.,.586,.153),edge);
        gl_FragColor=vec4(ink,alpha*(.56+.36*edge));
      }`,
  }));
}

export function gather(
  group: T.Object3D,
  k: number,
  clock: Uniform,
  screen: Uniform,
  day: Uniform,
  atlas: T.Texture,
) {
  const rand = random(9284 + k * 55);
  const materials = new Map<T.Material, T.Material>(),
    unit = new T.Group();
  // 按实例包围盒表面积分配采样权重，保留小窗棂和细窄瓦当的细节。
  const source: [number, T.Matrix4, T.BufferGeometry][] = [];
  let mass = 0;
  group.updateMatrixWorld(true);
  const bounds = new T.Box3();
  const M = new T.Matrix4(),
    m = new T.Matrix4(),
    v = new T.Vector3();
  group.traverseVisible((o) => {
    if (!(o instanceof T.Mesh)) return;
    if (o.material.transparent && !o.material.depthWrite) {
      o.visible = false;
      return;
    }
    const geo = o.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    let N = o instanceof T.InstancedMesh ? o.count : 1;
    for (let i = 0; i < N; i++) {
      if (o instanceof T.InstancedMesh) {
        o.getMatrixAt(i, m);
        M.multiplyMatrices(o.matrixWorld, m);
      } else M.copy(o.matrixWorld);
      const b = geo.boundingBox.clone().applyMatrix4(M);
      bounds.union(b);
      const s = b.getSize(v);
      const area = s.x * s.y + s.x * s.z + s.z * s.y;
      mass += Math.pow(area, 0.78);
      source.push([mass, M.clone(), geo]);
    }
  });
  const size = bounds.getSize(V(0, 0, 0)),
    center = bounds.getCenter(V(0, 0, 0));
  center.y = k === 2 ? 0 : bounds.min.y;
  const span = Math.max(size.x, size.y),
    offset = center.clone().multiplyScalar(-1 / span);
  const hall = k === 4 ? hallAssembly(group, span) : null;

  const pivot = new T.Group();
  pivot.scale.setScalar(1 / span);
  pivot.position.copy(offset);
  pivot.add(group);
  unit.add(pivot);
  const u = {
    era: { value: k },
    age: { value: 0 },
    veil: { value: 0 },
    sec: clock,
    sunlight: day,
    depart: { value: 0 },
    backToLocal: { value: new T.Matrix4() },
    course: { value: new T.Vector4(0.066, 0.094, 1.04, 0) },
    screen,
    atlas: { value: atlas },
  };
  group.traverseVisible((o) => {
    if (!(o instanceof T.Mesh)) return;
    // 不同构件可共用木材贴图，但落位高度不同，不能共用同一份构件参数。
    const course = hall?.courses.get(o);
    const cache = course?.materials ?? materials;
    if (!cache.has(o.material)) {
      const mat = o.material.clone();
      cache.set(o.material, mat);
      const isGlass = mat.isShaderMaterial;
      mat.onBeforeCompile = (shader: T.WebGLProgramParametersWithUniforms) => {
        Object.assign(shader.uniforms, u);
        if (course) shader.uniforms.course = { value: course.timing };
        shader.vertexShader = 'uniform mat4 backToLocal; varying vec3 nativeP;\n' + shader.vertexShader;
        const local = `vec4 pD=vec4(position,1.);
     #ifdef USE_INSTANCING
      pD=instanceMatrix*pD;
     #endif
     nativeP=(backToLocal*modelMatrix*pD).xyz;`;
        shader.vertexShader = shader.vertexShader.replace(/void main\s*\(\s*\)\s*\{/, (s: string) => s + local);
        shader.fragmentShader =
          shared +
          '\nvarying vec3 nativeP;\n' +
          shader.fragmentShader.replace(
            '#include <colorspace_fragment>',
            `
     float join=age-when(nativeP);
     if(nativeP.y<-.0001)discard;
     // 脊与椽之间的待建区域先出现细密的放样线，避免局部看上去像模型破损。
     if(join<0.){
       if(era<2.5||era>3.5||join<-.31||nativeP.y<.36)discard;
       float line=abs(fract(nativeP.x*64.)-.5);
       if(line>.035+.061*smoothstep(-.31,0.,join))discard;
       gl_FragColor.rgb=mix(vec3(.12,.22,.211),vec3(.94,.695,.325),smoothstep(-.16,0.,join));
     }
     vec3 atmospheric=mix(vec3(.055,.155,.205),vec3(.53,.57,.49),sunlight);
     gl_FragColor.rgb=mix(gl_FragColor.rgb,atmospheric,veil);
     float edge=abs(join);
     if(era>3.5)gl_FragColor.rgb+=gold()*(.035*exp(-edge*47.)+.39*exp(-edge*190.));
     else gl_FragColor.rgb+=vec3(1.,.58,.21)*.11*exp(-edge*25.)+gold()*.52*exp(-edge*101.);
     #include <colorspace_fragment>
     `,
          );
      };
      mat.customProgramCacheKey = () => (isGlass ? 'DawnGlass' : 'DawnObject');
    }
    o.material = cache.get(o.material)!;
  });
  const count = 8200,
    wireCount = hall ? 0 : 6600;
  const code = new Float32Array(count * 3),
    seeds = new Float32Array(count * 4),
    lines = new Float32Array(wireCount * 12);
  const vertices = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
  const [a, b, c] = vertices;
  let written = 0;
  for (let i = 0; i < count; i++) {
    let q = rand() * mass,
      l = 0,
      r = source.length - 1;
    while (l < r) {
      let mid = (l + r) >> 1;
      if (source[mid][0] < q) l = mid + 1;
      else r = mid;
    }
    let [, matrix, geo] = source[l],
      pos = geo.attributes.position,
      idx = geo.index;
    let j = 3 * Math.floor(rand() * ((idx?.count || pos.count) / 3));
    for (let n = 0; n < 3; n++) {
      vertices[n]
        .fromBufferAttribute(pos, idx ? idx.getX(j + n) : j + n)
        .applyMatrix4(matrix)
        .multiplyScalar(1 / span)
        .add(offset);
    }
    if (i < wireCount && a.distanceToSquared(b) < 0.48 ** 2) {
      a.toArray(lines, written);
      b.toArray(lines, written + 3);
      b.toArray(lines, written + 6);
      c.toArray(lines, written + 9);
      written += 12;
    }
    a.lerp(b, rand())
      .lerp(c, rand() * 0.58)
      .toArray(code, i * 3);
    for (let j = 0; j < 4; j++) seeds[i * 4 + j] = rand();
  }
  function geo(data: Float32Array) {
    let g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(data, 3));
    return g;
  }
  const glyph = geo(code);
  glyph.setAttribute('birth', new T.BufferAttribute(seeds, 4));
  const swarm = new T.Points(
    glyph,
    new T.ShaderMaterial({
      uniforms: u,
      depthWrite: false,
      transparent: true,
      vertexShader:
        shared +
        `
  attribute vec4 birth;uniform float screen;
  varying float opacity,lit,glyphIndex;
  void main(){
   float arrival=when(position);
   float drift=1.-smoothstep(arrival-.46,arrival-.015,age+.04*birth.y);
   float near=1.-smoothstep(.52,1.04,age);
   float locked=1.-smoothstep(-.014,.04,age-arrival);
   float fly=depart*step(.84,birth.y);
   float freeV=drift*(.16+.84*smoothstep(.69,.97,birth.z));
   float bend=birth.x*6.283185+sec*(.42+birth.z*.25);
   float a=bend+freeV*(era<.5?3.8:1.55);
   float radius=freeV*(.025+.18*birth.w+.32*birth.z*birth.z);
   vec3 p=position;
   if(era<.5){
    float r=freeV*(.09+.6*birth.z);
    p.xz+=r*vec2(sin(a+position.y*3.6),cos(a+position.y*3.6));
    p.y+=sin(bend)*r*.39;
   }else if(era<1.5){
    p+=vec3(sin(a),.51*cos(a),sin(a*1.6))*radius*1.35;
   }else if(era<2.5){
    p.y=mix(p.y,.013+.16*abs(cos(a)),.97*freeV);
    p.xz+=vec2(sin(a),cos(a))*radius;
   }else if(era<3.5){
    p+=vec3(sin(a+position.y*5.),cos(a+position.x*5.)*.7,cos(a))*radius;
   }else{
    p+=vec3(cos(a+position.x*4.)*1.1,.5*sin(a),sin(a))*radius;
   }
   p+=vec3((mod(era,2.)<.5?-1.:1.)*(.93+.25*birth.x)*fly,.15*fly+sin(3.14*fly)*(.17+.18*cos(a)),.35*fly);
   vec4 mv=modelViewMatrix*vec4(p,1.);
   gl_Position=projectionMatrix*mv;
   float px=screen*length(modelMatrix[0].xyz)*projectionMatrix[1][1]*.5/max(.1,-mv.z);
   float big=step(.881,birth.w);
   float energy=exp(-abs(age-arrival+.095)*8.);
   gl_PointSize=clamp(px*(.003+.006*birth.x+big*(.013+.019*birth.z)),1.15,24.);
   glyphIndex=big*floor(birth.x*63.)-(1.-big);
   opacity=(.32+.65*birth.y)*(.55+.6*energy)*locked*(1.-.53*drift);
   opacity+=step(.84,birth.y)*0.19*sin(fly*3.14159);
   opacity*=smoothstep(-.87,-.23,age)*pow(1.-veil,1.21)*step(-.0001,position.y);
   if(era>3.5)opacity*=.46;
   lit=birth.y+.55*energy;
  }`,
      fragmentShader:
        shared +
        `
  varying float opacity,lit,glyphIndex;uniform sampler2D atlas;
  void main(){
   vec2 p=gl_PointCoord;
   float a=1.-smoothstep(.05,.49,length(p-.5));
   if(glyphIndex>=0.){vec2 cell=vec2(mod(glyphIndex,8.),floor(glyphIndex/8.));a=texture2D(atlas,(cell+p)/8.).a;}
   vec3 f=mix(gold(),vec3(1.,.94,.72),.44*lit);
   f=mix(f,vec3(.026,.132,.135),smoothstep(.12,.61,sunlight)*(.84*step(.5,1.-lit*.63)+.15));
   gl_FragColor=vec4(f,a*opacity);
  }`,
    }),
  );
  const sketch = hall ? hallDrawing(u.age, u.veil, hall.roof) : new T.LineSegments(
    geo(lines.subarray(0, written)),
    new T.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      vertexShader:
        shared +
        `
  varying float alpha;
  void main(){float j=age-when(position);alpha=(1.-smoothstep(-.07,.015,j))*(.039+.369*smoothstep(-.31,-.03,j))*smoothstep(-.69,-.25,age)*(1.-veil)*step(-.0001,position.y);
   gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
 `,
      fragmentShader:
        shared +
        `
 varying float alpha; void main(){gl_FragColor=vec4(mix(gold(),vec3(.032,.137,.128),smoothstep(.092,.51,sunlight)*(.84+.3*veil)),alpha);}`,
    }),
  );
  swarm.frustumCulled = sketch.frustumCulled = false;
  unit.add(swarm);
  (hall ? pivot : unit).add(sketch);
  return {
    unit,
    points: code,
    width: size.x / span,
    height: size.y / span,
    update(age: number, veil: number, depart: number) {
      hall?.update(age);
      unit.updateMatrixWorld(true);
      u.backToLocal.value.copy(unit.matrixWorld).invert();
      u.age.value = age;
      u.veil.value = veil;
      u.depart.value = depart;
      pivot.visible = age > 0.021;
      sketch.visible = age < 1;
      swarm.visible = age < 1 || (depart > 0 && depart < 1);
    },
  };
}
// 交接粒子的两端分别锚定前后建筑，直接引用实时世界矩阵。
export function handoff(
  models: ReturnType<typeof gather>[],
  sec: Uniform,
  marks: number[],
  screen: Uniform,
  atlas: T.Texture,
) {
  const flights: { dust: T.Points; start: number }[] = [];
  for (let j = 0; j < 4; j++) {
    const rng = random(321 + j),
      a = models[j],
      b = models[j + 1],
      count = 3100;
    const g = new T.BufferGeometry();
    for (let [key, bank] of [
      ['position', a.points],
      ['endAt', b.points],
    ] as const) {
      let pos: number[] = [];
      for (let i = 0; i < count; i++) {
        const p = 3 * Math.floor((bank.length / 3) * rng());
        pos.push(bank[p], bank[p + 1], bank[p + 2]);
      }
      g.setAttribute(key, new T.Float32BufferAttribute(pos, 3));
    }
    g.setAttribute('toss', new T.Float32BufferAttribute(Array.from({ length: count * 4 }, rng), 4));
    const start = marks[j + 1] - 0.95;
    const dust = new T.Points(
      g,
      new T.ShaderMaterial({
        uniforms: {
          sec,
          screen,
          begin: { value: start },
          a: { value: a.unit.matrixWorld },
          b: { value: b.unit.matrixWorld },
          atlas: { value: atlas },
          epoch: { value: j },
        },
        transparent: true,
        depthWrite: false,
        vertexShader: `
       uniform mat4 a,b;uniform float screen,sec,begin,epoch;
       attribute vec4 toss;attribute vec3 endAt;
       varying float letter,alpha;
       void main(){
         float q=clamp((sec-begin-.86*toss.x)/(.94+.22*toss.y),0.,1.);
         float t=q*q*(3.-2.*q);
         vec3 source=(a*vec4(position,1.)).xyz;
         vec3 dest=(b*vec4(endAt,1.)).xyz;
         vec3 p=mix(source,dest,t);
         float bulge=sin(t*3.14159);
         float stream=floor(toss.z*3.);
         vec3 mid=mix(a[3].xyz,b[3].xyz,t);
         float path=2.5+.66*stream+1.69*sin(t*5.1+epoch*1.55+.45*stream);
         p.y=mix(p.y,path,.88*bulge)+bulge*(toss.w-.5)*(.35+2.7*pow(toss.z,5.));
         p.z+=bulge*(4.+2.11*cos(5.2*t+stream));
         p.x=mix(p.x,mid.x,.78*bulge);
         gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
         letter=toss.y>.951?floor(64.*toss.w):-1.;
         gl_PointSize=(letter>=0.?12.+4.*toss.z:1.05+2.3*toss.z)*screen/720.;
         alpha=(.57+.39*toss.y)*sin(q*3.14159);
       }`,
        fragmentShader: `
       varying float letter,alpha;uniform float epoch;uniform sampler2D atlas;
       void main(){
        float a=1.-smoothstep(.03,.49,length(gl_PointCoord-.5));
        if(letter>=0.)a=texture2D(atlas,(vec2(mod(letter,8.),floor(letter/8.))+gl_PointCoord)/8.).a;
        vec3 c=mix(vec3(.46,.856,1.),vec3(1.,.736,.282),smoothstep(0.,2.,epoch));
        if(epoch>1.5&&letter>=0.)c=vec3(.045,.126,.136);
        gl_FragColor=vec4(c,a*alpha);
       }`,
      }),
    );
    dust.frustumCulled = false;
    flights.push({ dust, start });
  }
  return flights;
}
