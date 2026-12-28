import {useLayoutEffect, useRef, type MouseEvent, type RefObject, type SyntheticEvent} from 'react';

/** 让原生弹窗从入口展开，保持模态与焦点约束直到收起完成。 */
export function useDialogMotion(onClose: () => void, source?: RefObject<HTMLElement | null>) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = source?.current ?? document.activeElement;
    if (trigger && trigger !== document.body && trigger !== document.documentElement) {
      const r = trigger.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (r.width && r.height && x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight) {
        dialog.style.setProperty('--dialog-x', (x - innerWidth / 2) + 'px');
        dialog.style.setProperty('--dialog-y', (y - innerHeight / 2) + 'px');
        dialog.style.setProperty('--dialog-scale', String(Math.min(.8, Math.max(.16, r.width / innerWidth))));
      }
    }
    dialog.showModal();
    return () => dialog.close();
  }, [source]);

  function dismiss() {
    const dialog = ref.current;
    if (!dialog?.open || dialog.hasAttribute('data-closing')) return;
    dialog.setAttribute('data-closing', '');
    // CSS 过渡自动从当前进度折返。无动画时同步关闭，避免依赖固定延时。
    const transitions = dialog.getAnimations().filter(a => 'transitionProperty' in a);
    if (!transitions.length) return dialog.close();
    Promise.allSettled(transitions.map(a => a.finished)).then(() => {
      if (ref.current === dialog && dialog.open) dialog.close();
    });
  }

  const dialogProps = {
    ref,
    'data-dialog-motion': '',
    onClose: (event: SyntheticEvent<HTMLDialogElement>) => {
      if (!event.currentTarget.open) onClose();
    },
    onCancel: (event: SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      dismiss();
    },
    onClickCapture: (event: MouseEvent<HTMLDialogElement>) => {
      if (event.currentTarget.hasAttribute('data-closing')) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      if (event.target !== event.currentTarget) return;
      const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dismiss();
    },
  };
  return {dialogProps, dismiss};
}
