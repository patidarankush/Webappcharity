import React, { useEffect, useRef, useState } from 'react';
import { X, Inbox, Archive, Loader2 } from 'lucide-react';
import { DIARY_STATUS } from '../lib/status';
import type { DiaryStatus } from '../lib/data';
import { useSeason } from '../contexts/SeasonContext';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------- Keyboard-aware viewport (phones) ---------- */
/**
 * The part of the screen not covered by the on-screen keyboard.
 * iOS Safari keeps fixed elements under the keyboard, so sheets size themselves to this.
 */
function useVisualViewport(active: boolean) {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) return;
    const update = () => setBox({ height: vv.height, top: vv.offsetTop });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); setBox(null); };
  }, [active]);
  return box;
}

/* ---------- Page header ---------- */
export const PageHeader: React.FC<{
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ title, description, actions }) => (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
    <div className="min-w-0 px-1 sm:px-0">
      <h1 className="text-[1.6rem] font-bold leading-tight tracking-tight text-secondary-900 sm:text-[1.75rem] sm:font-semibold">{title}</h1>
      {description && <p className="mt-1 max-w-2xl text-sm text-secondary-500">{description}</p>}
    </div>
    {actions && (
      // Phones: buttons share the width and wrap onto a second line instead of running off-screen
      <div className="flex flex-wrap items-center gap-2 [&>*]:min-w-[calc(50%-0.25rem)] [&>*]:flex-1 sm:[&>*]:min-w-0 sm:[&>*]:flex-none">
        {actions}
      </div>
    )}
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
    <div className={cx('card p-4 sm:p-5', className)}>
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
  const bodyRef = useRef<HTMLDivElement>(null);
  const vv = useVisualViewport(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    // Lock the page behind the sheet (also stops iOS scrolling the page under it)
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
  }, [open, onClose]);

  // Phones: keep the focused field visible above the keyboard
  useEffect(() => {
    const body = bodyRef.current;
    if (!open || !body) return;
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (!el.matches('input, textarea, select') || window.innerWidth >= 640) return;
      setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 320);
    };
    body.addEventListener('focusin', onFocus);
    return () => body.removeEventListener('focusin', onFocus);
  }, [open]);

  if (!open) return null;
  const w = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  const keyboardOpen = !!vv && vv.height < window.innerHeight - 80;
  return (
    <div
      className="fixed inset-x-0 top-0 z-50 flex h-[100dvh] items-end justify-center sm:items-center sm:p-4"
      style={vv ? { height: vv.height, top: vv.top } : undefined}
      role="dialog" aria-modal="true" aria-label={title}
    >
      <div className="animate-fade absolute inset-0 bg-primary-900/45 backdrop-blur-[2px]" onClick={onClose} />
      <div className={cx(
        'animate-sheet relative flex max-h-[94%] w-full flex-col rounded-t-3xl bg-white shadow-strong sm:max-h-[92vh] sm:rounded-2xl', w,
      )}>
        {/* Grab handle (phones) */}
        <div className="flex justify-center pt-2 sm:hidden" aria-hidden><span className="h-1.5 w-10 rounded-full bg-secondary-200" /></div>
        <div className="flex items-start justify-between gap-4 border-b border-secondary-100 px-5 pb-3 pt-2 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-snug text-secondary-900">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-secondary-500">{description}</p>}
          </div>
          <button className="btn-icon -mr-2 shrink-0" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div ref={bodyRef} className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 sm:py-5">{children}</div>
        {footer && (
          <div className={cx(
            'flex flex-wrap justify-end gap-2 border-t border-secondary-100 px-5 pt-3 sm:flex-nowrap sm:px-6 sm:py-4',
            '[&>*]:flex-1 sm:[&>*]:flex-none',
            // Above the home indicator, unless the keyboard is covering it anyway
            keyboardOpen ? 'pb-3' : 'pb-[max(0.75rem,env(safe-area-inset-bottom))]',
          )}>
            {footer}
          </div>
        )}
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
