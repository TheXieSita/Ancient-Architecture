import {useId, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {useDialogMotion} from './useDialogMotion';
import {ChevronDown, CircleAlert, Info, LoaderCircle, TriangleAlert, CircleCheck, X} from 'lucide-react';

type Tone = 'info' | 'warn' | 'danger' | 'ok' | 'plain';
const ICONS = {info: Info, warn: TriangleAlert, danger: CircleAlert, ok: CircleCheck, plain: Info};

export function Notice({tone = 'info', children, action, role}: {tone?: Tone; children: ReactNode; action?: ReactNode; role?: 'alert' | 'status' | 'note'}) {
  const Icon = ICONS[tone];
  return <div className={'notice ' + (tone === 'info' ? '' : tone)} role={role ?? (tone === 'danger' ? 'alert' : undefined)}>
    <Icon size={17} aria-hidden="true"/>
    <div>{children}</div>
    {action && <div className="notice-action">{action}</div>}
  </div>;
}

/** 错误提示：说明发生了什么，并给出可执行的下一步。 */
export function ErrorLine({message, retry, retryLabel = '重试'}: {message: string; retry?: () => void; retryLabel?: string}) {
  if (!message) return null;
  return <Notice tone="danger" role="alert" action={retry && <button className="small" onClick={retry}>{retryLabel}</button>}>{message}</Notice>;
}

export function Loading({children = '正在读取…'}: {children?: ReactNode}) {
  return <p className="loading" role="status"><LoaderCircle size={16} className="spin" aria-hidden="true"/>{children}</p>;
}

export function Tag({tone, children, title}: {tone?: 'ok' | 'warn' | 'danger' | 'info' | 'ink' | 'guess'; children: ReactNode; title?: string}) {
  return <span className={'tag ' + (tone || '')} title={title}>{children}</span>;
}

/** 复核结论到颜色：石绿=支持，藤黄=证据不足，朱砂=不支持或修正。 */
export function verdictTone(text?: string | null): 'ok' | 'warn' | 'danger' | undefined {
  if (!text) return undefined;
  if (/不支持|修正|误判|失败|错误/.test(text)) return 'danger';
  if (/不足|待|无法|未|推测|疑/.test(text)) return 'warn';
  if (/支持|已完成|事实|通过|保留原判断/.test(text)) return 'ok';
  return undefined;
}

export function Fold({summary, meta, children, open, flat, className = '', onToggle, id}: {summary: ReactNode; meta?: ReactNode; children: ReactNode; open?: boolean; flat?: boolean; className?: string; onToggle?: (open: boolean) => void; id?: string}) {
  return <details id={id} className={'fold ' + (flat ? 'flat ' : '') + className} open={open} onToggle={onToggle ? e => onToggle(e.currentTarget.open) : undefined}>
    <summary>
      <span className="fold-title">{summary}</span>
      {meta && <small className="fold-meta">{meta}</small>}
      <ChevronDown size={16} className="fold-chevron" aria-hidden="true"/>
    </summary>
    <div className="fold-body">{children}</div>
  </details>;
}

/** 受控折叠：点击摘要切换，不受 React 重渲染影响。 */
export function ControlledFold({summary, meta, open, setOpen, children, className = ''}: {summary: ReactNode; meta?: ReactNode; open: boolean; setOpen: (fn: (v: boolean) => boolean) => void; children: ReactNode; className?: string}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [mounted,setMounted] = useState(open);
  useLayoutEffect(() => {
    if (open) return setMounted(true);
    // 闭合时先保留原内容的高度，过渡结束再卸载选区、图片和表单。
    if (!mounted) return;
    // Edge 的 getAnimations() 不包含 ::details-content 过渡，读取其 CSS 时长。
    const ms = parseFloat(getComputedStyle(ref.current!).getPropertyValue('--fold-close-ms'));
    if (!ms) return setMounted(false);
    const timer = window.setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(timer);
  }, [open,mounted]);
  return <details ref={ref} className={'fold ' + className} open={open}>
    <summary onClick={e => {e.preventDefault(); setOpen(v => !v);}}>
      <span className="fold-title">{summary}</span>
      {meta && <small className="fold-meta">{meta}</small>}
      <ChevronDown size={16} className="fold-chevron" aria-hidden="true"/>
    </summary>
    <div className="fold-body" inert={!open}>{open || mounted ? children : null}</div>
  </details>;
}

/** 原生 dialog 模态框：自带焦点约束与 Esc 关闭。 */
export function Modal({title, onClose, children, wide, label, closeLabel = '关闭', className=''}: {title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; label?: string; closeLabel?: string; className?: string}) {
  const titleId = useId();
  const {dialogProps,dismiss} = useDialogMotion(onClose);
  return <dialog {...dialogProps} className={('modal' + (wide ? ' wide' : '') + ' ' + className).trim()} aria-label={label} aria-labelledby={label ? undefined : titleId}>
    <div className="modal-head">
      <h2 id={titleId}>{title}</h2>
      <button className="quiet" title={closeLabel} autoFocus onClick={dismiss} aria-label={closeLabel}><X size={18} aria-hidden="true"/>{closeLabel !== '关闭' ? closeLabel : null}</button>
    </div>
    <div className="modal-body">{children}</div>
  </dialog>;
}

export function PageHead({title, lead, crumb, aside, titleId}: {title: ReactNode; lead?: ReactNode; crumb?: {href: string; label: string}; aside?: ReactNode; titleId?: string}) {
  return <header className="page-head">
    <div>
      {crumb && <a className="crumb" href={crumb.href}>← {crumb.label}</a>}
      <h1 id={titleId} tabIndex={titleId ? -1 : undefined}>{title}</h1>
      {lead && <p>{lead}</p>}
    </div>
    {aside}
  </header>;
}
