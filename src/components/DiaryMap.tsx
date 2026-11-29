import React, { useMemo, useState } from 'react';
import type { DiaryOverview, DiaryStatus } from '../lib/data';
import { DIARY_STATUS } from '../lib/status';
import { cx } from './ui';

const ORDER: DiaryStatus[] = ['available', 'allotted', 'fully_sold', 'paid', 'returned'];

/**
 * Every diary of the season as one small cell, coloured by status.
 * Hover shows the diary, click opens it. Legend items filter the map.
 */
const DiaryMap: React.FC<{
  diaries: DiaryOverview[];
  onSelect: (d: DiaryOverview) => void;
}> = ({ diaries, onSelect }) => {
  const [focus, setFocus] = useState<DiaryStatus | null>(null);
  const [hover, setHover] = useState<DiaryOverview | null>(null);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    diaries.forEach(d => (c[d.status] = (c[d.status] ?? 0) + 1));
    return c;
  }, [diaries]);

  const byNumber = useMemo(() => new Map(diaries.map(d => [d.diary_number, d])), [diaries]);

  const fromEvent = (e: React.SyntheticEvent) => {
    const n = Number((e.target as HTMLElement).dataset.n);
    return n ? byNumber.get(n) ?? null : null;
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter diaries by status">
        {ORDER.map(s => {
          const meta = DIARY_STATUS[s];
          const active = focus === s;
          return (
            <button
              key={s}
              onClick={() => setFocus(active ? null : s)}
              aria-pressed={active}
              className={cx(
                'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                active ? 'border-secondary-800 bg-secondary-800 text-white' : 'border-secondary-200 bg-white text-secondary-600 hover:border-secondary-300'
              )}
            >
              <span className="h-2.5 w-2.5 rounded-[3px] ring-1 ring-black/5" style={{ background: meta.hex }} />
              {meta.label}
              <span className={cx('tabular', active ? 'text-white/70' : 'text-secondary-400')}>{(counts[s] ?? 0).toLocaleString('en-IN')}</span>
            </button>
          );
        })}
        <span className="ml-auto hidden text-xs text-secondary-500 md:block">
          {hover
            ? `Diary ${hover.diary_number} · ${DIARY_STATUS[hover.status].label}${hover.issuer_name ? ` · ${hover.issuer_name}` : ''} · ${hover.tickets_sold}/${hover.total_tickets} tickets recorded`
            : 'Hover a cell to see the diary, click to open it'}
        </span>
      </div>

      <div
        className="mt-4 grid gap-[3px]"
        style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(11px, 1fr))' }}
        onMouseOver={e => setHover(fromEvent(e))}
        onMouseLeave={() => setHover(null)}
        onClick={e => { const d = fromEvent(e); if (d) onSelect(d); }}
      >
        {diaries.map(d => {
          const dim = focus && d.status !== focus;
          return (
            <span
              key={d.diary_number}
              data-n={d.diary_number}
              title={`Diary ${d.diary_number}: ${DIARY_STATUS[d.status].label}`}
              className={cx('aspect-square cursor-pointer rounded-[2px] transition-opacity hover:ring-2 hover:ring-primary-800', dim && 'opacity-15')}
              style={{ background: DIARY_STATUS[d.status].hex }}
            />
          );
        })}
      </div>
    </div>
  );
};

export default DiaryMap;
