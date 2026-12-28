import type ModelViewer from '@google/model-viewer/lib/model-viewer-base.js';
import type { ModelScene } from '@google/model-viewer/lib/three-components/ModelScene.js';
import type { WebGLRenderer } from 'three';

export type HallRenderer = Pick<ModelViewer, 'registerEffectComposer' | 'unregisterEffectComposer'>;

// Called at model-viewer's before-render event, when the real model, camera and HDR are ready.
// Keep its shadow pass, but defer the colour pass until all material programs have linked.
export function prepareHallFrame(viewer: HallRenderer, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let renderer!: WebGLRenderer;
    let scene!: ModelScene;
    let frame = 0;

    function release() {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', release);
      viewer.unregisterEffectComposer();
      if (signal.aborted) return resolve();
      scene.queueRender();
      requestAnimationFrame(() => resolve());
    }

    function compile() {
      const gl = renderer.getContext();
      const parallel = gl.getExtension('KHR_parallel_shader_compile');
      if (!parallel || gl.isContextLost()) return release();
      const original = renderer.toneMapping;
      try {
        renderer.toneMapping = scene.toneMapping;
        // Unlike compileAsync's internal timer, this poll can stop before navigation or
        // a quality switch disposes materials in the shared model-viewer renderer.
        renderer.compile(scene, scene.camera);
        const programs = renderer.info.programs?.slice() ?? [];
        const deadline = performance.now() + 1500;
        const check = () => {
          if (performance.now() >= deadline || gl.isContextLost() ||
              programs.every(({ program }) =>
                !program || gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR))) {
            release();
          } else {
            frame = requestAnimationFrame(check);
          }
        };
        frame = requestAnimationFrame(check);
      } catch {
        // A driver without usable parallel compilation can still draw the normal way.
        release();
      } finally {
        renderer.toneMapping = original;
      }
    }

    viewer.registerEffectComposer({
      setRenderer(value) { renderer = value; },
      setMainScene(value) { scene = value; },
      setMainCamera() {},
      setSize() {},
      beforeRender() {},
      render() {
        // Yield after the first shadow pass rather than compiling in the same frame.
        if (!frame) frame = requestAnimationFrame(compile);
      },
    });
    signal.addEventListener('abort', release, { once: true });
    if (!renderer || !renderer.getContext().getExtension('KHR_parallel_shader_compile')) release();
  });
}
