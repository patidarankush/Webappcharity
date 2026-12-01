import React, { useEffect } from 'react';
import { X, Inbox, Archive, Loader2 } from 'lucide-react';
import { DIARY_STATUS } from '../lib/status';
import type { DiaryStatus } from '../lib/data';
import { useSeason } from '../contexts/SeasonContext';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------- Page header ---------- */
export const PageHeader: React.FC<{
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ title, description, actions }) => (
  <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
    <div className="min-w-0">
      <h1 className="text-2xl font-semibold tracking-tight text-secondary-900 sm:text-[1.75rem]">{title}</h1>
      {description && <p className="mt-1 max-w-2xl text-sm text-secondary-500">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

/* ---------- Archived season notice ---------- */
export const ArchivedSeasonNotice: React.FC = () => {
  const { season, seasons, setSeasonId } = useSeason();
  if (season.status !== 'archived') return null;
  const active = seasons.find(s => s.status === 'active');
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm text-accent-ink sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-center gap-2">
        <Archive className="h-4 w-4 shrink-0" />
        {season.name} ({season.year}) is last year's archive and is view-only. New entries and changes go in the current season.
      </span>
      {active && (
        <button className="btn-sm btn bg-white text-accent-ink ring-1 ring-accent/30 hover:bg-white/70" onClick={() => setSeasonId(active.id)}>
          Go to {active.name}
        </button>
      )}
    </div>
  );
};

/* ---------- Metric ---------- */
export const Metric: React.FC<{
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: React.ElementType;
  tone?: 'default' | 'paid' | 'pending' | 'accent';
  className?: string;
}> = ({ label, value, sub, icon: Icon, tone = 'default', className }) => {
  const toneCls = {
    default: 'bg-secondary-100 text-secondary-600',
    paid: 'bg-success-50 text-success-600',
    pending: 'bg-warning-50 text-warning-700',
    accent: 'bg-accent-soft text-accent-ink',
  }[tone];
  return (
    <div className={cx('card p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-secondary-500">{label}</p>
        {Icon && (
          <span className={cx('flex h-8 w-8 items-center justify-center rounded-lg', toneCls)}>
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-secondary-900 tabular">{value}</p>
      {sub && <div className="mt-1 text-xs text-secondary-500">{sub}</div>}
    </div>
  );
};

/* ---------- Status badge ---------- */
export const StatusBadge: React.FC<{ status: DiaryStatus | string }> = ({ status }) => {
  const meta = DIARY_STATUS[(status as DiaryStatus)] ?? DIARY_STATUS.available;
  return (
    <span className={meta.badge} title={meta.hint}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.hex === '#E3E6EF' ? '#9AA1B5' : meta.hex }} />
      {meta.label}
    </span>
  );
};

/* ---------- Progress ---------- */
export const ProgressBar: React.FC<{ value: number; max: number; tone?: 'paid' | 'accent' | 'primary'; className?: string }> = ({
  value, max, tone = 'accent', className,
}) => {
  const p = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const bar = { paid: 'bg-success-500', accent: 'bg-accent', primary: 'bg-primary-700' }[tone];
  return (
    <div className={cx('h-2 w-full overflow-hidden rounded-full bg-secondary-100', className)} role="progressbar" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-[width] duration-500', bar)} style={{ width: `${p}%` }} />
    </div>
  );
};

export interface Segment { key: string; label: string; value: number; color: string; }

export const SegmentBar: React.FC<{ segments: Segment[]; height?: string }> = ({ segments, height = 'h-3' }) => {
  const total = segments.reduce((s, x) => s + x.value, 0);
  return (
    <div className={cx('flex w-full overflow-hidden rounded-full bg-secondary-100', height)}>
      {segments.filter(s => s.value > 0).map(s => (
        <div key={s.key} title={`${s.label}: ${s.value.toLocaleString('en-IN')}`}
          className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(s.value / (total || 1)) * 100}%`, background: s.color }} />
      ))}
    </div>
  );
};

/* ---------- Modal ---------- */
export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}> = ({ open, onClose, title, description, children, footer, size = 'md' }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-primary-900/40 backdrop-blur-[2px]" onClick={onClose} />
      <div className={cx('relative flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-strong sm:rounded-2xl', w)}>
        <div className="flex items-start justify-between gap-4 border-b border-secondary-100 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-secondary-900">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-secondary-500">{description}</p>}
          </div>
          <button className="btn-icon -mr-2" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-secondary-100 px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
};

/* ---------- Empty / loading / error ---------- */
export const EmptyState: React.FC<{ title: string; description?: React.ReactNode; action?: React.ReactNode; icon?: React.ElementType }> = ({
  title, description, action, icon: Icon = Inbox,
}) => (
  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
    <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-secondary-100 text-secondary-400">
      <Icon className="h-5 w-5" />
    </span>
    <p className="font-semibold text-secondary-800">{title}</p>
    {description && <p className="mt-1 max-w-sm text-sm text-secondary-500">{description}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Loader: React.FC<{ label?: string; className?: string }> = ({ label = 'Loading…', className }) => (
  <div className={cx('flex items-center justify-center gap-3 py-16 text-sm text-secondary-500', className)}>
    <Loader2 className="h-5 w-5 animate-spin text-accent" />
    {label}
  </div>
);

export const ErrorState: React.FC<{ error: string; onRetry?: () => void }> = ({ error, onRetry }) => (
  <div className="card border-danger-200 bg-danger-50/50 p-5 text-sm">
    <p className="font-semibold text-danger-700">Couldn't load this data</p>
    <p className="mt-1 text-danger-600">{error}</p>
    {error.toLowerCase().includes('schema') && (
      <p className="mt-2 text-secondary-600">
        If this is Season 2, the database migration may not have been run yet, or <code>season2</code> is not in
        Supabase → Project Settings → Data API → Exposed schemas.
      </p>
    )}
    {onRetry && <button className="btn-secondary btn-sm mt-3" onClick={onRetry}>Try again</button>}
  </div>
);

/* ---------- Search field ---------- */
export const Field: React.FC<{ label: string; htmlFor?: string; help?: React.ReactNode; error?: string; children: React.ReactNode; className?: string }> = ({
  label, htmlFor, help, error, children, className,
}) => (
  <div className={className}>
    <label htmlFor={htmlFor} className="label">{label}</label>
    {children}
    {error ? <p className="mt-1 text-xs font-medium text-danger-600">{error}</p> : help ? <p className="help">{help}</p> : null}
  </div>
);
