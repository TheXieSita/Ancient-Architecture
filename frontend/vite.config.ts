import {readFileSync} from 'node:fs';
import {brotliCompressSync, constants, gzipSync} from 'node:zlib';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), {
    name: 'opening-models',
    apply: 'build',
    generateBundle() {
      // Pre-compress once at build time. The original GLBs remain downloadable
      // and byte-identical to the published model manifests.
      for (const name of ['song-hall', 'song-hall-mobile']) {
        const fileName = 'examples/' + name + '.glb';
        const input = readFileSync(new URL('./public/' + fileName, import.meta.url));
        const source = brotliCompressSync(input, {params:{[constants.BROTLI_PARAM_QUALITY]:5}});
        this.emitFile({type:'asset', fileName:fileName+'.br', source});
        // 公网 HTTP 上浏览器通常不会协商 br，供支持流式解压的网页使用。
        this.emitFile({type:'asset', fileName:fileName+'.gz', source:gzipSync(input)});
      }
    },
  }, {
    name: 'gujian-startup',
    transformIndexHtml: {order: 'pre', handler(html) {
      const fragment = readFileSync(new URL('../clients/assets/curtain.html', import.meta.url), 'utf8');
      return html.replace('<!-- startup -->', () => fragment);
    }},
  }],
  build: {
    emptyOutDir: true,
    rollupOptions: {output: {
      manualChunks(id) {
        if (!id.includes('/node_modules/')) return;
        if (id.includes('/three/examples/')) return 'three-loaders';
        if (id.endsWith('/three.core.js')) return 'three-core';
        if (id.includes('/three/')) return 'three';
        if (id.includes('/@google/model-viewer/')) return 'model-viewer';
        if (/\/(?:motion|motion-dom|motion-utils|framer-motion)\//.test(id)) return 'motion';
        if (/\/(?:react|react-dom|scheduler)\//.test(id)) return 'react';
      },
    }},
  },
  server:{proxy:{
    '/api/agent/instance': {target:'http://127.0.0.1:8000', changeOrigin:true},
    '/api':{target:'http://127.0.0.1:8000', changeOrigin:true, configure(proxy) {
      proxy.on('proxyReq', (out, req) => {
        // Only adapt a same-origin request from the local dev server.
        const source = req.headers.origin;
        if (source && /^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(source) && source === 'http://' + req.headers.host) {
          out.setHeader('origin', 'http://127.0.0.1:8000');
        }
      });
    }},
  }},
});
