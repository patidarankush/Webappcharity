import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ticket, BookOpen, Trophy, Wallet, RefreshCw, SearchCheck, Plus, Download, Phone } from 'lucide-react';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { useSeason } from '../contexts/SeasonContext';
import {
  DiaryOverview, IssuerSummary, SeasonStats, errorMessage, formatINR, formatINRShort, formatNumber, formatDate,
  getDiaryOverview, getIssuerSummary, getSeasonStats, pct,
} from '../lib/data';
import { getMissingTickets, MissingTicketsResult, formatLotteryNumber } from '../lib/supabase';
import {
  PageHeader, ProgressBar, SegmentBar, Modal, Loader, ErrorState, StatusBadge, EmptyState, cx,
} from '../components/ui';
import DiaryMap from '../components/DiaryMap';

type IssuerSort = 'pending' | 'collected';

const Dashboard: React.FC = () => {
  // The dashboard always reports on the current season, whatever season is selected elsewhere.
  const { activeDb: db, activeSeason: season, version } = useSeason();
  const [stats, setStats] = useState<SeasonStats | null>(null);
  const [diaries, setDiaries] = useState<DiaryOverview[]>([]);
  const [issuers, setIssuers] = useState<IssuerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [issuerSort, setIssuerSort] = useState<IssuerSort>('pending');
  const [selected, setSelected] = useState<DiaryOverview | null>(null);
  const [missing, setMissing] = useState<MissingTicketsResult | null>(null);
  const [checkingMissing, setCheckingMissing] = useState(false);

  const load = useCallback(async (initial = false) => {
    initial ? setLoading(true) : setRefreshing(true);
    setError(null);
    try {
      const [s, d, i] = await Promise.all([getSeasonStats(db), getDiaryOverview(db), getIssuerSummary(db)]);
      setStats(s); setDiaries(d); setIssuers(i); setLoadedAt(new Date());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, [db]);

  useEffect(() => { load(true); }, [load, version]);

  const topIssuers = useMemo(() => {
    const key = issuerSort === 'pending' ? 'amount_pending' : 'amount_collected';
    return [...issuers].filter(i => i[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 8);
  }, [issuers, issuerSort]);

  const checkMissing = async () => {
    setCheckingMissing(true);
    try {
      setMissing(await getMissingTickets(db));
    } catch (e) {
      toast.error(`Could not check tickets: ${errorMessage(e)}`);
    } finally {
      setCheckingMissing(false);
    }
  };

  const exportMissing = () => {
    if (!missing) return;
    const wb = XLSX.utils.book_new();
    const summary = [
      [`Unrecorded tickets – ${season.name} (${season.year})`],
      ['Generated', new Date().toLocaleString('en-IN')],
      ['Tickets without buyer details', missing.total_missing],
      ['Diaries affected', missing.grouped_by_diary.length],
      [],
      ['Diary', 'Count', 'Ticket numbers'],
      ...missing.grouped_by_diary.map(g => [g.diary_number, g.missing_count, g.missing_numbers.map(formatLotteryNumber).join(', ')]),
    ];
    const s1 = XLSX.utils.aoa_to_sheet(summary);
    s1['!cols'] = [{ wch: 10 }, { wch: 8 }, { wch: 110 }];
    XLSX.utils.book_append_sheet(wb, s1, 'By diary');
    const s2 = XLSX.utils.aoa_to_sheet([['Ticket', 'Diary'], ...missing.missing_tickets.map(t => [formatLotteryNumber(t.lottery_number), t.diary_number])]);
    XLSX.utils.book_append_sheet(wb, s2, 'All tickets');
    XLSX.writeFile(wb, `${season.id}-unrecorded-tickets-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (loading) return <Loader label={`Loading ${season.name}…`} />;
  if (error || !stats) return <ErrorState error={error ?? 'No data'} onRetry={() => load(true)} />;

  const notAllottedValue = Math.max(0, stats.total_potential - stats.amount_collected - stats.amount_pending);
  const dueFromIssuers = stats.amount_collected + stats.amount_pending;
  const collectionRate = pct(stats.amount_collected, dueFromIssuers);
  const diariesOut = stats.diaries_allotted + stats.diaries_fully_sold;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${season.name} overview`}
        description={
          <>Lottery {season.year} · {formatNumber(stats.total_diaries)} diaries, {formatNumber(stats.total_tickets)} tickets
            {loadedAt && <> · updated {loadedAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</>}</>
        }
        actions={
          <>
            <button className="btn-ghost btn-md" onClick={() => load()} disabled={refreshing} aria-label="Refresh">
              <RefreshCw className={cx('h-4 w-4', refreshing && 'animate-spin')} /> Refresh
            </button>
            <button className="btn-secondary btn-md" onClick={checkMissing} disabled={checkingMissing}>
              <SearchCheck className="h-4 w-4" /> {checkingMissing ? 'Checking…' : 'Unrecorded tickets'}
            </button>
            <Link to="/tickets" className="btn-primary btn-md"><Plus className="h-4 w-4" /> Record a sale</Link>
          </>
        }
      />

      {/* Money: where the season's rupees are */}
      <section className="card overflow-hidden">
        <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.4fr_1fr] lg:gap-10">
          <div>
            <p className="text-sm font-medium text-secondary-500">Collected from issuers</p>
            <p className="mt-1 text-4xl font-semibold tracking-tight text-secondary-900 tabular sm:text-5xl">{formatINR(stats.amount_collected)}</p>
            <p className="mt-2 text-sm text-secondary-500">
              <span className="font-semibold text-secondary-800">{collectionRate.toFixed(1)}%</span> of the {formatINRShort(dueFromIssuers)} due on diaries handed out ·{' '}
              season potential {formatINRShort(stats.total_potential)}
            </p>
            <SegmentBar
              height="h-4"
              segments={[
                { key: 'paid', label: 'Collected', value: stats.amount_collected, color: '#1F8A5B' },
                { key: 'pending', label: 'Pending with issuers', value: stats.amount_pending, color: '#F2B33D' },
                { key: 'open', label: 'Not allotted yet', value: notAllottedValue, color: '#E3E6EF' },
              ]}
            />
            <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
              {[
                { label: 'Collected', value: stats.amount_collected, sub: `${formatNumber(stats.diaries_paid)} diaries paid`, color: '#1F8A5B' },
                { label: 'Pending with issuers', value: stats.amount_pending, sub: `${formatNumber(diariesOut)} diaries out`, color: '#F2B33D' },
                { label: 'Not allotted yet', value: notAllottedValue, sub: `${formatNumber(stats.diaries_available + stats.diaries_returned)} diaries with the trust`, color: '#C6CBDA' },
              ].map(x => (
                <div key={x.label} className="flex gap-2.5">
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: x.color }} />
                  <div>
                    <dt className="text-secondary-500">{x.label}</dt>
                    <dd className="font-semibold text-secondary-900 tabular">{formatINR(x.value)}</dd>
                    <dd className="text-xs text-secondary-500">{x.sub}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </div>

          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-secondary-200 ring-1 ring-secondary-200">
            {[
              { label: 'Tickets recorded', value: formatNumber(stats.tickets_sold), sub: `of ${formatNumber(stats.total_tickets)}`, p: pct(stats.tickets_sold, stats.total_tickets), icon: Ticket },
              { label: 'Diaries paid', value: formatNumber(stats.diaries_paid), sub: `of ${formatNumber(stats.total_diaries)}`, p: pct(stats.diaries_paid, stats.total_diaries), icon: Wallet },
              { label: 'Diaries with issuers', value: formatNumber(diariesOut), sub: `${formatNumber(stats.total_issuers)} issuers`, p: pct(diariesOut, stats.total_diaries), icon: BookOpen },
              { label: 'Prizes awarded', value: formatNumber(stats.winners_declared), sub: `of ${formatNumber(stats.total_prizes)}`, p: pct(stats.winners_declared, stats.total_prizes), icon: Trophy },
            ].map(m => (
              <div key={m.label} className="bg-white p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-secondary-500">
                  <m.icon className="h-3.5 w-3.5" /> {m.label}
                </div>
                <p className="mt-1.5 text-xl font-semibold text-secondary-900 tabular">{m.value}</p>
                <p className="text-xs text-secondary-500">{m.sub}</p>
                <ProgressBar value={m.p} max={100} className="mt-2 h-1.5" tone="primary" />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Diary map */}
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">All {formatNumber(stats.total_diaries)} diaries</h2>
          <p className="card-subtitle">Each square is one diary, in number order. Click a status to highlight it.</p>
        </div>
        <div className="card-content">
          <DiaryMap diaries={diaries} onSelect={setSelected} />
        </div>
      </section>

      {/* Issuers */}
      <section className="card">
        <div className="flex flex-col gap-3 px-5 pt-5 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="card-title">Issuers</h2>
            <p className="card-subtitle">
              {issuerSort === 'pending' ? 'Who still holds the most money for the trust' : 'Who has paid in the most'}
            </p>
          </div>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={issuerSort === 'pending'} className={cx('tab', issuerSort === 'pending' && 'tab-active')} onClick={() => setIssuerSort('pending')}>Most pending</button>
            <button role="tab" aria-selected={issuerSort === 'collected'} className={cx('tab', issuerSort === 'collected' && 'tab-active')} onClick={() => setIssuerSort('collected')}>Most collected</button>
          </div>
        </div>
        {topIssuers.length === 0 ? (
          <EmptyState title="No issuer activity yet" description="Allot diaries to issuers to see who to follow up with." action={<Link to="/diaries" className="btn-secondary btn-sm">Go to diaries</Link>} />
        ) : (
          <>
          {/* Phones: one card per issuer */}
          <ul className="divide-y divide-secondary-100 border-t border-secondary-100 sm:hidden">
            {topIssuers.map(i => (
              <li key={i.issuer_id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-medium leading-snug text-secondary-900">{i.issuer_name}</p>
                    <a href={`tel:${i.contact_number}`} className="mt-0.5 inline-flex items-center gap-1 py-0.5 text-xs text-primary-600">
                      <Phone className="h-3 w-3" /> {i.contact_number}
                    </a>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cx('font-semibold tabular', i.amount_pending > 0 ? 'text-warning-700' : 'text-secondary-400')}>{formatINR(i.amount_pending)}</p>
                    <p className="text-xs text-secondary-500">pending</p>
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <ProgressBar value={i.collection_pct} max={100} tone="paid" className="h-1.5" />
                  <span className="shrink-0 text-xs text-secondary-500 tabular">{Math.round(i.collection_pct)}% paid</span>
                </div>
                <p className="mt-1 text-xs text-secondary-500 tabular">
                  {i.diaries_held} diaries · {i.diaries_paid} paid · {formatINR(i.amount_collected)} collected
                </p>
              </li>
            ))}
          </ul>
          <div className="table-wrap hidden sm:block">
            <table className="table">
              <thead className="table-header">
                <tr>
                  <th className="table-header-cell">Issuer</th>
                  <th className="table-header-cell num">Diaries</th>
                  <th className="table-header-cell num">Paid</th>
                  <th className="table-header-cell num">Collected</th>
                  <th className="table-header-cell num">Pending</th>
                  <th className="table-header-cell w-40">Paid share</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {topIssuers.map(i => (
                  <tr key={i.issuer_id} className="table-row">
                    <td className="table-cell">
                      <p className="font-medium text-secondary-900">{i.issuer_name}</p>
                      <a href={`tel:${i.contact_number}`} className="inline-flex items-center gap-1 text-xs text-secondary-500 hover:text-secondary-800">
                        <Phone className="h-3 w-3" /> {i.contact_number}
                      </a>
                    </td>
                    <td className="table-cell num">{i.diaries_held}</td>
                    <td className="table-cell num">{i.diaries_paid}</td>
                    <td className="table-cell num">{formatINR(i.amount_collected)}</td>
                    <td className={cx('table-cell num font-semibold', i.amount_pending > 0 ? 'text-warning-700' : 'text-secondary-400')}>{formatINR(i.amount_pending)}</td>
                    <td className="table-cell">
                      <div className="flex items-center gap-2">
                        <ProgressBar value={i.collection_pct} max={100} tone="paid" className="h-1.5" />
                        <span className="w-10 text-right text-xs text-secondary-500 tabular">{Math.round(i.collection_pct)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
        <div className="border-t border-secondary-100 px-5 py-3 text-right">
          <Link to="/diaries" className="text-sm font-medium text-primary-600 hover:text-primary-800">See all {formatNumber(issuers.length)} issuers</Link>
        </div>
      </section>

      {/* Diary detail */}
      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected ? `Diary ${selected.diary_number}` : ''}
        description={selected ? `Tickets ${formatLotteryNumber(selected.ticket_start_range)} – ${formatLotteryNumber(selected.ticket_end_range)}` : undefined}
        footer={<Link to="/diaries" className="btn-primary btn-md">Manage diaries</Link>}>
        {selected && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
            <div><dt className="text-secondary-500">Status</dt><dd className="mt-1"><StatusBadge status={selected.status} /></dd></div>
            <div><dt className="text-secondary-500">Value</dt><dd className="mt-1 font-semibold tabular">{formatINR(selected.expected_amount)}</dd></div>
            <div><dt className="text-secondary-500">Issuer</dt><dd className="mt-1 font-medium">{selected.issuer_name ?? 'Not allotted'}</dd>
              {selected.issuer_contact && <dd className="text-xs text-secondary-500">{selected.issuer_contact}</dd>}</div>
            <div><dt className="text-secondary-500">Allotted on</dt><dd className="mt-1">{formatDate(selected.allotment_date)}</dd></div>
            <div className="col-span-2">
              <dt className="text-secondary-500">Tickets recorded</dt>
              <dd className="mt-1 flex items-center gap-3">
                <ProgressBar value={selected.tickets_sold} max={selected.total_tickets} tone="paid" />
                <span className="shrink-0 tabular">{selected.tickets_sold} / {selected.total_tickets}</span>
              </dd>
            </div>
            {selected.notes && <div className="col-span-2"><dt className="text-secondary-500">Notes</dt><dd className="mt-1 text-secondary-700">{selected.notes}</dd></div>}
          </dl>
        )}
      </Modal>

      {/* Unrecorded tickets */}
      <Modal open={!!missing} onClose={() => setMissing(null)} size="lg" title="Unrecorded tickets"
        description={missing ? `${formatNumber(missing.total_missing)} tickets in ${formatNumber(missing.grouped_by_diary.length)} diaries have no buyer details yet` : undefined}
        footer={missing && missing.total_missing > 0 ? <button className="btn-primary btn-md" onClick={exportMissing}><Download className="h-4 w-4" /> Download Excel</button> : undefined}>
        {missing && (missing.total_missing === 0 ? (
          <EmptyState title="Every ticket is recorded" description={`All ${formatNumber(season.totalTickets)} tickets have buyer details.`} />
        ) : (
          <ul className="divide-y divide-secondary-100">
            {missing.grouped_by_diary.slice(0, 300).map(g => (
              <li key={g.diary_number} className="flex gap-4 py-2.5 text-sm">
                <span className="w-24 shrink-0 font-semibold text-secondary-900">Diary {g.diary_number}</span>
                <span className="w-16 shrink-0 text-secondary-500 tabular">{g.missing_count} tickets</span>
                <span className="min-w-0 flex-1 break-words text-xs leading-5 text-secondary-600 tabular">{g.missing_numbers.map(formatLotteryNumber).join(', ')}</span>
              </li>
            ))}
            {missing.grouped_by_diary.length > 300 && (
              <li className="py-3 text-center text-sm text-secondary-500">Showing the first 300 diaries. Download Excel for the full list.</li>
            )}
          </ul>
        ))}
      </Modal>
    </div>
  );
};

export default Dashboard;
