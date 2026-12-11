import type { UserSummary } from '@nearcircle/shared';
import { Loader2 } from 'lucide-react';
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
  forwardRef,
  useId,
} from 'react';
import { Link } from 'react-router';

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
type Size = 'sm' | 'md' | 'lg';

const variants: Record<Variant, string> = {
  primary: 'bg-brand text-on-brand hover:bg-brand-strong shadow-sm',
  secondary: 'bg-surface text-fg border border-line hover:bg-sunken',
  ghost: 'text-fg hover:bg-sunken',
  danger: 'bg-danger text-white hover:opacity-90',
  accent: 'bg-accent text-ink-900 hover:brightness-105 shadow-sm',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-[15px] gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, block, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cx(
        'inline-flex select-none items-center justify-center rounded-full font-semibold transition active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        block && 'w-full',
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

/** A link styled as a button (never nest a <button> inside an <a>). */
export function ButtonLink({ to, variant = 'primary', size = 'md', icon, block, className, children }: { to: string; variant?: Variant; size?: Size; icon?: ReactNode; block?: boolean; className?: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className={cx('inline-flex select-none items-center justify-center rounded-full font-semibold transition active:scale-[0.97]', variants[variant], sizes[size], block && 'w-full', className)}
    >
      {icon}
      {children}
    </Link>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cx('inline-flex size-10 items-center justify-center rounded-full text-muted transition hover:bg-sunken hover:text-fg active:scale-95', className)}
      {...rest}
    >
      {children}
    </button>
  );
}

const AVATAR_TONES = ['bg-lagoon-200 text-lagoon-900', 'bg-marigold-300 text-ink-900', 'bg-coral-400 text-white', 'bg-ink-300 text-ink-900', 'bg-lagoon-400 text-white'];

export function Avatar({ user, size = 40, className }: { user: Pick<UserSummary, 'displayName' | 'avatarUrl' | 'id'>; size?: number; className?: string }) {
  const initials = user.displayName
    .split(/\s+/)
    .filter((w) => /^[\p{L}\p{N}]/u.test(w))
    .map((w) => [...w][0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const tone = AVATAR_TONES[[...user.id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % AVATAR_TONES.length];
  return user.avatarUrl ? (
    <img src={user.avatarUrl} alt="" width={size} height={size} loading="lazy" className={cx('shrink-0 rounded-full object-cover', className)} style={{ width: size, height: size }} />
  ) : (
    <span aria-hidden className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-bold', tone, className)} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials || '•'}
    </span>
  );
}

export function UserLink({ user, className, children }: { user: UserSummary; className?: string; children?: ReactNode }) {
  if (user.id === 'deleted') return <span className={className}>{children ?? user.displayName}</span>;
  return (
    <Link to={`/u/${user.username}`} className={cx('hover:underline', className)}>
      {children ?? user.displayName}
    </Link>
  );
}

export function Chip({ selected, onClick, children, className, as = 'button' }: { selected?: boolean; onClick?: () => void; children: ReactNode; className?: string; as?: 'button' | 'span' }) {
  const cls = cx(
    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium transition',
    selected ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface text-fg hover:border-ink-300 dark:hover:border-ink-600',
    as === 'button' && 'active:scale-95',
    className,
  );
  if (as === 'span') return <span className={cls}>{children}</span>;
  return (
    <button type="button" aria-pressed={selected} onClick={onClick} className={cls}>
      {children}
    </button>
  );
}

export function Card({ children, className, ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx('rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-card)]', className)} {...rest}>
      {children}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('skeleton', className)} />;
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-4 flex size-16 items-center justify-center rounded-3xl bg-brand-soft text-3xl text-brand">{icon}</div>
      <h3 className="text-[17px] font-bold">{title}</h3>
      {body && <p className="mt-1.5 max-w-sm text-muted">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const message = error instanceof Error ? error.message : 'Something went wrong';
  return (
    <EmptyState
      icon="⚠️"
      title="We couldn’t load this"
      body={message}
      action={retry && <Button variant="secondary" onClick={retry}>Try again</Button>}
    />
  );
}

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: (props: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode;
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const descId = `${id}-desc`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-semibold text-fg">
        {label}
      </label>
      {children({ id, ...(error ? { 'aria-invalid': true } : {}), ...(hint || error ? { 'aria-describedby': descId } : {}) })}
      {(error || hint) && (
        <p id={descId} className={cx('text-[13px]', error ? 'text-danger' : 'text-subtle')}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

const inputCls =
  'w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[15px] text-fg placeholder:text-subtle outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/15 aria-[invalid=true]:border-danger';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cx(inputCls, className)} {...rest} />;
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx(inputCls, 'min-h-28 resize-y', className)} {...rest} />;
});

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(inputCls, 'appearance-none pr-9', className)} {...rest}>
      {children}
    </select>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode }>; label: string; className?: string }) {
  return (
    <div role="tablist" aria-label={label} className={cx('scrollbar-none flex gap-1 overflow-x-auto', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition',
            value === o.value ? 'bg-fg text-bg' : 'text-muted hover:bg-sunken hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <label htmlFor={id} className="font-semibold">
          {label}
        </label>
        {description && <p className="text-[13px] text-muted">{description}</p>}
      </div>
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx('relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition', checked ? 'bg-brand' : 'bg-ink-300 dark:bg-ink-700')}
      >
        <span className={cx('absolute top-0.5 size-6 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </button>
    </div>
  );
}

export function SectionHeader({ title, action, subtitle }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3 px-1">
      <div>
        <h2 className="text-[17px] font-extrabold tracking-tight">{title}</h2>
        {subtitle && <p className="text-[13px] text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
