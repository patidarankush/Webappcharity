import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Edit,
  ListOrdered,
  Plus,
  Search,
  Trash2,
  Trophy,
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { LotteryWinner, formatLotteryNumber, getDiaryFromLotteryNumber } from '../lib/supabase';
import { useSeason } from '../contexts/SeasonContext';
import { PrizeSummary, errorMessage, fetchAll, formatNumber, getPrizeSummary } from '../lib/data';
import {
  EmptyState,
  ErrorState,
  Field,
  Loader,
  Modal,
  PageHeader,
  ProgressBar,
  cx,
} from '../components/ui';

/* ---------- helpers ---------- */

interface SoldTicket {
  id: string;
  lottery_number: number;
  purchaser_name: string | null;
  purchaser_contact: string | null;
  purchaser_address: string | null;
}

type LookupState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'already-won'; winner: LotteryWinner }
  | { kind: 'unsold' }
  | { kind: 'sold'; ticket: SoldTicket }
  | { kind: 'error'; message: string };

const formatDateTime = (d: string | null | undefined) =>
  d
    ? new Date(d).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

const isBlank = (v: string | null | undefined) => !v || v.trim().length === 0;

/* ---------- page ---------- */

const Winners: React.FC = () => {
  const { db, season, version, canEdit } = useSeason();

  const [winners, setWinners] = useState<LotteryWinner[]>([]);
  const [prizes, setPrizes] = useState<PrizeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  const [registerOpen, setRegisterOpen] = useState(false);
  const [editingWinner, setEditingWinner] = useState<LotteryWinner | null>(null);
  const [deletingWinner, setDeletingWinner] = useState<LotteryWinner | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [prizesOpen, setPrizesOpen] = useState(false);

  const load = useCallback(
    async (showSpinner = false) => {
      try {
        if (showSpinner) setLoading(true);
        setLoadError(null);
        const [w, p] = await Promise.all([
          fetchAll<LotteryWinner>((from, to) =>
            db
              .from('lottery_winners')
              .select('*')
              .order('registered_at', { ascending: false })
              .range(from, to)
          ),
          getPrizeSummary(db),
        ]);
        setWinners(w);
        setPrizes(p);
      } catch (e) {
        console.error('Error loading winners:', e);
        setLoadError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [db]
  );

  useEffect(() => {
    setRegisterOpen(false);
    setEditingWinner(null);
    setDeletingWinner(null);
    setPrizesOpen(false);
    setSelectedCategory('all');
    setSearchTerm('');
    load(true);
  }, [load, version, season.id]);

  /* ----- derived ----- */
  const prizeByName = useMemo(() => {
    const m = new Map<string, PrizeSummary>();
    prizes.forEach(p => m.set(p.category_name, p));
    return m;
  }, [prizes]);

  // Count from the loaded winners so the board updates immediately after a change.
  const wonByCategory = useMemo(() => {
    const m = new Map<string, number>();
    winners.forEach(w => m.set(w.prize_category, (m.get(w.prize_category) ?? 0) + 1));
    return m;
  }, [winners]);

  const board = useMemo(
    () =>
      [...prizes]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map(p => {
          const won = wonByCategory.get(p.category_name) ?? 0;
          return { ...p, won, left: Math.max(0, p.total_quantity - won) };
        }),
    [prizes, wonByCategory]
  );

  const totalPrizes = board.reduce((s, p) => s + p.total_quantity, 0);
  const totalAwarded = winners.length;

  const hindiName = useCallback(
    (category: string) => prizeByName.get(category)?.name_hi || null,
    [prizeByName]
  );

  const filteredWinners = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return winners.filter(w => {
      if (selectedCategory !== 'all' && w.prize_category !== selectedCategory) return false;
      if (!q) return true;
      return (
        formatLotteryNumber(w.lottery_number).includes(q) ||
        String(w.lottery_number).includes(q) ||
        w.winner_name.toLowerCase().includes(q) ||
        (w.winner_contact ?? '').includes(q) ||
        w.prize_category.toLowerCase().includes(q) ||
        (hindiName(w.prize_category) ?? '').includes(q) ||
        (w.diary_number != null && String(w.diary_number) === q)
      );
    });
  }, [winners, searchTerm, selectedCategory, hindiName]);

  /* ----- actions ----- */
  const exportXlsx = () => {
    if (filteredWinners.length === 0) {
      toast.error('No winners to export');
      return;
    }
    const rows = filteredWinners.map(w => ({
      'Lottery No.': formatLotteryNumber(w.lottery_number),
      'Winner Name': w.winner_name,
      Contact: w.winner_contact,
      Address: w.winner_address ?? '',
      Prize: w.prize_category,
      'Prize (Hindi)': hindiName(w.prize_category) ?? '',
      'Diary No.': w.diary_number ?? '',
      'Registered At': formatDateTime(w.registered_at),
      Notes: w.notes ?? '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 11 }, { wch: 26 }, { wch: 14 }, { wch: 36 }, { wch: 22 }, { wch: 22 }, { wch: 9 }, { wch: 22 }, { wch: 30 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Winners');
    const stamp = new Date().toISOString().slice(0, 10);
    const slug = `${season.name}-${season.year}`.replace(/\s+/g, '-').toLowerCase();
    XLSX.writeFile(wb, `winners-${slug}-${stamp}.xlsx`);
  };

  const confirmDelete = async () => {
    if (!deletingWinner) return;
    try {
      setDeleting(true);
      const { error } = await db.from('lottery_winners').delete().eq('id', deletingWinner.id);
      if (error) throw error;
      toast.success(`Winner entry for ${formatLotteryNumber(deletingWinner.lottery_number)} deleted`);
      setDeletingWinner(null);
      load();
    } catch (e) {
      console.error('Error deleting winner:', e);
      toast.error(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  /* ----- render ----- */
  if (loading) return <Loader label="Loading winners…" />;

  return (
    <div className="space-y-6">

      <PageHeader
        title="Winners"
        description={
          <>
            <span className="font-semibold text-secondary-800 tabular">{formatNumber(totalAwarded)}</span> of{' '}
            <span className="tabular">{formatNumber(totalPrizes)}</span> prizes awarded · {season.name} ({season.year})
          </>
        }
        actions={
          <>
            <button className="btn-secondary btn-md" onClick={exportXlsx} disabled={winners.length === 0}>
              <Download className="mr-2 h-4 w-4" />
              Export
            </button>
            {canEdit && (
              <button className="btn-secondary btn-md" onClick={() => setPrizesOpen(true)} disabled={!!loadError}>
                <ListOrdered className="mr-2 h-4 w-4" />
                Manage prizes
              </button>
            )}
            {canEdit && (
              <button
                className="btn-primary btn-md"
                onClick={() => setRegisterOpen(true)}
                disabled={!!loadError || board.length === 0}
                title={board.length === 0 ? 'Add prizes before registering winners' : undefined}
              >
                <Plus className="mr-2 h-4 w-4" />
                Register winner
              </button>
            )}
          </>
        }
      />

      {loadError && <ErrorState error={loadError} onRetry={() => load(true)} />}

      {!loadError && (
        <>
          {/* Overall progress */}
          <div className="card p-5">
            <div className="mb-2 flex items-baseline justify-between gap-4 text-sm">
              <span className="font-medium text-secondary-700">Draw progress</span>
              <span className="tabular text-secondary-500">
                {formatNumber(totalAwarded)} / {formatNumber(totalPrizes)} ·{' '}
                {formatNumber(Math.max(0, totalPrizes - totalAwarded))} remaining
              </span>
            </div>
            <ProgressBar value={totalAwarded} max={totalPrizes} tone="accent" className="h-3" />
          </div>

          {/* Prize board */}
          <section aria-labelledby="prize-board-title" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 id="prize-board-title" className="text-base font-semibold text-secondary-900">
                Prize board
              </h2>
              {selectedCategory !== 'all' && (
                <button className="btn-ghost btn-sm" onClick={() => setSelectedCategory('all')}>
                  Show all prizes
                </button>
              )}
            </div>
            {board.length === 0 ? (
              <div className="card">
                <EmptyState
                  icon={Trophy}
                  title={`No prizes set for ${season.name}`}
                  description={
                    canEdit
                      ? 'Winners can only be registered against a prize. Add the prizes from this season’s coupon to begin.'
                      : 'No prizes were set up for this season.'
                  }
                  action={
                    canEdit ? (
                      <button className="btn-primary btn-md" onClick={() => setPrizesOpen(true)}>
                        <Plus className="mr-2 h-4 w-4" /> Add prizes
                      </button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {board.map(p => {
                  const complete = p.left === 0;
                  const active = selectedCategory === p.category_name;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedCategory(active ? 'all' : p.category_name)}
                      aria-pressed={active}
                      className={cx(
                        'card p-4 text-left transition-colors hover:border-secondary-300',
                        complete && 'bg-secondary-50',
                        active && 'border-accent ring-2 ring-accent/30'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className={cx('truncate font-semibold', complete ? 'text-secondary-500' : 'text-secondary-900')}>
                            {p.category_name}
                          </p>
                          {p.name_hi && (
                            <p className="truncate font-hindi text-sm text-secondary-500" lang="hi">
                              {p.name_hi}
                            </p>
                          )}
                          <p className="truncate font-hindi text-xs text-secondary-400" lang="hi">
                            {formatNumber(p.total_quantity)} नग
                            {p.cash_option ? ` · ${p.cash_option}` : ''}
                          </p>
                        </div>
                        {complete ? (
                          <span className="badge-success shrink-0">
                            <CheckCircle2 className="h-3 w-3" /> Done
                          </span>
                        ) : (
                          <span className="badge-neutral shrink-0 tabular">{p.left} left</span>
                        )}
                      </div>
                      <div className="mt-3 flex items-center gap-3">
                        <ProgressBar value={p.won} max={p.total_quantity} tone={complete ? 'paid' : 'accent'} />
                        <span className="shrink-0 text-xs tabular text-secondary-500">
                          {p.won}/{p.total_quantity}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Winners table */}
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Registered winners</h2>
              <p className="card-subtitle">
                {filteredWinners.length === winners.length
                  ? `${formatNumber(winners.length)} entries`
                  : `${formatNumber(filteredWinners.length)} of ${formatNumber(winners.length)} entries`}
              </p>
            </div>
            <div className="flex flex-col gap-3 px-5 pb-4 md:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-400" />
                <input
                  type="search"
                  placeholder="Search lottery no., name, phone, prize or diary…"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="input pl-10"
                  aria-label="Search winners"
                />
              </div>
              <select
                value={selectedCategory}
                onChange={e => setSelectedCategory(e.target.value)}
                className="input md:w-72"
                aria-label="Filter by prize"
              >
                <option value="all">All prizes</option>
                {board.map(p => (
                  <option key={p.id} value={p.category_name}>
                    {p.category_name} ({p.won}/{p.total_quantity})
                  </option>
                ))}
              </select>
            </div>

            {filteredWinners.length === 0 ? (
              <EmptyState
                icon={Trophy}
                title={winners.length === 0 ? 'No winners registered yet' : 'No winners match your filters'}
                description={
                  winners.length === 0
                    ? canEdit
                      ? 'Register the first winner when the draw begins.'
                      : 'No winners were recorded for this season.'
                    : 'Try a different search or prize filter.'
                }
                action={
                  winners.length === 0 && canEdit ? (
                    <button className="btn-primary btn-md" onClick={() => setRegisterOpen(true)}>
                      <Plus className="mr-2 h-4 w-4" /> Register winner
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <>
              {/* Phones: one card per winner */}
              <ul className="divide-y divide-secondary-100 border-t border-secondary-100 sm:hidden">
                {filteredWinners.map(w => {
                  const hi = hindiName(w.prize_category);
                  return (
                    <li key={w.id} className="flex items-start gap-2 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-base font-semibold tracking-wider text-secondary-900 tabular">
                            {formatLotteryNumber(w.lottery_number)}
                          </span>
                          <span className="text-xs text-secondary-500 tabular">Diary {w.diary_number ?? '—'}</span>
                        </div>
                        <p className="mt-0.5 break-words font-medium leading-snug text-secondary-900">{w.winner_name}</p>
                        <p className="text-xs text-secondary-500 tabular">{w.winner_contact}</p>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="badge-info max-w-full whitespace-normal">
                            <Trophy className="h-3 w-3 shrink-0" />
                            <span className="break-words">{w.prize_category}</span>
                          </span>
                          {hi && <span className="font-hindi text-xs text-secondary-500" lang="hi">{hi}</span>}
                        </p>
                        <p className="mt-1 text-xs text-secondary-400">{formatDateTime(w.registered_at)}</p>
                      </div>
                      {canEdit && (
                        <div className="-mr-2 flex shrink-0 flex-col">
                          <button className="btn-icon" onClick={() => setEditingWinner(w)} aria-label={`Edit winner ${formatLotteryNumber(w.lottery_number)}`}>
                            <Edit className="h-4 w-4" />
                          </button>
                          <button className="btn-icon hover:bg-danger-50 hover:text-danger-600" onClick={() => setDeletingWinner(w)} aria-label={`Delete winner ${formatLotteryNumber(w.lottery_number)}`}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="table-wrap hidden border-t border-secondary-100 sm:block">
                <table className="table">
                  <thead className="table-header">
                    <tr>
                      <th className="table-header-cell">Lottery no.</th>
                      <th className="table-header-cell">Winner</th>
                      <th className="table-header-cell">Prize</th>
                      <th className="table-header-cell num">Diary</th>
                      <th className="table-header-cell">Registered at</th>
                      {canEdit && (
                        <th className="table-header-cell">
                          <span className="sr-only">Actions</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="table-body">
                    {filteredWinners.map(w => {
                      const hi = hindiName(w.prize_category);
                      return (
                        <tr key={w.id} className="table-row">
                          <td className="table-cell font-mono font-semibold text-secondary-900 tabular">
                            {formatLotteryNumber(w.lottery_number)}
                          </td>
                          <td className="table-cell">
                            <p className="font-medium text-secondary-900">{w.winner_name}</p>
                            <p className="text-xs tabular text-secondary-500">{w.winner_contact}</p>
                          </td>
                          <td className="table-cell">
                            <p className="font-medium text-secondary-800">{w.prize_category}</p>
                            {hi && (
                              <p className="font-hindi text-xs text-secondary-500" lang="hi">
                                {hi}
                              </p>
                            )}
                          </td>
                          <td className="table-cell num">{w.diary_number ?? '—'}</td>
                          <td className="table-cell whitespace-nowrap text-secondary-500">
                            {formatDateTime(w.registered_at)}
                          </td>
                          {canEdit && (
                          <td className="table-cell">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                className="btn-icon"
                                onClick={() => setEditingWinner(w)}
                                aria-label={`Edit winner ${formatLotteryNumber(w.lottery_number)}`}
                                title="Edit"
                              >
                                <Edit className="h-4 w-4" />
                              </button>
                              <button
                                className="btn-icon hover:bg-danger-50 hover:text-danger-600"
                                onClick={() => setDeletingWinner(w)}
                                aria-label={`Delete winner ${formatLotteryNumber(w.lottery_number)}`}
                                title="Delete"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        </>
      )}

      {canEdit && registerOpen && (
        <RegisterWinnerModal
          board={board}
          winners={winners}
          onClose={() => setRegisterOpen(false)}
          onSaved={() => load()}
        />
      )}

      {canEdit && prizesOpen && (
        <PrizeManagerModal board={board} onClose={() => setPrizesOpen(false)} onChanged={() => load()} />
      )}

      {canEdit && editingWinner && (
        <EditWinnerModal
          winner={editingWinner}
          board={board}
          onClose={() => setEditingWinner(null)}
          onSaved={() => {
            setEditingWinner(null);
            load();
          }}
        />
      )}

      <Modal
        open={canEdit && !!deletingWinner}
        onClose={() => !deleting && setDeletingWinner(null)}
        title="Delete winner entry?"
        size="sm"
        footer={
          <>
            <button className="btn-secondary btn-md" onClick={() => setDeletingWinner(null)} disabled={deleting}>
              Cancel
            </button>
            <button className="btn-danger btn-md" onClick={confirmDelete} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          </>
        }
      >
        {deletingWinner && (
          <p className="text-sm text-secondary-600">
            This removes <strong className="text-secondary-900">{deletingWinner.winner_name}</strong> (lottery no.{' '}
            <span className="font-mono">{formatLotteryNumber(deletingWinner.lottery_number)}</span>) as the winner of{' '}
            <strong className="text-secondary-900">{deletingWinner.prize_category}</strong>. The prize becomes available
            again and the public screen updates immediately.
          </p>
        )}
      </Modal>
    </div>
  );
};

/* ---------- Register modal ---------- */

type BoardRow = PrizeSummary & { won: number; left: number };

const RegisterWinnerModal: React.FC<{
  board: BoardRow[];
  winners: LotteryWinner[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ board, winners, onClose, onSaved }) => {
  const { db, season } = useSeason();

  const [numberInput, setNumberInput] = useState('');
  const [lookup, setLookup] = useState<LookupState>({ kind: 'idle' });
  const [prize, setPrize] = useState('');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; contact?: string; prize?: string }>({});

  const available = board.filter(p => p.left > 0);
  const winnerByNumber = useMemo(() => {
    const m = new Map<number, LotteryWinner>();
    winners.forEach(w => m.set(w.lottery_number, w));
    return m;
  }, [winners]);

  const reset = () => {
    setNumberInput('');
    setLookup({ kind: 'idle' });
    setPrize('');
    setName('');
    setContact('');
    setAddress('');
    setNotes('');
    setFormError(null);
    setFieldErrors({});
  };

  const doLookup = async () => {
    setFormError(null);
    const raw = numberInput.trim();
    const n = Number(raw);
    if (!/^\d{1,5}$/.test(raw) || n < 1 || n > season.totalTickets) {
      setLookup({ kind: 'invalid', message: `Enter a lottery number between 1 and ${formatNumber(season.totalTickets)}.` });
      return;
    }
    const existing = winnerByNumber.get(n);
    if (existing) {
      setLookup({ kind: 'already-won', winner: existing });
      return;
    }
    try {
      setLookup({ kind: 'loading' });
      const { data, error } = await db
        .from('ticket_sales')
        .select('id, lottery_number, purchaser_name, purchaser_contact, purchaser_address')
        .eq('lottery_number', n)
        .limit(1);
      if (error) throw error;
      // Double-check against the database in case another operator registered it a moment ago.
      const { data: dup, error: dupErr } = await db
        .from('lottery_winners')
        .select('*')
        .eq('lottery_number', n)
        .limit(1);
      if (dupErr) throw dupErr;
      if (dup && dup.length > 0) {
        setLookup({ kind: 'already-won', winner: dup[0] as LotteryWinner });
        return;
      }
      const ticket = (data?.[0] ?? null) as SoldTicket | null;
      if (!ticket) {
        setLookup({ kind: 'unsold' });
        return;
      }
      setName(ticket.purchaser_name ?? '');
      setContact(ticket.purchaser_contact ?? '');
      setAddress(ticket.purchaser_address ?? '');
      setLookup({ kind: 'sold', ticket });
    } catch (e) {
      console.error('Ticket lookup failed:', e);
      setLookup({ kind: 'error', message: errorMessage(e) });
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lookup.kind !== 'sold') {
      await doLookup();
      return;
    }
    const errs: typeof fieldErrors = {};
    if (isBlank(name)) errs.name = 'Winner name cannot be empty';
    if (isBlank(contact)) errs.contact = 'Contact number cannot be empty';
    const cat = board.find(p => p.category_name === prize);
    if (!cat) errs.prize = 'Choose a prize';
    else if (cat.left <= 0) errs.prize = `No ${cat.category_name} prizes remaining`;
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0 || !cat) return;

    const { ticket } = lookup;
    try {
      setSaving(true);
      setFormError(null);
      const { error } = await db.from('lottery_winners').insert([
        {
          lottery_number: ticket.lottery_number,
          ticket_sale_id: ticket.id,
          prize_category: cat.category_name.trim(),
          prize_quantity: cat.total_quantity,
          winner_name: name.trim(),
          winner_contact: contact.trim(),
          winner_address: address.trim() || null,
          diary_number: getDiaryFromLotteryNumber(ticket.lottery_number),
          notes: notes.trim() || null,
        },
      ]);
      if (error) {
        if (error.code === '23505') {
          setFormError(
            `Lottery number ${formatLotteryNumber(ticket.lottery_number)} has already won a prize. A ticket can only win once.`
          );
          onSaved();
          return;
        }
        throw error;
      }
      toast.success(`${name.trim()} won ${cat.category_name} (${formatLotteryNumber(ticket.lottery_number)})`);
      onSaved();
      reset();
    } catch (err) {
      console.error('Error registering winner:', err);
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const sold = lookup.kind === 'sold';

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title="Register winner"
      description={`${season.name} (${season.year}) · ${available.reduce((s, p) => s + p.left, 0)} prizes remaining`}
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary btn-md" onClick={onClose} disabled={saving}>
            Close
          </button>
          <button
            type="submit"
            form="register-winner-form"
            className="btn-primary btn-md"
            disabled={saving || lookup.kind === 'loading' || lookup.kind === 'already-won' || lookup.kind === 'unsold'}
          >
            {saving ? 'Registering…' : sold ? 'Register winner' : 'Look up ticket'}
          </button>
        </>
      }
    >
      <form id="register-winner-form" onSubmit={submit} className="space-y-5" noValidate>
        <Field
          label="Lottery number"
          htmlFor="rw-number"
          error={lookup.kind === 'invalid' ? lookup.message : undefined}
          help="Press Enter to look up the ticket buyer."
        >
          <div className="flex gap-2">
            <input
              id="rw-number"
              className="input font-mono text-lg tabular"
              inputMode="numeric"
              autoFocus
              autoComplete="off"
              placeholder="e.g. 01234"
              value={numberInput}
              onChange={e => {
                setNumberInput(e.target.value.replace(/\D/g, '').slice(0, 5));
                if (lookup.kind !== 'idle') setLookup({ kind: 'idle' });
                setFormError(null);
              }}
            />
            <button type="button" className="btn-secondary btn-md shrink-0" onClick={doLookup} disabled={lookup.kind === 'loading' || !numberInput}>
              <Search className="mr-2 h-4 w-4" />
              {lookup.kind === 'loading' ? 'Looking up…' : 'Look up'}
            </button>
          </div>
        </Field>

        {lookup.kind === 'already-won' && (
          <div role="alert" className="flex gap-3 rounded-lg border border-danger-200 bg-danger-50 p-4 text-sm text-danger-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">
                Lottery number {formatLotteryNumber(lookup.winner.lottery_number)} has already won.
              </p>
              <p className="mt-0.5">
                {lookup.winner.winner_name} won <strong>{lookup.winner.prize_category}</strong> on{' '}
                {formatDateTime(lookup.winner.registered_at)}. A ticket can only win one prize – draw again.
              </p>
            </div>
          </div>
        )}

        {lookup.kind === 'unsold' && (
          <div role="alert" className="flex gap-3 rounded-lg border border-warning-200 bg-warning-50 p-4 text-sm text-warning-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">This ticket was never sold in {season.name}.</p>
              <p className="mt-0.5">
                No buyer is recorded for {formatLotteryNumber(Number(numberInput))} (diary{' '}
                {getDiaryFromLotteryNumber(Number(numberInput))}). A winner can only be registered for a sold ticket –
                record the sale first, or draw again.
              </p>
            </div>
          </div>
        )}

        {lookup.kind === 'error' && (
          <div role="alert" className="rounded-lg border border-danger-200 bg-danger-50 p-4 text-sm text-danger-700">
            Couldn't look up this ticket: {lookup.message}
          </div>
        )}

        {sold && (
          <>
            <div className="flex items-center gap-2 rounded-lg border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Sold ticket · diary {getDiaryFromLotteryNumber(lookup.ticket.lottery_number)} · buyer details filled in below
            </div>

            <Field label="Prize" htmlFor="rw-prize" error={fieldErrors.prize}>
              <select id="rw-prize" className="input" value={prize} onChange={e => setPrize(e.target.value)}>
                <option value="">Choose a prize…</option>
                {available.map(p => (
                  <option key={p.id} value={p.category_name}>
                    {p.category_name}
                    {p.name_hi ? ` – ${p.name_hi}` : ''}
                    {p.cash_option ? ` (${p.cash_option})` : ''} · {p.left} of {p.total_quantity} left
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Winner name" htmlFor="rw-name" error={fieldErrors.name}>
                <input id="rw-name" className="input" value={name} onChange={e => setName(e.target.value)} />
              </Field>
              <Field label="Contact number" htmlFor="rw-contact" error={fieldErrors.contact}>
                <input
                  id="rw-contact"
                  className="input tabular"
                  inputMode="tel"
                  maxLength={20}
                  value={contact}
                  onChange={e => setContact(e.target.value)}
                />
              </Field>
            </div>
            <Field label="Address" htmlFor="rw-address">
              <textarea id="rw-address" className="input min-h-[4.5rem] py-2" rows={2} value={address} onChange={e => setAddress(e.target.value)} />
            </Field>
            <Field label="Notes" htmlFor="rw-notes">
              <input id="rw-notes" className="input" value={notes} onChange={e => setNotes(e.target.value)} />
            </Field>
          </>
        )}

        {formError && (
          <p role="alert" className="rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm font-medium text-danger-700">
            {formError}
          </p>
        )}
      </form>
    </Modal>
  );
};

/* ---------- Prize manager ---------- */

interface PrizeForm {
  name: string;
  nameHi: string;
  quantity: string;
  cash: string;
}

const EMPTY_PRIZE_FORM: PrizeForm = { name: '', nameHi: '', quantity: '1', cash: '' };

const PrizeManagerModal: React.FC<{
  board: BoardRow[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}> = ({ board, onClose, onChanged }) => {
  const { db, season } = useSeason();

  // Season 1 (public schema) has no cash_option column.
  const hasCash = season.schema !== 'public';

  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PrizeForm>(EMPTY_PRIZE_FORM);
  const [errors, setErrors] = useState<{ name?: string; quantity?: string }>({});
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<BoardRow | null>(null);

  const rows = board; // already sorted by sort_order
  const wonOf = (p: BoardRow) => Math.max(p.won, p.winners_count ?? 0);
  const editing = editingId ? rows.find(p => p.id === editingId) ?? null : null;
  const editingWon = editing ? wonOf(editing) : 0;

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_PRIZE_FORM);
    setErrors({});
  };

  const startEdit = (p: BoardRow) => {
    setEditingId(p.id);
    setForm({
      name: p.category_name,
      nameHi: p.name_hi ?? '',
      quantity: String(p.total_quantity),
      cash: p.cash_option ?? '',
    });
    setErrors({});
  };

  const refresh = async () => {
    await onChanged();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = form.name.trim().replace(/\s+/g, ' ');
    const qtyRaw = form.quantity.trim();
    const qty = Number(qtyRaw);
    const errs: typeof errors = {};

    if (!name) errs.name = 'Enter the English name';
    else if (rows.some(p => p.id !== editingId && p.category_name.trim().toLowerCase() === name.toLowerCase()))
      errs.name = `A prize called "${name}" already exists`;

    if (!/^\d+$/.test(qtyRaw) || !Number.isInteger(qty) || qty < 1) errs.quantity = 'Enter a whole number of 1 or more';
    else if (editing && qty < editingWon)
      errs.quantity = `${editingWon} already won – the quantity can't be lower than that`;

    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const payload: Record<string, unknown> = {
      name_hi: form.nameHi.trim() || null,
      total_quantity: qty,
    };
    if (hasCash) payload.cash_option = form.cash.trim() || null;

    try {
      setBusy(true);
      if (editing) {
        if (editingWon === 0 && name !== editing.category_name) payload.category_name = name;
        const { error } = await db.from('prize_categories').update(payload).eq('id', editing.id);
        if (error) throw error;
        toast.success('Prize updated');
      } else {
        const nextOrder = rows.reduce((m, p) => Math.max(m, p.sort_order), 0) + 1;
        const { error } = await db
          .from('prize_categories')
          .insert([{ ...payload, category_name: name, sort_order: nextOrder }]);
        if (error) throw error;
        toast.success('Prize added');
      }
      resetForm();
      await refresh();
    } catch (err) {
      console.error('Error saving prize:', err);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const move = async (index: number, dir: -1 | 1) => {
    const a = rows[index];
    const b = rows[index + dir];
    if (!a || !b) return;
    // Swap via a temporary value so a unique constraint on sort_order (if any) is never violated.
    const temp = rows.reduce((m, p) => Math.max(m, p.sort_order), 0) + 1;
    const aOrder = a.sort_order;
    const bOrder = b.sort_order === a.sort_order ? a.sort_order + dir : b.sort_order;
    try {
      setBusy(true);
      const step1 = await db.from('prize_categories').update({ sort_order: temp }).eq('id', a.id);
      if (step1.error) throw step1.error;
      const step2 = await db.from('prize_categories').update({ sort_order: aOrder }).eq('id', b.id);
      if (step2.error) throw step2.error;
      const step3 = await db.from('prize_categories').update({ sort_order: bOrder }).eq('id', a.id);
      if (step3.error) throw step3.error;
    } catch (err) {
      console.error('Error reordering prizes:', err);
      toast.error(errorMessage(err));
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      setBusy(true);
      const { error } = await db.from('prize_categories').delete().eq('id', deleting.id);
      if (error) throw error;
      toast.success('Prize deleted');
      if (editingId === deleting.id) resetForm();
      setDeleting(null);
      await refresh();
    } catch (err) {
      console.error('Error deleting prize:', err);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const totalQty = rows.reduce((s, p) => s + p.total_quantity, 0);

  return (
    <>
      <Modal
        open={!deleting}
        onClose={() => !busy && onClose()}
        title="Manage prizes"
        description={`${season.name} (${season.year}) · ${rows.length} prizes · ${formatNumber(totalQty)} in total`}
        size="lg"
        footer={
          <button type="button" className="btn-secondary btn-md" onClick={onClose} disabled={busy}>
            Done
          </button>
        }
      >
        <div className="space-y-6">
          {rows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-secondary-200">
              <EmptyState
                icon={Trophy}
                title={`No prizes set for ${season.name}`}
                description="Add each prize from the coupon below, starting with the first prize."
              />
            </div>
          ) : (
            <>
            {/* Phones: one card per prize */}
            <ul className="divide-y divide-secondary-100 rounded-xl border border-secondary-200 sm:hidden">
              {rows.map((p, i) => {
                const won = wonOf(p);
                return (
                  <li key={p.id} className={cx('flex items-start gap-3 px-3 py-3', editingId === p.id && 'bg-accent-soft')}>
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary-100 text-xs font-semibold text-secondary-600 tabular">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium leading-snug text-secondary-900">{p.category_name}</p>
                      {p.name_hi && <p className="break-words font-hindi text-sm text-secondary-600" lang="hi">{p.name_hi}</p>}
                      <p className="mt-0.5 text-xs text-secondary-500">
                        <span className="tabular">{formatNumber(p.total_quantity)}</span> in total · <span className="tabular">{won}</span> won
                        {p.cash_option && <span className="font-hindi" lang="hi"> · {p.cash_option}</span>}
                      </p>
                      <div className="-ml-2 mt-1 flex items-center gap-0.5">
                        <button type="button" className="btn-icon" onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label={`Move ${p.category_name} up`}>
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button type="button" className="btn-icon" onClick={() => move(i, 1)} disabled={busy || i === rows.length - 1} aria-label={`Move ${p.category_name} down`}>
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button type="button" className="btn-icon" onClick={() => startEdit(p)} disabled={busy} aria-label={`Edit ${p.category_name}`}>
                          <Edit className="h-4 w-4" />
                        </button>
                        <button type="button" className="btn-icon hover:bg-danger-50 hover:text-danger-600" onClick={() => setDeleting(p)} disabled={busy || won > 0}
                          aria-label={won > 0 ? `Can't delete ${p.category_name}: it already has winners` : `Delete ${p.category_name}`}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="table-wrap hidden rounded-lg border border-secondary-100 sm:block">
              <table className="table">
                <thead className="table-header">
                  <tr>
                    <th className="table-header-cell num">Order</th>
                    <th className="table-header-cell">English name</th>
                    <th className="table-header-cell">Hindi name</th>
                    <th className="table-header-cell num">Quantity</th>
                    {hasCash && <th className="table-header-cell">Cash option</th>}
                    <th className="table-header-cell num">Won</th>
                    <th className="table-header-cell">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {rows.map((p, i) => {
                    const won = wonOf(p);
                    return (
                      <tr key={p.id} className={cx('table-row', editingId === p.id && 'bg-accent-soft')}>
                        <td className="table-cell num">{i + 1}</td>
                        <td className="table-cell font-medium text-secondary-900">{p.category_name}</td>
                        <td className="table-cell">
                          {p.name_hi ? (
                            <span className="font-hindi text-secondary-700" lang="hi">
                              {p.name_hi}
                            </span>
                          ) : (
                            <span className="text-secondary-400">—</span>
                          )}
                        </td>
                        <td className="table-cell num">{formatNumber(p.total_quantity)}</td>
                        {hasCash && (
                          <td className="table-cell">
                            {p.cash_option ? (
                              <span className="font-hindi text-sm text-secondary-600" lang="hi">
                                {p.cash_option}
                              </span>
                            ) : (
                              <span className="text-secondary-400">—</span>
                            )}
                          </td>
                        )}
                        <td className="table-cell num">{won}</td>
                        <td className="table-cell">
                          <div className="flex items-center justify-end gap-0.5">
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => move(i, -1)}
                              disabled={busy || i === 0}
                              aria-label={`Move ${p.category_name} up`}
                              title="Move up"
                            >
                              <ArrowUp className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => move(i, 1)}
                              disabled={busy || i === rows.length - 1}
                              aria-label={`Move ${p.category_name} down`}
                              title="Move down"
                            >
                              <ArrowDown className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => startEdit(p)}
                              disabled={busy}
                              aria-label={`Edit ${p.category_name}`}
                              title="Edit"
                            >
                              <Edit className="h-4 w-4" />
                            </button>
                            <span title={won > 0 ? `Can't delete: ${won} already won this prize` : 'Delete'}>
                              <button
                                type="button"
                                className="btn-icon hover:bg-danger-50 hover:text-danger-600"
                                onClick={() => setDeleting(p)}
                                disabled={busy || won > 0}
                                aria-label={
                                  won > 0
                                    ? `Can't delete ${p.category_name}: it already has winners`
                                    : `Delete ${p.category_name}`
                                }
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}

          <form onSubmit={submit} noValidate className="space-y-4 rounded-lg border border-secondary-100 bg-secondary-50 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-secondary-900">
                {editing ? `Edit prize: ${editing.category_name}` : 'Add prize'}
              </h3>
              {editing && (
                <button type="button" className="btn-ghost btn-sm" onClick={resetForm} disabled={busy}>
                  Cancel edit
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="English name"
                htmlFor="pm-name"
                error={errors.name}
                help={
                  editing && editingWon > 0
                    ? `Can't rename: ${editingWon} already won this prize and their entries use this name.`
                    : 'Must be unique, e.g. "Car" or "Motorcycle".'
                }
              >
                <input
                  id="pm-name"
                  className="input"
                  value={form.name}
                  maxLength={80}
                  disabled={busy || (!!editing && editingWon > 0)}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                />
              </Field>
              <Field label="Hindi name (optional)" htmlFor="pm-name-hi">
                <input
                  id="pm-name-hi"
                  className="input font-hindi"
                  lang="hi"
                  value={form.nameHi}
                  maxLength={80}
                  disabled={busy}
                  onChange={e => setForm(f => ({ ...f, nameHi: e.target.value }))}
                />
              </Field>
              <Field
                label="Quantity"
                htmlFor="pm-qty"
                error={errors.quantity}
                help={editing && editingWon > 0 ? `At least ${editingWon} (already won).` : 'How many of this prize.'}
              >
                <input
                  id="pm-qty"
                  className="input tabular"
                  inputMode="numeric"
                  value={form.quantity}
                  disabled={busy}
                  onChange={e => setForm(f => ({ ...f, quantity: e.target.value.replace(/\D/g, '').slice(0, 5) }))}
                />
              </Field>
              {hasCash && (
                <Field label="Cash option (optional)" htmlFor="pm-cash" help='As printed on the coupon, e.g. "या 8 लाख".'>
                  <input
                    id="pm-cash"
                    className="input font-hindi"
                    lang="hi"
                    value={form.cash}
                    maxLength={60}
                    disabled={busy}
                    onChange={e => setForm(f => ({ ...f, cash: e.target.value }))}
                  />
                </Field>
              )}
            </div>
            <div className="flex justify-end">
              <button type="submit" className="btn-primary btn-md" disabled={busy}>
                {editing ? (
                  busy ? 'Saving…' : 'Save changes'
                ) : (
                  <>
                    <Plus className="mr-2 h-4 w-4" />
                    {busy ? 'Adding…' : 'Add prize'}
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </Modal>

      <Modal
        open={!!deleting}
        onClose={() => !busy && setDeleting(null)}
        title="Delete prize?"
        size="sm"
        footer={
          <>
            <button className="btn-secondary btn-md" onClick={() => setDeleting(null)} disabled={busy}>
              Cancel
            </button>
            <button className="btn-danger btn-md" onClick={confirmDelete} disabled={busy}>
              {busy ? 'Deleting…' : 'Delete'}
            </button>
          </>
        }
      >
        {deleting && (
          <p className="text-sm text-secondary-600">
            This removes <strong className="text-secondary-900">{deleting.category_name}</strong>
            {deleting.name_hi && (
              <>
                {' '}(<span className="font-hindi" lang="hi">{deleting.name_hi}</span>)
              </>
            )}{' '}
            from the {season.name} prize list and the public screen.
          </p>
        )}
      </Modal>
    </>
  );
};

/* ---------- Edit modal ---------- */

const EditWinnerModal: React.FC<{
  winner: LotteryWinner;
  board: BoardRow[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ winner, board, onClose, onSaved }) => {
  const { db } = useSeason();
  const [prize, setPrize] = useState(winner.prize_category);
  const [name, setName] = useState(winner.winner_name);
  const [contact, setContact] = useState(winner.winner_contact);
  const [address, setAddress] = useState(winner.winner_address ?? '');
  const [notes, setNotes] = useState(winner.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; contact?: string; prize?: string }>({});

  // The current prize is always selectable; others only while they have prizes left.
  const options = board.filter(p => p.left > 0 || p.category_name === winner.prize_category);
  const currentMissing = !board.some(p => p.category_name === winner.prize_category);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: typeof fieldErrors = {};
    if (isBlank(name)) errs.name = 'Winner name cannot be empty';
    if (isBlank(contact)) errs.contact = 'Contact number cannot be empty';
    if (isBlank(prize)) errs.prize = 'Prize cannot be empty';
    const cat = board.find(p => p.category_name === prize);
    if (prize !== winner.prize_category && cat && cat.left <= 0) errs.prize = `No ${cat.category_name} prizes remaining`;
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    try {
      setSaving(true);
      setFormError(null);
      const { error } = await db
        .from('lottery_winners')
        .update({
          prize_category: prize.trim(),
          ...(cat ? { prize_quantity: cat.total_quantity } : {}),
          winner_name: name.trim(),
          winner_contact: contact.trim(),
          winner_address: address.trim() || null,
          notes: notes.trim() || null,
        })
        .eq('id', winner.id);
      if (error) throw error;
      toast.success('Winner entry updated');
      onSaved();
    } catch (err) {
      console.error('Error updating winner:', err);
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title="Edit winner"
      description={
        <>
          Lottery no. <span className="font-mono">{formatLotteryNumber(winner.lottery_number)}</span>
          {winner.diary_number != null && <> · diary {winner.diary_number}</>}
        </>
      }
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary btn-md" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="edit-winner-form" className="btn-primary btn-md" disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </>
      }
    >
      <form id="edit-winner-form" onSubmit={save} className="space-y-4" noValidate>
        <Field label="Prize" htmlFor="ew-prize" error={fieldErrors.prize}>
          <select id="ew-prize" className="input" value={prize} onChange={e => setPrize(e.target.value)}>
            {currentMissing && <option value={winner.prize_category}>{winner.prize_category} (not in prize list)</option>}
            {options.map(p => (
              <option key={p.id} value={p.category_name}>
                {p.category_name}
                {p.name_hi ? ` – ${p.name_hi}` : ''}
                {p.category_name === winner.prize_category ? ' (current)' : ` (${p.left} left)`}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Winner name" htmlFor="ew-name" error={fieldErrors.name}>
            <input id="ew-name" className="input" value={name} onChange={e => setName(e.target.value)} />
          </Field>
          <Field label="Contact number" htmlFor="ew-contact" error={fieldErrors.contact}>
            <input id="ew-contact" className="input tabular" inputMode="tel" maxLength={20} value={contact} onChange={e => setContact(e.target.value)} />
          </Field>
        </div>
        <Field label="Address" htmlFor="ew-address">
          <textarea id="ew-address" className="input min-h-[4.5rem] py-2" rows={2} value={address} onChange={e => setAddress(e.target.value)} />
        </Field>
        <Field label="Notes" htmlFor="ew-notes">
          <input id="ew-notes" className="input" value={notes} onChange={e => setNotes(e.target.value)} />
        </Field>
        {formError && (
          <p role="alert" className="rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm font-medium text-danger-700">
            {formError}
          </p>
        )}
      </form>
    </Modal>
  );
};

export default Winners;
