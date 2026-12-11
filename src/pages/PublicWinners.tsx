import { ORG_NAME } from '../config/seasons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Trophy } from 'lucide-react';
import confetti from 'canvas-confetti';
import { formatLotteryNumber } from '../lib/supabase';
import { supabase } from '../lib/supabase';
import { useSeason } from '../contexts/SeasonContext';
import { PrizeSummary, fetchAll, formatNumber, getPrizeSummary } from '../lib/data';
import { cx } from '../components/ui';

/**
 * Public live-draw screen (no login). Designed for a projector / large TV.
 * Privacy: only name, lottery number, prize and diary are fetched – never phone or address.
 */

interface PublicWinner {
  id: string;
  lottery_number: number;
  prize_category: string;
  winner_name: string;
  diary_number: number | null;
  registered_at: string;
}

const TRUST_NAME_HI = ORG_NAME;
const PUBLIC_COLUMNS = 'id, lottery_number, prize_category, winner_name, diary_number, registered_at';
const POLL_MS = 60_000;
const RETRY_MS = 10_000;
const RECENT_PAGE_SIZE = 8;
const RECENT_ROTATE_MS = 10_000;
const FRESH_MS = 30_000;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const timeOf = (d: string) =>
  new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/* ---------- confetti (only for a NEW winner) ---------- */
function useCelebration() {
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
      confetti.reset();
    },
    []
  );

  return useCallback(() => {
    if (prefersReducedMotion()) return;
    if (timer.current) clearInterval(timer.current);
    const colors = ['#E8A317', '#F5C55A', '#FFFFFF', '#B9C0E6'];
    const base = { spread: 70, startVelocity: 45, ticks: 220, zIndex: 50, colors, disableForReducedMotion: true };
    confetti({ ...base, particleCount: 90, spread: 100, origin: { x: 0.5, y: 0.35 } });
    const end = Date.now() + 2500;
    timer.current = setInterval(() => {
      if (Date.now() > end) {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        return;
      }
      confetti({ ...base, particleCount: 14, angle: 60, origin: { x: 0, y: 0.7 } });
      confetti({ ...base, particleCount: 14, angle: 120, origin: { x: 1, y: 0.7 } });
    }, 300);
  }, []);
}

