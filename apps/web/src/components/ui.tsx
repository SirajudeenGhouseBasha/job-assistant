import {
  AlertCircle,
  CheckCircle2,
  Inbox,
  Info,
  LoaderCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect } from 'react';

export function PageHeader({
  eyebrow,
  eyebrowIcon,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  eyebrowIcon?: ReactNode;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200/70 pb-5">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-blue-600">
            {eyebrowIcon}
            {eyebrow}
          </p>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-sm text-slate-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function RefreshButton({
  onClick,
  isRefreshing,
  label = 'Refresh',
  compact = false,
  lastUpdated,
}: {
  onClick: () => void;
  isRefreshing: boolean;
  label?: string;
  compact?: boolean;
  lastUpdated?: number;
}) {
  const title = lastUpdated
    ? `${label} (last updated ${new Date(lastUpdated).toLocaleTimeString()})`
    : label;

  if (compact) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={isRefreshing}
        title={title}
        aria-label={label}
        className="button-secondary !p-2"
      >
        <RefreshCw size={15} className={isRefreshing ? 'animate-spin text-blue-600' : 'text-slate-500'} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isRefreshing}
      title={title}
      className="button-secondary"
    >
      <RefreshCw size={15} className={isRefreshing ? 'animate-spin text-blue-600' : 'text-slate-500'} />
      <span>{isRefreshing ? 'Refreshing…' : label}</span>
    </button>
  );
}

export function MetricCard({
  label,
  value,
  hint,
  icon,
  tone = 'blue',
  onClick,
  active = false,
  loading = false,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: ReactNode;
  tone?: 'blue' | 'emerald' | 'amber' | 'violet' | 'slate' | 'rose';
  onClick?: () => void;
  active?: boolean;
  loading?: boolean;
}) {
  const iconTone: Record<string, string> = {
    blue: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    violet: 'bg-violet-50 text-violet-600',
    slate: 'bg-slate-100 text-slate-600',
    rose: 'bg-rose-50 text-rose-600',
  };

  const classes = `card p-4 text-left transition duration-150 ${
    onClick ? 'cursor-pointer hover:border-blue-300 hover:shadow-sm' : ''
  } ${active ? 'border-blue-500 ring-2 ring-blue-500/15 bg-blue-50/20' : ''}`;

  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {label}
        </span>
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${iconTone[tone]}`}>
          {icon}
        </span>
      </div>
      {loading ? (
        <div className="skeleton mt-3 h-7 w-16" />
      ) : (
        <p className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900">{value}</p>
      )}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`${classes} w-full`}>
        {content}
      </button>
    );
  }
  return <div className={classes}>{content}</div>;
}

export function AlertBanner({
  tone = 'info',
  title,
  message,
  onDismiss,
  action,
}: {
  tone?: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  message: string;
  onDismiss?: () => void;
  action?: ReactNode;
}) {
  const styles = {
    info: 'border-blue-200 bg-blue-50/90 text-blue-900',
    success: 'border-emerald-200 bg-emerald-50/90 text-emerald-900',
    warning: 'border-amber-200 bg-amber-50/90 text-amber-950',
    error: 'border-red-200 bg-red-50/90 text-red-900',
  };
  const Icon =
    tone === 'success' ? CheckCircle2 : tone === 'error' || tone === 'warning' ? AlertCircle : Info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`animate-fade-in flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${styles[tone]}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon size={17} className="mt-0.5 shrink-0" />
        <div className="min-w-0">
          {title && <p className="font-semibold">{title}</p>}
          <p className={title ? 'mt-0.5 text-xs opacity-90' : ''}>{message}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {action}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss message"
            className="rounded-md p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100"
          >
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <div className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-400">
        {icon ?? <Inbox size={20} />}
      </div>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1.5 max-w-md text-xs leading-5 text-slate-500">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function CardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="card p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="skeleton h-10 w-10 rounded-lg" />
              <div className="space-y-2">
                <div className="skeleton h-4 w-48" />
                <div className="skeleton h-3 w-32" />
              </div>
            </div>
            <div className="skeleton h-6 w-20 rounded-full" />
          </div>
          <div className="mt-4 flex gap-3">
            <div className="skeleton h-3 w-24" />
            <div className="skeleton h-3 w-20" />
            <div className="skeleton h-3 w-28" />
          </div>
          <div className="mt-4 flex justify-between border-t border-slate-100 pt-3">
            <div className="skeleton h-3 w-24" />
            <div className="flex gap-2">
              <div className="skeleton h-7 w-16 rounded-lg" />
              <div className="skeleton h-7 w-24 rounded-lg" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function InlineLoading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-8 text-sm text-slate-500">
      <LoaderCircle size={16} className="animate-spin text-blue-600" />
      <span>{label}</span>
    </div>
  );
}

export function Drawer({
  title,
  subtitle,
  eyebrow,
  onClose,
  footer,
  children,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        className={`animate-slide-in-right flex h-full w-full flex-col bg-white shadow-2xl ${
          wide ? 'max-w-3xl' : 'max-w-2xl'
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div className="min-w-0">
            {eyebrow && (
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                {eyebrow}
              </p>
            )}
            <h2 className="mt-1 truncate text-xl font-bold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-0.5 truncate text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="rounded-lg border border-slate-200 p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/90 px-6 py-4">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}

export function CompanyAvatar({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const palette = [
    'bg-blue-100 text-blue-700',
    'bg-indigo-100 text-indigo-700',
    'bg-emerald-100 text-emerald-700',
    'bg-violet-100 text-violet-700',
    'bg-amber-100 text-amber-800',
    'bg-cyan-100 text-cyan-800',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  const color = palette[Math.abs(hash) % palette.length];

  return (
    <div
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg text-xs font-bold tracking-wide ${color}`}
      aria-hidden="true"
    >
      {initials || '?'}
    </div>
  );
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1_000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(iso).toLocaleDateString();
}
