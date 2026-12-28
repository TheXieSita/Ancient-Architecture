import { type ButtonHTMLAttributes, type ReactNode } from 'react';
import { LoaderCircle, type LucideIcon } from 'lucide-react';

type Native = ButtonHTMLAttributes<HTMLButtonElement>;
type Tone = 'primary' | 'secondary' | 'accent' | 'outline' | 'ghost' | 'text-action' | 'danger';
type State = 'success' | 'error';
export function Button({
  tone,
  state,
  busy,
  className = '',
  children,
  disabled,
  ...props
}: Native & {
  tone?: Tone;
  state?: State;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      {...props}
      className={[className, tone].filter(Boolean).join(' ')}
      data-state={busy ? undefined : state}
      aria-busy={busy}
      disabled={disabled || busy}
    >
      {busy && <LoaderCircle className="spin" size={17} aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  icon: Icon,
  className = '',
  ...props
}: Native & {
  label: string;
  icon: LucideIcon;
}) {
  return (
    <button type="button" {...props} className={'icon-action ' + className} title={label} aria-label={label}>
      <Icon size={18} aria-hidden />
    </button>
  );
}