/* ---------- page ---------- */
const PublicWinners: React.FC = () => {
  const { db, season, version } = useSeason();

  const [winners, setWinners] = useState<PublicWinner[]>([]);
  const [prizes, setPrizes] = useState<PrizeSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [channelOk, setChannelOk] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  const celebrate = useCelebration();
  const knownIds = useRef<Set<string> | null>(null);
  const loadSeq = useRef(0);
  const loadedRef = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const [w, p] = await Promise.all([
        fetchAll<PublicWinner>((from, to) =>
          db
            .from('lottery_winners')
            .select(PUBLIC_COLUMNS)
            .order('registered_at', { ascending: false })
            .range(from, to)
        ),
        getPrizeSummary(db),
      ]);
      if (seq !== loadSeq.current) return; // a newer load superseded this one

      // Detect a genuinely new winner (not on first load, not on edits/deletes).
      const prev = knownIds.current;
      if (prev) {
        const arrived = w.find(x => !prev.has(x.id));
        if (arrived) {
          setFreshId(arrived.id);
          setPage(0);
          celebrate();
        }
      }
      knownIds.current = new Set(w.map(x => x.id));

      setWinners(w);
      setPrizes(p);
      setFetchFailed(false);
      setLastUpdated(new Date());
      loadedRef.current = true;
      setLoaded(true);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      console.warn('Public winners: refresh failed, will retry', e);
      setFetchFailed(true);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = setTimeout(() => load(), RETRY_MS);
    }
  }, [db, celebrate]);

  // Initial load, realtime subscription and slow fallback poll – per season.
  useEffect(() => {
    knownIds.current = null;
    loadedRef.current = false;
    setLoaded(false);
    setWinners([]);
    setPrizes([]);
    setFreshId(null);
    setPage(0);
    load();

    let hadError = false;
    const channel = supabase
      .channel(`public-winners-${season.schema}`)
      .on('postgres_changes', { event: '*', schema: season.schema, table: 'lottery_winners' }, () => {
        load();
      })
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          setChannelOk(true);
          if (hadError) load(); // catch up on anything missed while disconnected
          hadError = false;
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          hadError = true;
          setChannelOk(false);
        }
      });

    const poll = setInterval(() => load(), POLL_MS);
    const onOnline = () => load();
    const onVisible = () => document.visibilityState === 'visible' && load();
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(poll);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, season.schema, season.id, version]);

  // Clear the "new" highlight after a while.
  useEffect(() => {
    if (!freshId) return;
    const t = setTimeout(() => setFreshId(null), FRESH_MS);
    return () => clearTimeout(t);
  }, [freshId]);

  /* ----- derived ----- */
  const prizeByName = useMemo(() => {
    const m = new Map<string, PrizeSummary>();
    prizes.forEach(p => m.set(p.category_name, p));
    return m;
  }, [prizes]);

  const wonByCategory = useMemo(() => {
    const m = new Map<string, number>();
    winners.forEach(w => m.set(w.prize_category, (m.get(w.prize_category) ?? 0) + 1));
    return m;
  }, [winners]);

  const board = useMemo(
    () =>
      [...prizes]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map(p => ({ ...p, won: Math.min(p.total_quantity, wonByCategory.get(p.category_name) ?? 0) })),
    [prizes, wonByCategory]
  );

  const totalPrizes = board.reduce((s, p) => s + p.total_quantity, 0);
  const totalAwarded = winners.length;
  const latest = winners[0] ?? null;
  const recent = winners.slice(1);
  const pageCount = Math.max(1, Math.ceil(recent.length / RECENT_PAGE_SIZE));
  const safePage = page % pageCount;
  const recentPage = recent.slice(safePage * RECENT_PAGE_SIZE, (safePage + 1) * RECENT_PAGE_SIZE);

  // Page through recent winners automatically.
  useEffect(() => {
    if (pageCount <= 1) return;
    const t = setInterval(() => setPage(p => (p + 1) % pageCount), RECENT_ROTATE_MS);
    return () => clearInterval(t);
  }, [pageCount]);

  const names = (category: string) => {
    const p = prizeByName.get(category);
    return { hi: p?.name_hi || category, en: category, hasHi: !!p?.name_hi, cash: p?.cash_option || null };
  };

  const reconnecting = fetchFailed || !channelOk;

  return (
    <div className="min-h-screen bg-primary-900 text-white antialiased">
      <div
        className="mx-auto flex min-h-screen max-w-[1920px] flex-col px-4 py-5 sm:px-8 lg:px-10 lg:py-6"
        style={{ paddingTop: 'max(1.25rem, env(safe-area-inset-top))', paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      >
        {/* Header */}
        <header className="flex flex-col gap-4 border-b border-white/10 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <p className="font-hindi text-xl font-semibold text-accent sm:text-2xl" lang="hi">
              {TRUST_NAME_HI}
            </p>
            <h1 className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="font-hindi text-4xl font-bold leading-tight sm:text-5xl xl:text-6xl" lang="hi">
                लॉटरी विजेता
              </span>
              <span className="text-xl font-medium text-primary-200 sm:text-2xl">Lucky Draw Winners</span>
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3 lg:justify-end">
            <span className="rounded-full border border-accent/40 bg-accent/10 px-4 py-1.5 text-base font-semibold text-accent">
              {season.name} · {season.year}
            </span>
            <div className="rounded-xl bg-white/5 px-5 py-2 text-right ring-1 ring-white/10">
              <p className="text-3xl font-bold tabular leading-none sm:text-4xl">
                {formatNumber(totalAwarded)}
                <span className="text-xl font-medium text-primary-300"> / {formatNumber(totalPrizes)}</span>
              </p>
              <p className="mt-1 text-sm text-primary-200">
                <span className="font-hindi" lang="hi">पुरस्कार घोषित</span> · prizes awarded
              </p>
            </div>
            <ConnectionPill reconnecting={reconnecting} />
          </div>
        </header>

        {!loaded ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 py-24 text-center">
            <Trophy className="h-14 w-14 text-accent motion-safe:animate-pulse" aria-hidden />
            <p className="font-hindi text-2xl text-primary-100" lang="hi">विजेताओं की जानकारी लोड हो रही है…</p>
            <p className="text-lg text-primary-300">Loading winners…</p>
          </div>
        ) : (
          <main className="mt-6 grid flex-1 grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Left: latest + recent */}
            <section className="flex flex-col gap-6 xl:col-span-5" aria-label="Latest winners">
              {latest ? (
                <LatestWinnerCard
                  key={latest.id}
                  winner={latest}
                  prize={names(latest.prize_category)}
                  fresh={freshId === latest.id}
                />
              ) : (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-primary-800/60 px-8 py-16 text-center">
                  <Trophy className="h-16 w-16 text-accent" aria-hidden />
                  <p className="mt-4 font-hindi text-3xl font-semibold" lang="hi">ड्रा शीघ्र ही प्रारंभ होगा</p>
                  <p className="mt-1 text-xl text-primary-200">The draw will begin shortly</p>
                </div>
              )}

              {recent.length > 0 && (
                <div className="rounded-2xl border border-white/10 bg-primary-800/50">
                  <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
                    <h2 className="text-lg font-semibold">
                      <span className="font-hindi" lang="hi">हाल के विजेता</span>
                      <span className="text-primary-300"> · Recent winners</span>
                    </h2>
                    {pageCount > 1 && (
                      <div className="flex items-center gap-1.5" aria-label={`Page ${safePage + 1} of ${pageCount}`}>
                        {Array.from({ length: Math.min(pageCount, 12) }).map((_, i) => (
                          <span
                            key={i}
                            className={cx('h-2 rounded-full transition-all', i === safePage ? 'w-6 bg-accent' : 'w-2 bg-white/25')}
                          />
                        ))}
                        {pageCount > 12 && <span className="ml-1 text-sm tabular text-primary-300">{safePage + 1}/{pageCount}</span>}
                      </div>
                    )}
                  </div>
                  <ul className="divide-y divide-white/5">
                    {recentPage.map(w => {
                      const n = names(w.prize_category);
                      return (
                        <li key={w.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-4 px-5 py-3">
                          <span className="rounded-lg bg-white/10 px-3 py-1 font-mono text-xl font-bold tabular text-accent">
                            {formatLotteryNumber(w.lottery_number)}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-xl font-semibold">{w.winner_name}</span>
                            <span className="block truncate text-sm text-primary-300">
                              {w.diary_number != null && <>Diary {w.diary_number} · </>}
                              {timeOf(w.registered_at)}
                            </span>
                          </span>
                          <span className="text-right">
                            <span className={cx('block text-lg font-semibold text-accent', n.hasHi && 'font-hindi')} lang={n.hasHi ? 'hi' : undefined}>
                              {n.hi}
                            </span>
                            {n.hasHi && <span className="block text-sm text-primary-300">{n.en}</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>

            {/* Right: prize board */}
            <section className="xl:col-span-7" aria-labelledby="prize-board-heading">
              <h2 id="prize-board-heading" className="mb-3 text-lg font-semibold">
                <span className="font-hindi" lang="hi">पुरस्कार सूची</span>
                <span className="text-primary-300"> · Prize board</span>
              </h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-4">
                {board.map(p => {
                  const done = p.won >= p.total_quantity && p.total_quantity > 0;
                  const pctWon = p.total_quantity > 0 ? (p.won / p.total_quantity) * 100 : 0;
                  return (
                    <div
                      key={p.id}
                      className={cx(
                        'rounded-xl border px-4 py-3 transition-colors',
                        done ? 'border-accent/40 bg-accent/10' : 'border-white/10 bg-primary-800/60'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className={cx('truncate text-lg font-semibold leading-snug', p.name_hi && 'font-hindi')} lang={p.name_hi ? 'hi' : undefined}>
                            {p.name_hi || p.category_name}
                          </p>
                          {p.name_hi && <p className="truncate text-xs text-primary-300">{p.category_name}</p>}
                          {p.cash_option && (
                            <p className="truncate font-hindi text-xs text-primary-300" lang="hi">
                              {p.cash_option}
                            </p>
                          )}
                        </div>
                        {done && <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-accent" aria-label="All awarded" />}
                      </div>
                      <div className="mt-2 flex items-center gap-3">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-accent transition-[width] duration-700 motion-reduce:transition-none"
                            style={{ width: `${pctWon}%` }}
                          />
                        </div>
                        <span className="shrink-0 text-base font-semibold tabular">
                          {p.won}
                          <span className="text-primary-300">/{p.total_quantity}</span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </main>
        )}

        <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-sm text-primary-300">
          <span>
            <span className="font-hindi" lang="hi">कुल विजेता</span> · Total winners:{' '}
            <span className="font-semibold tabular text-white">{formatNumber(totalAwarded)}</span>
          </span>
          {lastUpdated && (
            <span>
              <span className="font-hindi" lang="hi">अंतिम अपडेट</span> · Last updated{' '}
              <span className="tabular">{lastUpdated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
            </span>
          )}
        </footer>
      </div>
    </div>
  );
};

/* ---------- pieces ---------- */

const ConnectionPill: React.FC<{ reconnecting: boolean }> = ({ reconnecting }) => (
  <span
    role="status"
    aria-live="polite"
    className={cx(
      'inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium ring-1',
      reconnecting ? 'bg-warning-500/15 text-warning-200 ring-warning-400/30' : 'bg-success-500/15 text-success-200 ring-success-400/30'
    )}
  >
    <span className={cx('h-2 w-2 rounded-full', reconnecting ? 'bg-warning-400 motion-safe:animate-pulse' : 'bg-success-400')} />
    {reconnecting ? 'Reconnecting…' : 'Live'}
  </span>
);

const LatestWinnerCard: React.FC<{
  winner: PublicWinner;
  prize: { hi: string; en: string; hasHi: boolean; cash: string | null };
  fresh: boolean;
}> = ({ winner, prize, fresh }) => {
  // Mounted with a new key for every new latest winner → animate in once.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(r);
  }, []);

  return (
    <article
      aria-live="polite"
      className={cx(
        'relative overflow-hidden rounded-2xl border-2 bg-primary-800 px-6 py-7 shadow-strong sm:px-8',
        'transition-all duration-700 ease-out motion-reduce:transition-none',
        shown ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-6 scale-[0.97] opacity-0',
        fresh ? 'border-accent ring-4 ring-accent/30' : 'border-accent/50'
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="inline-flex items-center gap-2 rounded-full bg-accent px-4 py-1.5 text-base font-bold text-primary-900">
          <Trophy className="h-5 w-5" aria-hidden />
          <span className="font-hindi" lang="hi">नवीनतम विजेता</span>
          <span className="font-medium">· Latest winner</span>
        </p>
        {fresh && <span className="text-sm font-semibold uppercase tracking-wider text-accent">New</span>}
      </div>

      <div className="mt-6">
        <p className={cx('text-4xl font-bold leading-tight text-accent sm:text-5xl', prize.hasHi && 'font-hindi')} lang={prize.hasHi ? 'hi' : undefined}>
          {prize.hi}
        </p>
        {prize.hasHi && <p className="mt-1 text-xl text-primary-200 sm:text-2xl">{prize.en}</p>}
        {prize.cash && (
          <p className="mt-1 font-hindi text-lg text-primary-300" lang="hi">
            {prize.cash}
          </p>
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-[auto_1fr] sm:items-end">
        <div>
          <p className="text-sm font-medium uppercase tracking-wider text-primary-300">
            <span className="font-hindi normal-case" lang="hi">लॉटरी नंबर</span> · Lottery no.
          </p>
          <p className="font-mono text-6xl font-bold tabular tracking-wider sm:text-7xl">
            {formatLotteryNumber(winner.lottery_number)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium uppercase tracking-wider text-primary-300">
            <span className="font-hindi normal-case" lang="hi">विजेता</span> · Winner
          </p>
          <p className="break-words text-3xl font-semibold leading-tight sm:text-4xl">{winner.winner_name}</p>
          {winner.diary_number != null && (
            <p className="mt-1 text-lg text-primary-200">
              <span className="font-hindi" lang="hi">डायरी</span> · Diary {winner.diary_number}
            </p>
          )}
        </div>
      </div>
    </article>
  );
};

export default PublicWinners;
