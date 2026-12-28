import type {PointerEvent} from 'react';

// 事件委托只处理主操作，不在选区、三维画布或导航上拦截指针。
export function pressFeedback(event: PointerEvent<HTMLElement>) {
  if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLElement>('button.primary:enabled, a.btn.primary, .folio-copy a.btn');
  if (!button || button.getAttribute('aria-disabled') === 'true') return;
  const {motion, power} = document.documentElement.dataset;
  if (motion === 'off' || power === 'low' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = button.getBoundingClientRect();
  button.style.setProperty('--press-x', (event.clientX - rect.left) + 'px');
  button.style.setProperty('--press-y', (event.clientY - rect.top) + 'px');
  button.dataset.press = button.dataset.press === 'a' ? 'b' : 'a';
}
