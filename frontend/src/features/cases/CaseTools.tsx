import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {Ellipsis} from 'lucide-react';

/** The same actions stay mounted so the workbench always has one Agent target. */
export function CaseTools({children}: {children: ReactNode}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return <div ref={root} className="case-tools" data-open={open}
    onBlur={e => {if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);}}
    onKeyDown={e => {
      if (e.key === 'Escape' && open) {
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
    <button ref={trigger} type="button" className="small case-more" aria-label="更多案例操作"
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <Ellipsis aria-hidden="true" size={20}/>
    </button>
    <div id={id} className="case-tool-list" onClick={() => setOpen(false)}>{children}</div>
  </div>;
}

/** Keep the selected chapter visible without moving focus or scrolling the page. */
export function useChapterRail(current: string | number) {
  const rail = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    function update() {
      if (!node) return;
      node.dataset.moreLeft = String(node.scrollLeft > 1);
      node.dataset.moreRight = String(node.scrollWidth - node.clientWidth - node.scrollLeft > 1);
    }
    function reveal() {
      if (!node) return;
      const active = node.querySelector<HTMLElement>('[aria-current]');
      if (active && node.scrollWidth > node.clientWidth) {
        const tab = active.getBoundingClientRect();
        const rect = node.getBoundingClientRect();
        if (tab.left < rect.left + 8 || tab.right > rect.right - 8) {
          node.scrollLeft += tab.left - rect.left - (rect.width - tab.width) / 2;
        }
      }
      update();
    }
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    node.addEventListener('scroll', update, {passive: true});
    reveal();
    return () => {observer.disconnect(); node.removeEventListener('scroll', update);};
  }, [current]);
  return rail;
}

export function modelName(model?: string) {
  return model === 'qwen3vl-2b-local' ? 'Qwen3-VL 2B（本机）' : model || '模型名未存档';
}
