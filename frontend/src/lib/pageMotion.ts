import {flushSync} from 'react-dom';
import type {Section} from './router';

const order: Section[] = ['desk','archive','case','tingyu','gallery','agents','workbench','downloads','settings'];
let sequence = 0;
let running: ViewTransition | undefined;
let settled: (()=>void) | undefined;

// Hold the old sheet for one short, bounded interval on a cold import.
// No fixed delay on a warm route. An interrupted turn never owns the next one.
function waitForContent(root: HTMLElement) {
  const pending = () => root.querySelector('.page-enter:not([hidden]) .route-loading');
  if (!pending()) return;
  return new Promise<void>(resolve => {
    const observer = new MutationObserver(() => {if (!pending()) finish();});
    const timer = window.setTimeout(finish, 220);
    function finish() {
      observer.disconnect();
      clearTimeout(timer);
      if (settled === finish) settled = undefined;
      resolve();
    }
    settled = finish;
    observer.observe(root, {childList:true,subtree:true});
  });
}

export function turnPage(to: Section, commit: ()=>void) {
  const ticket = ++sequence;
  const html = document.documentElement;
  const root = document.querySelector<HTMLElement>('.app-layout');
  const from = root?.dataset.section as Section | undefined;
  settled?.();
  running?.skipTransition();
  running = undefined;
  delete html.dataset.pageTurn;
  if (!root || !from || to === from || document.hidden || document.fullscreenElement ||
      html.dataset.motion === 'off' || html.dataset.power === 'low' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) {
    commit();
    return;
  }

  const direction = order.indexOf(to) > order.indexOf(from) ? 'forward' : 'back';
  if (typeof document.startViewTransition !== 'function') {
    commit();
    requestAnimationFrame(() => {
      if (ticket !== sequence) return;
      const el = root.querySelector<HTMLElement>('.page-enter:not([hidden])');
      el?.animate([{opacity:.4,translate:(direction==='forward'?12:-12)+'px 0'}, {opacity:1,translate:'none'}],
        {duration:260,easing:'cubic-bezier(.2,.7,.22,1)'});
    });
    return;
  }
  // Only the workspace gets a snapshot. Navigation, the landscape and the
  // assistant stay mounted, interactive and independent of page motion.
  html.dataset.pageTurn = direction;
  let committed = false;
  function finish() {
    if (ticket !== sequence) return;
    delete html.dataset.pageTurn;
    running = undefined;
    if (!committed) commit();
  }
  try {
    running = document.startViewTransition(() => {
      if (ticket !== sequence) return;
      committed = true;
      flushSync(commit);
      return waitForContent(root);
    });
    // skipTransition() can reject ready when the user picks another destination.
    void running.ready.catch(()=>{});
    void running.finished.then(finish,finish);
  } catch {
    finish();
  }
}
