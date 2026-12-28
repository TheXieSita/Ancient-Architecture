let library: Promise<void> | undefined;
export function loadViewer() {
  if (!library) {
    library = new Promise<void>((resolve, reject) => {
      if (customElements.get('model-viewer')) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.type = 'module';
      script.src = new URL(
        '../../../node_modules/@google/model-viewer/dist/model-viewer.min.js',
        import.meta.url,
      ).href;
      script.onload = () => {
        const api = customElements.get('model-viewer') as
          (CustomElementConstructor & { modelCacheSize?: number }) | undefined;
        if (api) api.modelCacheSize = 0;
        resolve();
      };
      script.onerror = () => {
        script.remove();
        library = undefined;
        reject(Error('无法加载本地 3D 查看器。'));
      };
      document.head.appendChild(script);
    });
  }
  return library;
}
