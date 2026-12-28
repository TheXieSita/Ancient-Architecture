import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { palette, smooth } from './craft';
import { pudong } from './landmarks';
import { bund } from './streets';
import { garden } from './garden';
import { palace } from './palace';
import { backdrop } from './air';
import { weather } from './weather';
import { gather, handoff, chars } from './join';
import skySource from './atmosphere.glsl?raw';
import waterSource from './water.glsl?raw';
import { chapters } from '../chapters';
import { flyToSeal, type Landing } from './lens';
export type Viewport = { width: number; height: number; density: number };
const mix = T.MathUtils.lerp,
  clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
function release(roots: T.Object3D[]) {
  const resources = new Set<{ dispose: () => void }>(),
    images = new Set<ImageBitmap>();
  for (const root of roots)
    root.traverse((o) => {
      if (o instanceof T.InstancedMesh) resources.add(o);
      if (o instanceof T.Sprite || o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points) {
        resources.add(o.geometry);
        for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
          resources.add(mat);
          if (mat instanceof T.ShaderMaterial && mat.uniforms.skyline?.value)
            resources.add(mat.uniforms.skyline.value);
          for (const value of Object.values(mat)) {
            if (value instanceof T.Texture) {
              resources.add(value);
              if (typeof ImageBitmap !== 'undefined' && value.image instanceof ImageBitmap)
                images.add(value.image);
            }
          }
        }
      }
    });
  resources.forEach((r) => r.dispose());
  images.forEach((i) => i.close());
}
export function createFilm(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  context: WebGL2RenderingContext,
  phase: string,
  signal: AbortSignal,
  download: Promise<ArrayBuffer | null>,
  small: boolean,
  viewport: Viewport,
  loaded: () => void,
  progress: (value: number) => void,
) {
  if (!context.getExtension('EXT_color_buffer_float')) throw Error('浮点渲染目标不可用');
  const renderer = new T.WebGLRenderer({
    canvas,
    context,
    alpha: true,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  });
  const movie = new T.Scene(),
    cam = new T.PerspectiveCamera(24, 1, 0.2, 250);
  const sec = { value: 0 },
    dawn = { value: 0 },
    screen = { value: 720 },
    aspect = { value: 1 };
  const fg = new T.WebGLRenderTarget(1, 1, { samples: small ? 0 : 2, type: T.HalfFloatType }),
    water = new T.WebGLRenderTarget(1, 1),
    bg = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const contacts = Array.from({ length: 5 }, () => new T.Vector4());
  const uniforms = {
    flight: { value: 0 },
    unveil: { value: 0 },
    imprint: { value: 0 },
    night: { value: Number(phase === 'night') },
    sec,
    dawn,
    aspect,
    contacts: { value: contacts },
    world: { value: fg.texture },
    mirror: { value: water.texture },
    back: { value: bg.texture },
    px: { value: 0.001 },
  };
  function plane(shader: string) {
    const mesh = new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        uniforms,
        depthWrite: false,
        depthTest: false,
        vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: shader,
      }),
    );
    mesh.frustumCulled = false;
    return mesh;
  }
  const sky = plane(skySource),
    composite = plane(waterSource);

  const textures: T.Texture[] = [];
  const key = new T.DirectionalLight('#ffe1a3', 3.4),
    rim = new T.DirectionalLight('#ffe2a5', 2.2);
  const marks = [...chapters.map((c) => c[0]), chapters[4][1]],
    dur = [1.93, 1.65, 1.79, 1.91, 2.14];
  const models: ReturnType<typeof gather>[] = [];
  let flights: ReturnType<typeof handoff> = [];
  signal.addEventListener(
    'abort',
    () => {
      release([movie, sky, composite]);
      for (const item of [...textures, fg, bg, water, key.shadow]) item.dispose();
      renderer.dispose();
    },
    { once: true },
  );
  // 让输入、首屏绘制和模型下载在各段建模之间推进，退出时不再提交下一批任务。
  async function yieldToPage(poll = false) {
    if (poll || typeof document !== 'undefined')
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
  }
  async function prepare() {
    // 按已完成的建景与预绘步骤计权。下载或着色器未完成时，不用定时器推高进度。
    progress(0.08);
    await yieldToPage();
    // 两个材质共享同一份 uniforms。编译前原地补齐贴图，每批在让出主线程前登记释放。
    const maps = weather();
    textures.push(...Object.values(maps).map(({ value }) => value));
    Object.assign(uniforms, maps);
    progress(0.16);
    await yieldToPage();
    const atlas = chars();
    textures.push(atlas);
    async function addModel(group: T.Object3D, milestone: number) {
      const model = gather(group, models.length, sec, screen, dawn, atlas);
      movie.add(model.unit);
      models.push(model);
      renderer.compile(model.unit, cam, movie);
      progress(milestone);
      await yieldToPage();
    }
    await yieldToPage();
    fit();
    renderer.compile(composite, cam);
    renderer.setRenderTarget(fg);
    renderer.compile(sky, cam);
    // 夜景和园林共用材质，只更换发光色。前两景无需等待听雨轩下载。
    const ink = palette();
    const night = { ...ink, glow: new T.MeshBasicMaterial({ color: '#ffdb93' }) };
    progress(0.24);
    await yieldToPage();
    const skyline = backdrop(true, true);
    await addModel(pudong(night, true, skyline), 0.32);
    await addModel(bund(night, true), 0.39);
    const bin = await download;
    signal.throwIfAborted();
    if (!bin) throw Error('听雨轩模型下载失败');
    progress(0.46);
    const { scene: hall } = await new GLTFLoader().parseAsync(bin, '');
    if (signal.aborted) {
      release([hall]);
      return;
    }
    // 预热中途退出时也由 movie 统一回收。gather 会将它移入自己的变换组。
    movie.add(hall);
    const courtyard = hall.getObjectByName('Garden');
    if (courtyard) courtyard.visible = false;
    hall.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      o.castShadow = o.receiveShadow = true;
      let m = o.material;
      if (/素窗纸|朱砂灯绢/.test(m.name)) {
        m.emissive.set('#ffa34a');
        m.emissiveIntensity = 0.36;
      }
      if (/朱漆|栗木/.test(m.name)) {
        m.color.set('#f8e9cf');
        m.roughness = 0.67;
      }
      if (/黛瓦|灰陶/.test(m.name)) {
        m.color.set('#dae9e7');
        m.roughness = 0.52;
      }
    });
    progress(0.53);
    await yieldToPage();
    await addModel(garden(ink, hall), 0.6);
    await addModel(palace(ink, hall), 0.67);
    await addModel(hall, 0.74);
    flights = handoff(models, sec, marks, screen, atlas);
    flights.forEach((f) => movie.add(f.dust));
    loaded();
    progress(0.78);
  }
  const hemi = new T.HemisphereLight('#cfeaff', '#c19982', 1);
  movie.add(hemi, key, key.target, rim);
  key.position.set(17, 11, 8);
  rim.position.set(12, 9, -16);
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  key.castShadow = true;
  key.shadow.mapSize.setScalar(small ? 768 : 1536);
  Object.assign(key.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.1, far: 52 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.009;
  key.shadow.bias = -0.00022;
  const nightC = new T.Color('#88c4f4'),
    dayC = new T.Color('#ffdda6');

  let ratio = 1,
    previous = 0,
    slow = 0,
    lastW = 0,
    lastH = 0;
  function fit() {
    let w = viewport.width,
      h = viewport.height;
    if (!w || !h) return;
    const res = Math.min(1.35, viewport.density, Math.sqrt((small ? 620000 : 2073600) / w / h)) * ratio;
    w = Math.floor(w * res);
    h = Math.floor(h * res);
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    aspect.value = cam.aspect = w / h;
    screen.value = h;
    uniforms.px.value = 1 / w;
    cam.setViewOffset(w, h, 0, -h * 0.071, w, h);
    renderer.setSize(w, h, false);
    fg.setSize(w, h);
    water.setSize(Math.ceil(0.53 * w), Math.ceil(0.53 * h));
    bg.setSize(w, h);
  }
  const Z = 5 / Math.tan((12 * Math.PI) / 180),
    Y = 1.78;
  const sun = new T.Color();

  function paint(time: number, home: Landing | null, adapt = true, warming = false) {
    if (signal.aborted || models.length === 0) return;
    if (adapt && time - previous > 0.041 && time - previous < 0.5) slow++;
    else slow = Math.max(0, slow - 1);
    if (slow > 9 && ratio > 0.58) {
      ratio *= 0.79;
      slow = 0;
    }
    previous = time;
    fit();
    cam.updateProjectionMatrix();
    const flight = (uniforms.flight.value = smooth(time, 17.53, 19.16));
    uniforms.unveil.value = smooth(time, 18.52, 19.26);
    uniforms.imprint.value = smooth(time, 19.07, 19.39);
    let hallSpan = 0;

    // 片尾冻结远景，仅变换三维投影与遮罩。暂停、回放和定位使用相同绝对时钟。
    const t = (sec.value = clamp(time, 0, 18));
    dawn.value = smooth(t, 4.6, 16.38);
    const light = smooth(t, 1.65, 12.7),
      as = aspect.value,
      narrow = as < 1.1;
    const pan = smooth(t, marks[5], 15.48),
      finish = smooth(t, 15.97, 17.53);
    const r = smooth;
    const fov = 10 * as;
    const arch = [0.586, 0.417, 0.548, 0.421, 0.548],
      rear = [0.153, 0.151, 0.85, 0.142, 0.853];
    const landing = narrow ? 0.5 : 0.722;
    // 竖屏为题签保留上方净空，塔冠和两层翼角都要完整入画。
    const spans = narrow ? [0.516, 0.604, 1.02, 0.574, 0.758] : [0.652, 0.778, 1.074, 0.681, 0.81];
    const yaw = [-0.15, 0.565, -0.33, 0.595, 0.36];
    cam.position.set(0, Y, Z);
    cam.updateMatrixWorld();
    hemi.intensity = mix(0.62, 1.41, light);
    key.intensity = 0.83 + light * 1.62;
    rim.intensity = 1.02 + light * 2.3;
    key.color.copy(nightC).lerp(dayC, smooth(t, 1.8, 7.9));
    rim.color.copy(nightC).lerp(sun.set('#ffb460'), light);
    // 归入全景前保持一主一辅，上一幕向景深退去，下一幕沿相反方向入场。
    const head = [0.092, 0.259, 0.453, 0.65, 0.852];
    for (let i = 0; i < 5; i++) {
      let o = models[i],
        g = o.unit,
        start = marks[i],
        next = marks[i + 1];
      let age = (t - start + 0.08) / dur[i],
        enter = i === 0 ? 1 : r(t, start - 0.69, start + 0.64),
        leave = i === 4 ? 0 : r(t, next - 0.58, next + 0.85);
      let side = i % 2 ? 1 : -1,
        baseX = narrow ? 0.5 : arch[i],
        entryX = i === 0 ? baseX : narrow ? (i % 2 ? 0.22 : 0.78) : rear[i];
      let q = clamp((t - start + 0.1) / (next - start));
      let u = mix(entryX, baseX + 0.026 * side * (q - 0.47), enter);
      let mainZ = i === 2 ? 1.2 : 0;
      let z = mix(-22, mainZ, enter);
      let xAngle = yaw[i] + (i === 3 ? -0.39 : -0.183) * (q - 0.5);
      let dep = clamp((t - next + 0.675) / 1.45);
      if (i < 4) {
        u = mix(u, i % 2 ? 0.142 : 0.852, leave);
        z = mix(z, -24, leave);
      }
      const cap =
        ((narrow ? (i === 3 ? 0.725 : 0.784) : [0.413, 0.476, 0.564, 0.412, 0.488][i]) * fov) / o.width;
      let span = Math.min(spans[i] * 10, cap);
      let scale = span * mix(narrow ? 0.519 : 0.62, 1, enter) * mix(1, 0.58, leave);
      let veil = 0.56 * (1 - enter) + 0.67 * leave;
      let lastAge = i < 4 ? t - next : 0;
      if (i < 4) {
        veil += 0.31 * r(lastAge, 0.51, 1.47);
        z -= r(lastAge, 0.64, 1.8) * 48;
      }
      let active = (t > start - 1.91 || i === 0) && lastAge < 1.69;
      if (i < 4 && lastAge > 1.6) active = false;
      if (i < 4 && t > next + 0.65 && t < marks[5]) {
        let dissolve = r(lastAge, 0.65, 1.63);
        age = mix(1.12, -0.81, dissolve);
      }
      if (t >= marks[5]) {
        let k = i === 4 ? pan : r(t, marks[5] + 0.127 * (3 - i), 15.41 + 0.036 * (3 - i));
        if (i < 4) {
          let w = [0.116, 0.15, 0.176, 0.149][i] * Math.min(1, 2.85 / as);
          if (narrow) w = [0.155, 0.23, 0.319, 0.228][i];
          let vanish = r(t, 16.03, 16.93);
          active = k > 0 && vanish < 0.963;
          let dest = narrow ? [0.17, 0.475, 0.211, 0.789][i] : head[i];
          u = dest + 0.069 * (1 - k) * side - 0.12 * finish;
          const depth = narrow ? [-32, -45, 1.5, -36][i] : [-12, -5, 0.2, -9][i];
          z = depth - 31 * (1 - k) - 67 * finish;
          scale = ((w * fov) / o.width) * (Z - depth) / Z;
          veil = 0.95 - (i === 2 ? 0.84 : 0.69) * k + 0.58 * vanish;
          age = mix(-0.5, 1.3, smooth(k, 0.0, 0.7)) - 1.94 * vanish;
          xAngle = mix(0.19 * side, 0, k);
        } else {
          u = mix(u, narrow ? 0.646 : head[i], k);
          z = mix(z, narrow ? 4.1 : 1.3, k);
          scale = mix(scale, ((narrow ? 0.341 : 0.183) * fov) / o.width, k);
          u = mix(u, landing, finish);
          z = mix(z, 1.66, finish);
          scale = mix(scale, Math.min(((narrow ? 0.766 : 0.386) * fov) / o.width, 7.85), finish);
          xAngle *= 1 - finish;
          if (!narrow) xAngle += 0.097 * finish;
        }
      }
      g.visible = active;
      if (!active) {
        contacts[i].set(-5, -5, 0, 4);
        continue;
      }
      if (i === 4) hallSpan = (scale * Z) / (Z - z);
      const dx = ((u - 0.5) * fov * (Z - z)) / Z;
      g.position.set(dx, 0, z);
      g.rotation.y = xAngle + Math.atan2(-dx, Z - z);
      g.scale.setScalar(scale);
      o.update(warming ? 0.5 : age, clamp(veil), i === 4 ? 0 : dep);
      contacts[i].set(
        u,
        0.571 + (Y * Z) / (10 * (Z - z)),
        (o.width * scale * Z) / ((Z - z) * fov),
        clamp(t - start, 0, 4),
      );
    }
    for (const { dust, start } of flights) dust.visible = warming || (t > start && t < start + 2.02);
    renderer.setRenderTarget(bg);
    renderer.render(sky, cam);
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    if (home && flight > 0) flyToSeal(cam, home, flight, hallSpan, models[4].height);
    renderer.setRenderTarget(fg);
    renderer.render(movie, cam);
    if (flight > 0) cam.updateProjectionMatrix();
    if (!warming && flight < 0.105) {
      cam.position.y = -Y;
      renderer.setRenderTarget(water);
      renderer.render(movie, cam);
    }
    cam.position.y = Y;
    renderer.setRenderTarget(null);
    renderer.render(composite, cam);
  }
  async function prime() {
    await yieldToPage();
    // 有的驱动第一次 draw 会同步等待着色器链接。轮询只读完成标志，
    // 让跳过按钮在独显冷启动期间仍然能接收输入，退出时立即停止轮询。
    const parallel = context.getExtension('KHR_parallel_shader_compile');
    if (parallel) {
      context.flush();
      const pending = new Set(renderer.info.programs);
      while (pending.size) {
        if (context.isContextLost()) throw Error('预热期间 WebGL 上下文丢失');
        for (const program of pending) {
          if (context.getProgramParameter(program.program, parallel.COMPLETION_STATUS_KHR)) {
            pending.delete(program);
          }
        }
        if (pending.size) await yieldToPage(true);
      }
    }
    progress(0.84);
    fit();
    const targets = [fg, bg];
    renderer.setScissor(0, 0, 4, 4);
    renderer.setScissorTest(true);
    for (const rt of targets) {
      rt.scissor.set(0, 0, 4, 4);
      rt.scissorTest = true;
    }
    try {
      // 一次全景同时覆盖实体、线框、字符和交接粒子，避免逐幕重复渲染阴影和倒影。
      paint(15.75, null, false, true);
    } finally {
      renderer.setScissorTest(false);
      for (const rt of targets) rt.scissorTest = false;
    }
    progress(0.9);
    await yieldToPage();
    // 退出局部预绘后，在实际画幅绘制含倒影的第零帧。GPU 处理期间若旋转屏幕，
    // 先将新尺寸也画好，避免进度层消失的那一帧才重新分配渲染目标。
    let first = true;
    for (;;) {
      const { width, height, density } = viewport;
      paint(0, null, false);
      const fence = context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) throw Error('首帧同步失败');
      context.flush();
      try {
        if (first) progress(0.95);
        first = false;
        let status = context.clientWaitSync(fence, 0, 0);
        while (status === context.TIMEOUT_EXPIRED) {
          await yieldToPage(true);
          status = context.clientWaitSync(fence, 0, 0);
        }
        if (status === context.WAIT_FAILED || context.isContextLost()) throw Error('首帧绘制失败');
      } finally {
        context.deleteSync(fence);
      }
      if (width === viewport.width && height === viewport.height && density === viewport.density) break;
    }
    progress(1);
  }
  return { paint, prime, ready: prepare() };
}
