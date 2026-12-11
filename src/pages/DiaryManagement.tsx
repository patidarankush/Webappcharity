import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, UserPlus, Search, MoreVertical, FileText, Pencil, Trash2, FileSpreadsheet, Download,
  BookOpen, Users, CheckCircle2, RotateCcw, IndianRupee, Clock, ChevronLeft, ChevronRight, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useSeason, SeasonDb } from '../contexts/SeasonContext';
import type { SeasonConfig } from '../config/seasons';
import { ORG_NAME, ORG_NAME_EN } from '../config/seasons';
import { formatLotteryNumber } from '../lib/supabase';
import {
  DiaryOverview, DiaryStatus, IssuerSummary, SeasonStats,
  fetchAll, getDiaryOverview, getIssuerSummary, getSeasonStats,
  formatINR, formatINRShort, formatNumber, formatDate, errorMessage,
} from '../lib/data';
import { DIARY_STATUS } from '../lib/status';
import {
  PageHeader, Metric, StatusBadge, ProgressBar, Modal, EmptyState, Loader, ErrorState, Field, cx,
} from '../components/ui';

/* =====================================================================
   Helpers
   ===================================================================== */

type AllotStatus = Exclude<DiaryStatus, 'available'>;
type StatusFilter = 'all' | DiaryStatus;
type IssuerSort = 'pending' | 'name' | 'collected' | 'pct';

const PAGE_SIZE = 50;
const CHUNK = 100;

const pad = (n: number) => formatLotteryNumber(n);
const plural = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const isUniqueViolation = (e: any) => e?.code === '23505';
const isActive = (s: DiaryStatus) => s === 'allotted' || s === 'fully_sold';

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const chunk = <T,>(arr: T[], size = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

/** "101-120, 135 140" / "101 to 120" -> sorted unique numbers + invalid tokens */
const parseDiaryInput = (text: string, max: number) => {
  const numbers = new Set<number>();
  const invalid: string[] = [];
  const cleaned = text.replace(/\s*(?:to|–|—|-)\s*/gi, '-');
  cleaned.split(/[\s,;]+/).filter(Boolean).forEach(tok => {
    const m = tok.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) { invalid.push(tok); return; }
    let a = parseInt(m[1], 10);
    let b = m[2] ? parseInt(m[2], 10) : a;
    if (a > b) [a, b] = [b, a];
    if (a < 1 || b > max) { invalid.push(tok); return; }
    for (let n = a; n <= b; n++) numbers.add(n);
  });
  return { numbers: [...numbers].sort((x, y) => x - y), invalid };
};

/** [101,102,103,107] -> "101–103, 107" */
const compressRanges = (nums: number[]) => {
  const s = [...nums].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const start = s[i];
    while (i + 1 < s.length && s[i + 1] === s[i] + 1) i++;
    parts.push(start === s[i] ? `${start}` : `${start}–${s[i]}`);
  }
  return parts.join(', ');
};

const normalizePhone = (v: string) => {
  let d = v.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
};

interface StatusAction { to: AllotStatus; label: string }

const actionsFor = (s: DiaryStatus): StatusAction[] => {
  switch (s) {
    case 'allotted':
      return [{ to: 'paid', label: 'Mark paid' }, { to: 'fully_sold', label: 'Mark fully sold' }, { to: 'returned', label: 'Mark returned' }];
    case 'fully_sold':
      return [{ to: 'paid', label: 'Mark paid' }, { to: 'allotted', label: 'Move back to with issuer' }, { to: 'returned', label: 'Mark returned' }];
    case 'paid':
    case 'returned':
      return [{ to: 'allotted', label: 'Move back to with issuer' }];
    default:
      return [];
  }
};

const STATUS_FILTERS: StatusFilter[] = ['all', 'available', 'allotted', 'fully_sold', 'paid', 'returned'];

/* =====================================================================
   Row action menu (fixed-position so it is never clipped by the table)
   ===================================================================== */

interface MenuItem { label: string; onClick: () => void; danger?: boolean; icon?: React.ElementType }

const RowMenu: React.FC<{ items: MenuItem[]; label: string }> = ({ items, label }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const estHeight = items.length * 40 + 12;
    const below = r.bottom + 4 + estHeight < window.innerHeight;
    setPos({ top: below ? r.bottom + 4 : Math.max(8, r.top - 4 - estHeight), right: Math.max(8, window.innerWidth - r.right) });
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node) || btnRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  useEffect(() => {
    if (open && pos) menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [open, pos]);

  if (items.length === 0) return null;
  return (
    <>
      <button ref={btnRef} className="btn-icon" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen(o => !o)}>
        <MoreVertical className="h-4 w-4" />
      </button>
      {open && pos && (
        <div ref={menuRef} role="menu" className="fixed z-40 min-w-[13rem] rounded-xl border border-secondary-200 bg-white p-1.5 shadow-strong"
          style={{ top: pos.top, right: pos.right }}>
          {items.map(it => {
            const Icon = it.icon;
            return (
              <button key={it.label} role="menuitem"
                className={cx('flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-secondary-50 focus:bg-secondary-50 focus:outline-none',
                  it.danger ? 'text-danger-600' : 'text-secondary-700')}
                onClick={() => { setOpen(false); it.onClick(); }}>
                {Icon && <Icon className="h-4 w-4 shrink-0" />}
                {it.label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
};

/* =====================================================================
   Allot diaries modal (single, range or list)
   ===================================================================== */

const AllotModal: React.FC<{
  open: boolean;
  onClose: () => void;
  db: SeasonDb;
  season: SeasonConfig;
  issuers: IssuerSummary[];
  diaries: DiaryOverview[];
  initialIssuerId?: string;
  initialDiaries?: string;
  onDone: () => void;
}> = ({ open, onClose, db, season, issuers, diaries, initialIssuerId, initialDiaries, onDone }) => {
  const { canEdit } = useSeason();
  const [issuerId, setIssuerId] = useState('');
  const [issuerFilter, setIssuerFilter] = useState('');
  const [diaryText, setDiaryText] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setIssuerId(initialIssuerId ?? '');
    setIssuerFilter('');
    setDiaryText(initialDiaries ?? '');
    setDate(todayLocal());
    setNotes('');
    setFormError(null);
    setTouched(false);
  }, [open, initialIssuerId, initialDiaries]);

  const byNumber = useMemo(() => new Map(diaries.map(d => [d.diary_number, d])), [diaries]);
  const parsed = useMemo(() => parseDiaryInput(diaryText, season.totalDiaries), [diaryText, season.totalDiaries]);

  const preview = useMemo(() => {
    const ok: DiaryOverview[] = [];
    const taken: DiaryOverview[] = [];
    parsed.numbers.forEach(n => {
      const d = byNumber.get(n);
      if (!d) return;
      if (d.status === 'available' || d.status === 'returned') ok.push(d); else taken.push(d);
    });
    return { ok, taken, value: ok.reduce((s, d) => s + d.expected_amount, 0) };
  }, [parsed.numbers, byNumber]);

  const issuerOptions = useMemo(() => {
    const q = issuerFilter.trim().toLowerCase();
    const list = q ? issuers.filter(i => i.issuer_name.toLowerCase().includes(q) || i.contact_number?.includes(q)) : issuers;
    // keep the selected issuer visible even if it doesn't match the filter
    const sel = issuers.find(i => i.issuer_id === issuerId);
    return sel && !list.includes(sel) ? [sel, ...list] : list;
  }, [issuers, issuerFilter, issuerId]);

  const issuer = issuers.find(i => i.issuer_id === issuerId);
  const issuerError = touched && !issuerId ? 'Choose who is taking these diaries' : undefined;
  const diaryError = touched && parsed.numbers.length === 0 && parsed.invalid.length === 0
    ? 'Enter at least one diary number'
    : parsed.invalid.length > 0
      ? `Not understood: ${parsed.invalid.slice(0, 5).join(', ')}. Use numbers from 1 to ${season.totalDiaries}.`
      : undefined;

  const singleTakenMessage = (d: Pick<DiaryOverview, 'diary_number' | 'issuer_name' | 'status'>) =>
    `Diary ${d.diary_number} is already with ${d.issuer_name ?? 'another issuer'}${d.status === 'paid' ? ' (paid)' : ''}`;

  const submit = async () => {
    setTouched(true);
    setFormError(null);
    if (!canEdit) return;
    if (!issuerId || parsed.numbers.length === 0 || parsed.invalid.length > 0) return;
    if (preview.ok.length === 0) {
      setFormError(preview.taken.length === 1 ? singleTakenMessage(preview.taken[0]) : 'All of these diaries are already with issuers.');
      return;
    }
    setSaving(true);
    try {
      // 1. Re-check against the live data just before writing.
      const nums = parsed.numbers;
      type Fresh = Pick<DiaryOverview, 'diary_id' | 'diary_number' | 'status' | 'issuer_id' | 'issuer_name' | 'expected_amount'>;
      const fresh = await fetchAll<Fresh>((from, to) =>
        db.from('diary_overview')
          .select('diary_id, diary_number, status, issuer_id, issuer_name, expected_amount')
          .gte('diary_number', nums[0]).lte('diary_number', nums[nums.length - 1])
          .order('diary_number').range(from, to)
      );
      const wanted = new Set(nums);
      const ok: Fresh[] = [];
      const taken: Fresh[] = [];
      fresh.filter(r => wanted.has(r.diary_number)).forEach(r => {
        if (r.status === 'available' || r.status === 'returned') ok.push(r); else taken.push(r);
      });
      if (ok.length === 0) {
        setFormError(taken.length === 1 ? singleTakenMessage(taken[0]) : 'All of these diaries are already with issuers.');
        return;
      }

      // 2. Same issuer had it before and returned it -> reuse that row (UNIQUE(diary_id, issuer_id)).
      const own = await fetchAll<{ id: string; diary_id: string; status: string }>((from, to) =>
        db.from('diary_allotments').select('id, diary_id, status').eq('issuer_id', issuerId).range(from, to)
      );
      const ownByDiary = new Map(own.map(a => [a.diary_id, a]));
      const toReuse = ok.filter(r => ownByDiary.get(r.diary_id)?.status === 'returned');
      const toInsert = ok.filter(r => !ownByDiary.has(r.diary_id));
      const conflicts: Fresh[] = [...ok.filter(r => { const a = ownByDiary.get(r.diary_id); return a && a.status !== 'returned'; })];
      let done = 0;

      const base = { status: 'allotted' as const, amount_collected: 0, allotment_date: date, notes: notes.trim() || null };

      for (const part of chunk(toReuse)) {
        const ids = part.map(r => ownByDiary.get(r.diary_id)!.id);
        const { error } = await db.from('diary_allotments').update(base).in('id', ids).eq('status', 'returned');
        if (error) {
          if (!isUniqueViolation(error)) throw error;
          conflicts.push(...part);
        } else done += part.length;
      }

      if (toInsert.length) {
        const rows = toInsert.map(r => ({ ...base, diary_id: r.diary_id, issuer_id: issuerId }));
        const { error } = await db.from('diary_allotments').insert(rows);
        if (error) {
          if (!isUniqueViolation(error)) throw error;
          // Someone else allotted one of them meanwhile: insert one by one so the rest still go through.
          for (const r of toInsert) {
            const { error: e1 } = await db.from('diary_allotments').insert([{ ...base, diary_id: r.diary_id, issuer_id: issuerId }]);
            if (e1) { if (!isUniqueViolation(e1)) throw e1; conflicts.push(r); } else done++;
          }
        } else done += toInsert.length;
      }

      const skipped = taken.length + conflicts.length;
      if (done === 0) {
        setFormError(conflicts.length === 1 && taken.length === 0
          ? `Diary ${conflicts[0].diary_number} was just allotted to someone else. Refresh and try again.`
          : 'None of these diaries could be allotted because they are already with issuers.');
        onDone();
        return;
      }
      const who = issuers.find(i => i.issuer_id === issuerId)?.issuer_name ?? 'issuer';
      toast.success(
        `Allotted ${plural(done, 'diary', 'diaries')} to ${who}` +
        (skipped ? `. Skipped ${plural(skipped, 'diary', 'diaries')} already with other issuers.` : '')
      );
      onDone();
      onClose();
    } catch (e) {
      setFormError(isUniqueViolation(e)
        ? 'One of these diaries is already with an issuer. Refresh and check the list.'
        : `Couldn't allot diaries: ${errorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={() => !saving && onClose()} size="lg" title="Allot diaries"
      description="Give one or more diaries to an issuer. Diaries already with someone are skipped."
      footer={<>
        <button className="btn-secondary btn-md" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary btn-md" onClick={submit} disabled={saving || (touched && (!issuerId || preview.ok.length === 0))}>
          {saving ? 'Allotting…' : preview.ok.length > 0 ? `Allot ${plural(preview.ok.length, 'diary', 'diaries')}` : 'Allot diaries'}
        </button>
      </>}>
      <div className="space-y-5">
        <Field label="Issuer" htmlFor="allot-issuer" error={issuerError}
          help={issuer ? `${issuer.contact_number} · already holds ${plural(issuer.diaries_held, 'diary', 'diaries')}` : undefined}>
          <div className="space-y-2">
            {issuers.length > 12 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-400" />
                <input className="input pl-9" placeholder="Find issuer by name or phone" value={issuerFilter}
                  onChange={e => setIssuerFilter(e.target.value)} aria-label="Find issuer" />
              </div>
            )}
            <select id="allot-issuer" className="input" value={issuerId} onChange={e => setIssuerId(e.target.value)}>
              <option value="">Choose an issuer…</option>
              {issuerOptions.map(i => (
                <option key={i.issuer_id} value={i.issuer_id}>{i.issuer_name} · {i.contact_number}</option>
              ))}
            </select>
          </div>
        </Field>

        <Field label="Diary numbers" htmlFor="allot-diaries" error={diaryError}
          help={`One number, a range like 101-120, or a list like 101, 105, 130-135. Diaries 1 to ${season.totalDiaries}.`}>
          <input id="allot-diaries" className="input" inputMode="text" autoComplete="off" placeholder="e.g. 101-120"
            value={diaryText} onChange={e => { setDiaryText(e.target.value); setFormError(null); }} />
        </Field>

        {parsed.numbers.length > 0 && (
          <div className="rounded-xl border border-secondary-200 bg-secondary-50/60 p-4 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold text-secondary-900">
                {preview.ok.length > 0 ? `${plural(preview.ok.length, 'diary', 'diaries')} will be allotted` : 'Nothing to allot'}
              </p>
              {preview.ok.length > 0 && <p className="tabular text-secondary-600">Value {formatINR(preview.value)}</p>}
            </div>
            {preview.ok.length > 0 && (
              <p className="mt-1 text-secondary-700 tabular">
                {compressRanges(preview.ok.map(d => d.diary_number))}
                {preview.ok.some(d => d.status === 'returned') && (
                  <span className="text-secondary-500"> · includes {preview.ok.filter(d => d.status === 'returned').length} returned</span>
                )}
              </p>
            )}
            {preview.taken.length > 0 && (
              <div className="mt-3 border-t border-secondary-200 pt-3">
                <p className="font-medium text-warning-800">Skipped – already with an issuer ({preview.taken.length})</p>
                <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-secondary-600">
                  {preview.taken.map(d => (
                    <li key={d.diary_id} className="flex justify-between gap-3">
                      <span>Diary {d.diary_number} is with {d.issuer_name ?? 'another issuer'}</span>
                      <span className="shrink-0 text-xs text-secondary-500">{DIARY_STATUS[d.status].label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Allotted on" htmlFor="allot-date">
            <input id="allot-date" type="date" className="input" value={date} max={todayLocal()} onChange={e => setDate(e.target.value || todayLocal())} />
          </Field>
          <Field label="Note (optional)" htmlFor="allot-notes">
            <input id="allot-notes" className="input" value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g. Handed over at temple office" />
          </Field>
        </div>

        {formError && (
          <p role="alert" className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm font-medium text-danger-700">{formError}</p>
        )}
      </div>
    </Modal>
  );
};

/* =====================================================================
   Add / edit issuer modal
   ===================================================================== */

interface IssuerDraft { issuer_name: string; contact_number: string; address: string }

const IssuerModal: React.FC<{
  open: boolean;
  onClose: () => void;
  db: SeasonDb;
  editing: IssuerSummary | null;
  issuers: IssuerSummary[];
  onSaved: () => void;
  onDelete: (i: IssuerSummary) => void;
}> = ({ open, onClose, db, editing, issuers, onSaved, onDelete }) => {
  const { canEdit } = useSeason();
  const [draft, setDraft] = useState<IssuerDraft>({ issuer_name: '', contact_number: '', address: '' });
  const [touched, setTouched] = useState<Record<keyof IssuerDraft, boolean>>({ issuer_name: false, contact_number: false, address: false });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft({
      issuer_name: editing?.issuer_name ?? '',
      contact_number: editing?.contact_number ?? '',
      address: editing?.address ?? '',
    });
    setTouched({ issuer_name: false, contact_number: false, address: false });
  }, [open, editing]);

  const phone = normalizePhone(draft.contact_number);
  const duplicate = issuers.find(i =>
    i.issuer_id !== editing?.issuer_id &&
    i.issuer_name.trim().toLowerCase() === draft.issuer_name.trim().toLowerCase() &&
    normalizePhone(i.contact_number ?? '') === phone);
  const errors = {
    issuer_name: !draft.issuer_name.trim() ? 'Enter the issuer’s name' : duplicate ? 'This issuer is already in the list' : undefined,
    contact_number: !phone ? 'Enter a phone number' : phone.length !== 10 ? 'Enter a 10-digit mobile number' : undefined,
  };
  const valid = !errors.issuer_name && !errors.contact_number;

  const save = async () => {
    setTouched({ issuer_name: true, contact_number: true, address: true });
    if (!canEdit || !valid) return;
    setSaving(true);
    const payload = { issuer_name: draft.issuer_name.trim().replace(/\s+/g, ' '), contact_number: phone, address: draft.address.trim() || null };
    try {
      const { error } = editing
        ? await db.from('issuers').update(payload).eq('id', editing.issuer_id)
        : await db.from('issuers').insert([payload]);
      if (error) throw error;
      toast.success(editing ? `Issuer ${payload.issuer_name} updated` : `Issuer ${payload.issuer_name} added`);
      onSaved();
      onClose();
    } catch (e) {
      toast.error(`Couldn't save issuer: ${errorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof IssuerDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setDraft(d => ({ ...d, [k]: e.target.value }));
  const blur = (k: keyof IssuerDraft) => () => setTouched(t => ({ ...t, [k]: true }));

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title={editing ? 'Edit issuer' : 'Add issuer'}
      description={editing ? undefined : 'An issuer is a volunteer who takes diaries and sells the tickets.'}
      footer={<>
        {editing && (
          <button className="btn-ghost btn-md mr-auto text-danger-600 hover:bg-danger-50 hover:text-danger-700" onClick={() => onDelete(editing)} disabled={saving}>
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        )}
        <button className="btn-secondary btn-md" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary btn-md" onClick={save} disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Add issuer'}</button>
      </>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save(); }} noValidate>
        <Field label="Name" htmlFor="issuer-name" error={touched.issuer_name ? errors.issuer_name : undefined}>
          <input id="issuer-name" className="input" autoComplete="name" value={draft.issuer_name} onChange={set('issuer_name')} onBlur={blur('issuer_name')} autoFocus />
        </Field>
        <Field label="Mobile number" htmlFor="issuer-phone" help="10 digits, e.g. 98765 43210"
          error={touched.contact_number ? errors.contact_number : undefined}>
          <input id="issuer-phone" className="input tabular" type="tel" inputMode="numeric" autoComplete="tel"
            value={draft.contact_number} onChange={set('contact_number')} onBlur={blur('contact_number')} />
        </Field>
        <Field label="Address (optional)" htmlFor="issuer-address">
          <textarea id="issuer-address" className="input" rows={2} value={draft.address} onChange={set('address')} />
        </Field>
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
};

/* =====================================================================
   Issuer report modal
   ===================================================================== */

interface TicketRow {
  id: string;
  lottery_number: number;
  purchaser_name: string;
  purchaser_contact: string;
  purchaser_address: string | null;
  diary_id: string | null;
  purchase_date: string;
  amount_paid: number;
}

const ReportModal: React.FC<{
  issuer: IssuerSummary | null;
  onClose: () => void;
  db: SeasonDb;
  season: SeasonConfig;
  diaries: DiaryOverview[];
}> = ({ issuer, onClose, db, season, diaries }) => {
  const [tickets, setTickets] = useState<TicketRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'diaries' | 'tickets'>('diaries');

  const diaryNumberById = useMemo(() => new Map(diaries.map(d => [d.diary_id, d.diary_number])), [diaries]);
  const own = useMemo(
    () => (issuer ? diaries.filter(d => d.issuer_id === issuer.issuer_id) : []),
    [diaries, issuer]
  );

  const load = useCallback(async () => {
    if (!issuer) return;
    setTickets(null);
    setError(null);
    try {
      const rows = await fetchAll<TicketRow>((from, to) =>
        db.from('ticket_sales')
          .select('id, lottery_number, purchaser_name, purchaser_contact, purchaser_address, diary_id, purchase_date, amount_paid')
          .eq('issuer_id', issuer.issuer_id)
          .order('lottery_number')
          .range(from, to)
      );
      setTickets(rows.map(r => ({ ...r, amount_paid: Number(r.amount_paid ?? 0) })));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [db, issuer]);

  useEffect(() => { if (issuer) { setTab('diaries'); load(); } }, [issuer, load]);

  if (!issuer) return null;

  const seasonLabel = `${season.name} (${season.year})`;
  const title = `Issuer report – ${issuer.issuer_name}`;
  const byStatus = (s: DiaryStatus) => own.filter(d => d.status === s).map(d => d.diary_number);
  const held = own.filter(d => d.status !== 'returned');
  const fileBase = `${issuer.issuer_name.replace(/[^a-z0-9]+/gi, '_')}_${season.name.replace(/\s+/g, '')}_${todayLocal()}`;
  const rs = (n: number) => `Rs. ${formatNumber(n)}`;

  const summaryRows: [string, string | number][] = [
    ['Diaries held', issuer.diaries_held],
    ['Diaries paid', issuer.diaries_paid],
    ['Diaries pending', issuer.diaries_pending],
    ['Tickets sold', issuer.tickets_sold],
    ['Amount collected', issuer.amount_collected],
    ['Amount pending', issuer.amount_pending],
    ['Collection %', `${issuer.collection_pct}%`],
  ];
  const diaryRows = own.map(d => [
    d.diary_number, `${pad(d.ticket_start_range)}–${pad(d.ticket_end_range)}`, DIARY_STATUS[d.status].label,
    `${d.tickets_sold}/${d.total_tickets}`, d.expected_amount, formatDate(d.allotment_date),
  ]);

  const exportXlsx = () => {
    if (!tickets) return;
    const wb = XLSX.utils.book_new();
    const summary = XLSX.utils.aoa_to_sheet([
      [title], [`${ORG_NAME} · ${seasonLabel}`], [],
      ['Name', issuer.issuer_name], ['Phone', issuer.contact_number], ['Address', issuer.address ?? ''], [],
      ...summaryRows,
      [],
      ['Paid diaries', compressRanges(byStatus('paid')) || 'None'],
      ['With issuer', compressRanges([...byStatus('allotted'), ...byStatus('fully_sold')]) || 'None'],
      ['Returned', compressRanges(byStatus('returned')) || 'None'],
    ]);
    XLSX.utils.book_append_sheet(wb, summary, 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Diary', 'Tickets', 'Status', 'Sold', 'Value (Rs)', 'Allotted on'], ...diaryRows,
    ]), 'Diaries');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Ticket', 'Buyer', 'Phone', 'Address', 'Diary', 'Date', 'Amount (Rs)'],
      ...tickets.map(t => [pad(t.lottery_number), t.purchaser_name, t.purchaser_contact, t.purchaser_address ?? '',
        t.diary_id ? diaryNumberById.get(t.diary_id) ?? '' : '', formatDate(t.purchase_date), t.amount_paid]),
    ]), 'Tickets');
    XLSX.writeFile(wb, `${fileBase}.xlsx`);
    toast.success('Report downloaded as Excel');
  };

  const exportPdf = () => {
    if (!tickets) return;
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const margin = 14;
      const width = doc.internal.pageSize.getWidth();
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
      doc.text(title.replace(/–/g, '-'), margin, 18);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(100);
      doc.text(`${ORG_NAME_EN} · ${seasonLabel} · generated ${formatDate(new Date().toISOString())}`, margin, 24);
      doc.text(`Phone: ${issuer.contact_number}${issuer.address ? ` · ${issuer.address}` : ''}`, margin, 29, { maxWidth: width - margin * 2 });
      doc.setTextColor(0);

      autoTable(doc, {
        startY: 35,
        theme: 'grid',
        styles: { fontSize: 9 },
        headStyles: { fillColor: [30, 35, 80] },
        head: [['Summary', '']],
        body: summaryRows.map(([k, v]) => [k, k.startsWith('Amount') ? rs(Number(v)) : String(v)]),
        columnStyles: { 1: { halign: 'right' } },
        margin: { left: margin, right: margin },
        tableWidth: 90,
      });

      let y = (doc as any).lastAutoTable.finalY + 8;
      autoTable(doc, {
        startY: y,
        theme: 'striped',
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 35, 80] },
        head: [['Diary', 'Tickets', 'Status', 'Sold', 'Value', 'Allotted on']],
        body: diaryRows.map(r => [r[0], String(r[1]).replace(/–/g, '-'), r[2], r[3], rs(Number(r[4])), r[5]]),
        margin: { left: margin, right: margin },
      });

      y = (doc as any).lastAutoTable.finalY + 8;
      if (tickets.length) {
        autoTable(doc, {
          startY: y,
          theme: 'striped',
          styles: { fontSize: 7 },
          headStyles: { fillColor: [30, 35, 80] },
          head: [['Ticket', 'Buyer', 'Phone', 'Address', 'Diary', 'Date', 'Amount']],
          body: tickets.map(t => [pad(t.lottery_number), t.purchaser_name, t.purchaser_contact,
            (t.purchaser_address ?? '').slice(0, 40), t.diary_id ? String(diaryNumberById.get(t.diary_id) ?? '') : '',
            formatDate(t.purchase_date), rs(t.amount_paid)]),
          margin: { left: margin, right: margin },
        });
      } else {
        doc.setFontSize(10);
        doc.text('No tickets recorded for this issuer yet.', margin, y);
      }

      const pages = doc.getNumberOfPages();
      for (let p = 1; p <= pages; p++) {
        doc.setPage(p);
        doc.setFontSize(8); doc.setTextColor(120);
        doc.text(`Page ${p} of ${pages}`, width / 2, doc.internal.pageSize.getHeight() - 8, { align: 'center' });
      }
      doc.save(`${fileBase}.pdf`);
      toast.success('Report downloaded as PDF');
    } catch (e) {
      toast.error(`Couldn't create the PDF: ${errorMessage(e)}`);
    }
  };

  return (
    <Modal open onClose={onClose} size="xl" title={title}
      description={<>{seasonLabel} · {issuer.contact_number}{issuer.address ? ` · ${issuer.address}` : ''}</>}
      footer={<>
        <button className="btn-secondary btn-md" onClick={exportXlsx} disabled={!tickets}><FileSpreadsheet className="h-4 w-4" /> Excel</button>
        <button className="btn-secondary btn-md" onClick={exportPdf} disabled={!tickets}><Download className="h-4 w-4" /> PDF</button>
        <button className="btn-primary btn-md" onClick={onClose}>Done</button>
      </>}>
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat label="Diaries held" value={formatNumber(issuer.diaries_held)} sub={`${issuer.diaries_paid} paid · ${issuer.diaries_pending} pending`} />
          <MiniStat label="Tickets sold" value={formatNumber(issuer.tickets_sold)} sub={`of ${formatNumber(held.reduce((s, d) => s + d.total_tickets, 0))} in their diaries`} />
          <MiniStat label="Collected" value={formatINR(issuer.amount_collected)} tone="paid" />
          <MiniStat label="Pending" value={formatINR(issuer.amount_pending)} tone={issuer.amount_pending > 0 ? 'pending' : undefined} />
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs text-secondary-500"><span>Collection</span><span className="tabular">{issuer.collection_pct}%</span></div>
          <ProgressBar value={issuer.amount_collected} max={issuer.amount_collected + issuer.amount_pending} tone="paid" />
        </div>

        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'diaries'} className={cx('tab', tab === 'diaries' && 'tab-active')} onClick={() => setTab('diaries')}>
            Diaries ({own.length})
          </button>
          <button role="tab" aria-selected={tab === 'tickets'} className={cx('tab', tab === 'tickets' && 'tab-active')} onClick={() => setTab('tickets')}>
            Tickets sold ({tickets ? formatNumber(tickets.length) : '…'})
          </button>
        </div>

        {tab === 'diaries' ? (
          own.length === 0 ? (
            <EmptyState icon={BookOpen} title="No diaries yet" description="This issuer has not been given any diaries this season." />
          ) : (
            <>
            <ul className="divide-y divide-secondary-100 rounded-xl border border-secondary-200 sm:hidden">
              {own.map(d => (
                <li key={d.diary_id} className="px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-secondary-900 tabular">Diary {d.diary_number}</span>
                    <StatusBadge status={d.status} />
                  </div>
                  <p className="mt-0.5 text-xs text-secondary-500 tabular">
                    {pad(d.ticket_start_range)}–{pad(d.ticket_end_range)} · {d.tickets_sold}/{d.total_tickets} sold · {formatINR(d.expected_amount)}
                  </p>
                  <p className="text-xs text-secondary-400">Allotted {formatDate(d.allotment_date)}</p>
                </li>
              ))}
            </ul>
            <div className="table-wrap hidden max-h-[45vh] overflow-y-auto rounded-xl border border-secondary-200 sm:block">
              <table className="table">
                <thead className="table-header sticky top-0">
                  <tr>
                    <th className="table-header-cell">Diary</th>
                    <th className="table-header-cell">Tickets</th>
                    <th className="table-header-cell">Status</th>
                    <th className="table-header-cell text-right">Sold</th>
                    <th className="table-header-cell text-right">Value</th>
                    <th className="table-header-cell">Allotted on</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {own.map(d => (
                    <tr key={d.diary_id} className="table-row">
                      <td className="table-cell font-semibold text-secondary-900 tabular">{d.diary_number}</td>
                      <td className="table-cell tabular text-secondary-500">{pad(d.ticket_start_range)}–{pad(d.ticket_end_range)}</td>
                      <td className="table-cell"><StatusBadge status={d.status} /></td>
                      <td className="table-cell num">{d.tickets_sold}/{d.total_tickets}</td>
                      <td className="table-cell num">{formatINR(d.expected_amount)}</td>
                      <td className="table-cell whitespace-nowrap">{formatDate(d.allotment_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )
        ) : error ? (
          <ErrorState error={error} onRetry={load} />
        ) : !tickets ? (
          <Loader label="Loading tickets…" />
        ) : tickets.length === 0 ? (
          <EmptyState title="No tickets recorded yet" description="Tickets sold by this issuer will appear here once they are entered." />
        ) : (
          <>
          <ul className="divide-y divide-secondary-100 rounded-xl border border-secondary-200 sm:hidden">
            {tickets.map(t => (
              <li key={t.id} className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold tracking-wider text-secondary-900 tabular">{pad(t.lottery_number)}</span>
                  <span className="text-sm font-medium tabular">{formatINR(t.amount_paid)}</span>
                </div>
                <p className="break-words text-sm text-secondary-800">{t.purchaser_name}</p>
                <p className="text-xs text-secondary-500 tabular">
                  {t.purchaser_contact} · Diary {t.diary_id ? diaryNumberById.get(t.diary_id) ?? '—' : '—'} · {formatDate(t.purchase_date)}
                </p>
              </li>
            ))}
          </ul>
          <div className="table-wrap hidden max-h-[45vh] overflow-y-auto rounded-xl border border-secondary-200 sm:block">
            <table className="table">
              <thead className="table-header sticky top-0">
                <tr>
                  <th className="table-header-cell">Ticket</th>
                  <th className="table-header-cell">Buyer</th>
                  <th className="table-header-cell">Phone</th>
                  <th className="table-header-cell">Diary</th>
                  <th className="table-header-cell">Date</th>
                  <th className="table-header-cell text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {tickets.map(t => (
                  <tr key={t.id} className="table-row">
                    <td className="table-cell font-medium tabular text-secondary-900">{pad(t.lottery_number)}</td>
                    <td className="table-cell">{t.purchaser_name}</td>
                    <td className="table-cell tabular">{t.purchaser_contact}</td>
                    <td className="table-cell tabular">{t.diary_id ? diaryNumberById.get(t.diary_id) ?? '—' : '—'}</td>
                    <td className="table-cell whitespace-nowrap">{formatDate(t.purchase_date)}</td>
                    <td className="table-cell num">{formatINR(t.amount_paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </Modal>
  );
};

const MiniStat: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'paid' | 'pending' }> = ({ label, value, sub, tone }) => (
  <div className={cx('rounded-xl border p-3',
    tone === 'paid' ? 'border-success-200 bg-success-50/60' : tone === 'pending' ? 'border-warning-200 bg-warning-50/60' : 'border-secondary-200 bg-white')}>
    <p className="text-xs font-medium text-secondary-500">{label}</p>
    <p className="mt-0.5 text-lg font-semibold tabular text-secondary-900">{value}</p>
    {sub && <p className="text-xs text-secondary-500">{sub}</p>}
  </div>
);

/* =====================================================================
   Page
   ===================================================================== */

interface StatusChange { diary: DiaryOverview; to: AllotStatus }

const DiaryManagement: React.FC = () => {
  const { db, season, version, canEdit } = useSeason();

  const [stats, setStats] = useState<SeasonStats | null>(null);
  const [diaries, setDiaries] = useState<DiaryOverview[]>([]);
  const [issuers, setIssuers] = useState<IssuerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [tab, setTab] = useState<'diaries' | 'issuers'>('diaries');

  // Diaries tab
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [issuerFilter, setIssuerFilter] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Issuers tab
  const [issuerSearch, setIssuerSearch] = useState('');
  const [issuerSort, setIssuerSort] = useState<IssuerSort>('pending');

  // Modals
  const [allot, setAllot] = useState<{ issuerId?: string; diaries?: string } | null>(null);
  const [issuerModal, setIssuerModal] = useState<{ editing: IssuerSummary | null } | null>(null);
  const [deleting, setDeleting] = useState<IssuerSummary | null>(null);
  const [change, setChange] = useState<StatusChange | null>(null);
  const [bulkPaidOpen, setBulkPaidOpen] = useState(false);
  const [report, setReport] = useState<IssuerSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    setLoadError(null);
    try {
      const [s, d, i] = await Promise.all([getSeasonStats(db), getDiaryOverview(db), getIssuerSummary(db)]);
      setStats(s);
      setDiaries(d);
      setIssuers(i);
      setSelected(prev => {
        const ok = new Set(d.filter(x => isActive(x.status)).map(x => x.diary_id));
        return new Set([...prev].filter(id => ok.has(id)));
      });
    } catch (e) {
      setLoadError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [db]);

  useEffect(() => {
    setSelected(new Set());
    setPage(0);
    setIssuerFilter('');
    load(true);
  }, [load, version, season.id]);

  const refresh = useCallback(() => load(false), [load]);

  useEffect(() => { setPage(0); }, [search, statusFilter, issuerFilter]);

  useEffect(() => {
    if (canEdit) return;
    setSelected(new Set());
    setAllot(null); setIssuerModal(null); setDeleting(null); setChange(null); setBulkPaidOpen(false);
  }, [canEdit]);

  /* ---------- derived ---------- */
  const statusCounts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: diaries.length, available: 0, allotted: 0, fully_sold: 0, paid: 0, returned: 0 };
    diaries.forEach(d => { c[d.status]++; });
    return c;
  }, [diaries]);

  const filteredDiaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const n = /^\d+$/.test(q) ? parseInt(q, 10) : null;
    return diaries.filter(d => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (issuerFilter && d.issuer_id !== issuerFilter) return false;
      if (!q) return true;
      if (n !== null) {
        return String(d.diary_number).startsWith(q) || (n >= d.ticket_start_range && n <= d.ticket_end_range) || (d.issuer_contact ?? '').includes(q);
      }
      return (d.issuer_name ?? '').toLowerCase().includes(q);
    });
  }, [diaries, search, statusFilter, issuerFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredDiaries.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filteredDiaries.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const selectablePageRows = pageRows.filter(d => isActive(d.status));
  const allPageSelected = selectablePageRows.length > 0 && selectablePageRows.every(d => selected.has(d.diary_id));

  const selectedDiaries = useMemo(() => diaries.filter(d => selected.has(d.diary_id)), [diaries, selected]);
  const selectedValue = selectedDiaries.reduce((s, d) => s + d.expected_amount, 0);

  const issuerById = useMemo(() => new Map(issuers.map(i => [i.issuer_id, i])), [issuers]);
  const issuersWithDiaries = useMemo(() => {
    const ids = new Set(diaries.map(d => d.issuer_id).filter(Boolean) as string[]);
    return issuers.filter(i => ids.has(i.issuer_id));
  }, [issuers, diaries]);

  const filteredIssuers = useMemo(() => {
    const q = issuerSearch.trim().toLowerCase();
    const list = q
      ? issuers.filter(i => i.issuer_name.toLowerCase().includes(q) || (i.contact_number ?? '').includes(q) || (i.address ?? '').toLowerCase().includes(q))
      : issuers.slice();
    const byName = (a: IssuerSummary, b: IssuerSummary) => a.issuer_name.localeCompare(b.issuer_name);
    list.sort((a, b) => {
      switch (issuerSort) {
        case 'name': return byName(a, b);
        case 'collected': return b.amount_collected - a.amount_collected || byName(a, b);
        case 'pct': {
          const ah = a.amount_collected + a.amount_pending > 0, bh = b.amount_collected + b.amount_pending > 0;
          if (ah !== bh) return ah ? -1 : 1;
          return a.collection_pct - b.collection_pct || b.amount_pending - a.amount_pending;
        }
        default: return b.amount_pending - a.amount_pending || byName(a, b);
      }
    });
    return list;
  }, [issuers, issuerSearch, issuerSort]);

  /* ---------- actions ---------- */
  const toggleSelect = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const togglePage = () => setSelected(prev => {
    const next = new Set(prev);
    if (allPageSelected) selectablePageRows.forEach(d => next.delete(d.diary_id));
    else selectablePageRows.forEach(d => next.add(d.diary_id));
    return next;
  });

  const openReport = (issuerId: string | null) => {
    const i = issuerId ? issuerById.get(issuerId) : undefined;
    if (i) setReport(i); else toast.error('This issuer could not be found. Try refreshing.');
  };

  const applyStatus = async ({ diary, to }: StatusChange) => {
    if (!canEdit || !diary.allotment_id) return;
    setBusy(true);
    try {
      const { error } = await db.from('diary_allotments')
        .update({ status: to, amount_collected: to === 'paid' ? diary.expected_amount : 0 })
        .eq('id', diary.allotment_id);
      if (error) throw error;
      const msg: Record<AllotStatus, string> = {
        paid: `Diary ${diary.diary_number} marked as paid`,
        fully_sold: `Diary ${diary.diary_number} marked as fully sold`,
        returned: `Diary ${diary.diary_number} marked as returned`,
        allotted: `Diary ${diary.diary_number} moved back to ${diary.issuer_name ?? 'the issuer'}`,
      };
      toast.success(msg[to]);
      setChange(null);
      await refresh();
    } catch (e) {
      toast.error(isUniqueViolation(e)
        ? `Diary ${diary.diary_number} is already with another issuer, so it can't be moved back.`
        : `Couldn't update diary ${diary.diary_number}: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const applyBulkPaid = async () => {
    const rows = selectedDiaries.filter(d => isActive(d.status) && d.allotment_id);
    if (!canEdit || !rows.length) return;
    setBusy(true);
    try {
      // amount_collected differs per diary value (the last diary is smaller) -> group by value
      const groups = new Map<number, string[]>();
      rows.forEach(d => groups.set(d.expected_amount, [...(groups.get(d.expected_amount) ?? []), d.allotment_id!]));
      for (const [amount, ids] of groups) {
        for (const part of chunk(ids)) {
          const { error } = await db.from('diary_allotments')
            .update({ status: 'paid', amount_collected: amount })
            .in('id', part)
            .in('status', ['allotted', 'fully_sold']);
          if (error) throw error;
        }
      }
      toast.success(`Marked ${plural(rows.length, 'diary', 'diaries')} as paid (${formatINR(rows.reduce((s, d) => s + d.expected_amount, 0))})`);
      setSelected(new Set());
      setBulkPaidOpen(false);
      await refresh();
    } catch (e) {
      toast.error(`Couldn't mark diaries as paid: ${errorMessage(e)}`);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const deleteIssuer = async (i: IssuerSummary) => {
    if (!canEdit) return;
    setBusy(true);
    try {
      const { error } = await db.from('issuers').delete().eq('id', i.issuer_id);
      if (error) throw error;
      toast.success(`Issuer ${i.issuer_name} deleted`);
      setDeleting(null);
      setIssuerModal(null);
      if (issuerFilter === i.issuer_id) setIssuerFilter('');
      await refresh();
    } catch (e) {
      toast.error(`Couldn't delete issuer: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const menuFor = (d: DiaryOverview): MenuItem[] => {
    if (!canEdit) {
      return d.issuer_id ? [{ label: 'View issuer report', icon: FileText, onClick: () => openReport(d.issuer_id) }] : [];
    }
    const items: MenuItem[] = actionsFor(d.status).map(a => ({
      label: a.label,
      danger: a.to === 'returned',
      icon: a.to === 'paid' ? CheckCircle2 : a.to === 'returned' ? RotateCcw : a.to === 'fully_sold' ? BookOpen : Clock,
      onClick: () => setChange({ diary: d, to: a.to }),
    }));
    if (d.status === 'available' || d.status === 'returned') {
      items.unshift({ label: d.status === 'returned' ? 'Allot to an issuer' : 'Allot this diary', icon: Plus, onClick: () => setAllot({ diaries: String(d.diary_number) }) });
    }
    if (d.issuer_id) items.push({ label: 'View issuer report', icon: FileText, onClick: () => openReport(d.issuer_id) });
    return items;
  };

  /* ---------- render ---------- */
  const header = (
    <PageHeader
      title="Diaries & issuers"
      description={<>{season.name} ({season.year}) · {formatNumber(season.totalDiaries)} diaries. Allot diaries to issuers and keep track of what has been paid.</>}
      actions={canEdit ? <>
        <button className="btn-primary btn-md" onClick={() => setAllot({})} disabled={loading || !!loadError}><Plus className="h-4 w-4" /> Allot diaries</button>
        <button className="btn-secondary btn-md" onClick={() => setIssuerModal({ editing: null })} disabled={loading || !!loadError}><UserPlus className="h-4 w-4" /> Add issuer</button>
      </> : <span className="badge-neutral">View only · archived season</span>}
    />
  );

  if (loading) return <div className="space-y-6">{header}<Loader label="Loading diaries…" /></div>;
  if (loadError || !stats) return <div className="space-y-6">{header}<ErrorState error={loadError ?? 'No data'} onRetry={() => load(true)} /></div>;

  const withIssuers = stats.diaries_allotted + stats.diaries_fully_sold;

  return (
    <div className="space-y-6">
      {header}

      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-6">
        <Metric label="Not allotted" value={formatNumber(stats.diaries_available)} icon={BookOpen} sub={`of ${formatNumber(stats.total_diaries)} diaries`} />
        <Metric label="With issuers" value={formatNumber(withIssuers)} icon={Users} tone="pending"
          sub={stats.diaries_fully_sold ? `${formatNumber(stats.diaries_fully_sold)} fully sold` : 'Money still to come'} />
        <Metric label="Paid" value={formatNumber(stats.diaries_paid)} icon={CheckCircle2} tone="paid" />
        <Metric label="Returned" value={formatNumber(stats.diaries_returned)} icon={RotateCcw} />
        <Metric label="Collected" value={formatINRShort(stats.amount_collected)} icon={IndianRupee} tone="paid" sub={formatINR(stats.amount_collected)} />
        <Metric label="Pending with issuers" value={formatINRShort(stats.amount_pending)} icon={Clock} tone="pending" sub={formatINR(stats.amount_pending)} />
      </div>

      {/* Tabs */}
      <div className="tabs" role="tablist" aria-label="View">
        <button role="tab" aria-selected={tab === 'diaries'} className={cx('tab', tab === 'diaries' && 'tab-active')} onClick={() => setTab('diaries')}>
          Diaries <span className="ml-1 text-secondary-400 tabular">{formatNumber(diaries.length)}</span>
        </button>
        <button role="tab" aria-selected={tab === 'issuers'} className={cx('tab', tab === 'issuers' && 'tab-active')} onClick={() => setTab('issuers')}>
          Issuers <span className="ml-1 text-secondary-400 tabular">{formatNumber(issuers.length)}</span>
        </button>
      </div>

      {tab === 'diaries' ? (
        <div className="card overflow-hidden">
          {/* Filters */}
          <div className="space-y-3 border-b border-secondary-100 p-4">
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-400" />
                <input className="input pl-9" type="search" placeholder="Diary number, ticket number or issuer name"
                  value={search} onChange={e => setSearch(e.target.value)} aria-label="Search diaries" />
              </div>
              <select className="input sm:w-64" value={issuerFilter} onChange={e => setIssuerFilter(e.target.value)} aria-label="Filter by issuer">
                <option value="">All issuers</option>
                {issuersWithDiaries.map(i => <option key={i.issuer_id} value={i.issuer_id}>{i.issuer_name}</option>)}
              </select>
            </div>
            <div className="-mx-4 overflow-x-auto px-4">
              <div className="flex w-max gap-2" role="group" aria-label="Filter by status">
                {STATUS_FILTERS.map(s => (
                  <button key={s} aria-pressed={statusFilter === s} onClick={() => setStatusFilter(s)}
                    className={cx('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors',
                      statusFilter === s ? 'border-primary-800 bg-primary-800 text-white' : 'border-secondary-200 bg-white text-secondary-600 hover:border-secondary-300 hover:text-secondary-900')}>
                    {s === 'all' ? 'All' : DIARY_STATUS[s].label}
                    <span className={cx('tabular text-xs', statusFilter === s ? 'text-white/70' : 'text-secondary-400')}>{formatNumber(statusCounts[s])}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Bulk bar */}
          {canEdit && selected.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-accent/30 bg-accent-soft px-4 py-2.5 text-sm text-accent-ink">
              <span className="font-medium">{plural(selected.size, 'diary', 'diaries')} selected · <span className="tabular">{formatINR(selectedValue)}</span></span>
              <div className="flex gap-2">
                <button className="btn-ghost btn-sm" onClick={() => setSelected(new Set())}><X className="h-3.5 w-3.5" /> Clear</button>
                <button className="btn-primary btn-sm" onClick={() => setBulkPaidOpen(true)}><CheckCircle2 className="h-3.5 w-3.5" /> Mark paid</button>
              </div>
            </div>
          )}

          {filteredDiaries.length === 0 ? (
            <EmptyState icon={Search} title="No diaries match"
              description="Try a different number or name, or clear the filters."
              action={<button className="btn-secondary btn-sm" onClick={() => { setSearch(''); setStatusFilter('all'); setIssuerFilter(''); }}>Clear filters</button>} />
          ) : (
            <>
              {/* Desktop table */}
              <div className="table-wrap hidden md:block">
                <table className="table">
                  <thead className="table-header">
                    <tr>
                      {canEdit && <th className="table-header-cell w-10">
                        <input type="checkbox" className="h-4 w-4 rounded border-secondary-300 accent-primary-800"
                          checked={allPageSelected} disabled={selectablePageRows.length === 0} onChange={togglePage}
                          aria-label="Select all diaries on this page that can be marked paid" />
                      </th>}
                      <th className="table-header-cell">Diary</th>
                      <th className="table-header-cell">Tickets</th>
                      <th className="table-header-cell">Issuer</th>
                      <th className="table-header-cell">Status</th>
                      <th className="table-header-cell">Sold</th>
                      <th className="table-header-cell text-right">Value</th>
                      <th className="table-header-cell">Allotted on</th>
                      <th className="table-header-cell w-12"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="table-body">
                    {pageRows.map(d => {
                      const canSelect = canEdit && isActive(d.status);
                      return (
                        <tr key={d.diary_id} className={cx('table-row', selected.has(d.diary_id) && 'bg-accent-soft/50')}>
                          {canEdit && <td className="table-cell">
                            {canSelect && (
                              <input type="checkbox" className="h-4 w-4 rounded border-secondary-300 accent-primary-800"
                                checked={selected.has(d.diary_id)} onChange={() => toggleSelect(d.diary_id)} aria-label={`Select diary ${d.diary_number}`} />
                            )}
                          </td>}
                          <td className="table-cell font-semibold text-secondary-900 tabular">{d.diary_number}</td>
                          <td className="table-cell whitespace-nowrap tabular text-secondary-500">{pad(d.ticket_start_range)}–{pad(d.ticket_end_range)}</td>
                          <td className="table-cell">
                            {d.issuer_name ? (
                              <button className="text-left hover:underline" onClick={() => openReport(d.issuer_id)}>
                                <span className="block font-medium text-secondary-800">{d.issuer_name}</span>
                                {d.issuer_contact && <span className="block text-xs text-secondary-500 tabular">{d.issuer_contact}</span>}
                              </button>
                            ) : <span className="text-secondary-400">—</span>}
                          </td>
                          <td className="table-cell"><StatusBadge status={d.status} /></td>
                          <td className="table-cell">
                            <div className="w-24">
                              <span className="text-xs tabular text-secondary-600">{d.tickets_sold}/{d.total_tickets}</span>
                              <ProgressBar value={d.tickets_sold} max={d.total_tickets} className="mt-1 h-1" tone={d.tickets_sold >= d.total_tickets ? 'paid' : 'accent'} />
                            </div>
                          </td>
                          <td className="table-cell num">{formatINR(d.expected_amount)}</td>
                          <td className="table-cell whitespace-nowrap">{formatDate(d.allotment_date)}</td>
                          <td className="table-cell text-right"><RowMenu items={menuFor(d)} label={`Actions for diary ${d.diary_number}`} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile list */}
              <ul className="divide-y divide-secondary-100 md:hidden">
                {pageRows.map(d => (
                  <li key={d.diary_id} className={cx('flex gap-3 px-4 py-3', selected.has(d.diary_id) && 'bg-accent-soft/50')}>
                    {canEdit && <div className="w-5 pt-1">
                      {isActive(d.status) && (
                        <input type="checkbox" className="h-4 w-4 rounded border-secondary-300 accent-primary-800"
                          checked={selected.has(d.diary_id)} onChange={() => toggleSelect(d.diary_id)} aria-label={`Select diary ${d.diary_number}`} />
                      )}
                    </div>}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-secondary-900">Diary {d.diary_number}</p>
                        <StatusBadge status={d.status} />
                      </div>
                      <p className="text-xs tabular text-secondary-500">{pad(d.ticket_start_range)}–{pad(d.ticket_end_range)} · {formatINR(d.expected_amount)}</p>
                      <p className="mt-1 truncate text-sm text-secondary-700">
                        {d.issuer_name ?? <span className="text-secondary-400">Not allotted</span>}
                        {d.allotment_date && <span className="text-xs text-secondary-500"> · {formatDate(d.allotment_date)}</span>}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <ProgressBar value={d.tickets_sold} max={d.total_tickets} className="h-1 flex-1" tone={d.tickets_sold >= d.total_tickets ? 'paid' : 'accent'} />
                        <span className="text-xs tabular text-secondary-500">{d.tickets_sold}/{d.total_tickets} sold</span>
                      </div>
                    </div>
                    <div className="-mr-2 shrink-0"><RowMenu items={menuFor(d)} label={`Actions for diary ${d.diary_number}`} /></div>
                  </li>
                ))}
              </ul>

              {/* Pagination */}
              <div className="flex items-center justify-between gap-3 border-t border-secondary-100 px-4 py-3 text-sm text-secondary-500">
                <span className="tabular">
                  {formatNumber(safePage * PAGE_SIZE + 1)}–{formatNumber(Math.min(filteredDiaries.length, (safePage + 1) * PAGE_SIZE))} of {formatNumber(filteredDiaries.length)}
                </span>
                <div className="flex items-center gap-1">
                  <button className="btn-secondary btn-sm" onClick={() => setPage(safePage - 1)} disabled={safePage === 0} aria-label="Previous page">
                    <ChevronLeft className="h-4 w-4" /><span className="hidden sm:inline">Previous</span>
                  </button>
                  <span className="px-2 tabular">Page {safePage + 1} of {pageCount}</span>
                  <button className="btn-secondary btn-sm" onClick={() => setPage(safePage + 1)} disabled={safePage >= pageCount - 1} aria-label="Next page">
                    <span className="hidden sm:inline">Next</span><ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-secondary-100 p-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-400" />
              <input className="input pl-9" type="search" placeholder="Name, phone or address" value={issuerSearch}
                onChange={e => setIssuerSearch(e.target.value)} aria-label="Search issuers" />
            </div>
            <select className="input sm:w-60" value={issuerSort} onChange={e => setIssuerSort(e.target.value as IssuerSort)} aria-label="Sort issuers">
              <option value="pending">Most money pending first</option>
              <option value="pct">Lowest collection first</option>
              <option value="collected">Most collected first</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </div>

          {issuers.length === 0 ? (
            <EmptyState icon={Users} title="No issuers yet" description="Add the volunteers who will sell tickets, then allot diaries to them."
              action={canEdit && <button className="btn-primary btn-sm" onClick={() => setIssuerModal({ editing: null })}><UserPlus className="h-4 w-4" /> Add issuer</button>} />
          ) : filteredIssuers.length === 0 ? (
            <EmptyState icon={Search} title="No issuers match" description="Try a different name or phone number." />
          ) : (
            <>
              <div className="table-wrap hidden lg:block">
                <table className="table">
                  <thead className="table-header">
                    <tr>
                      <th className="table-header-cell">Issuer</th>
                      <th className="table-header-cell text-right">Diaries</th>
                      <th className="table-header-cell text-right">Paid</th>
                      <th className="table-header-cell text-right">Pending</th>
                      <th className="table-header-cell text-right">Tickets sold</th>
                      <th className="table-header-cell text-right">Collected</th>
                      <th className="table-header-cell text-right">Pending ₹</th>
                      <th className="table-header-cell w-40">Collection</th>
                      <th className="table-header-cell w-32"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="table-body">
                    {filteredIssuers.map(i => (
                      <tr key={i.issuer_id} className="table-row">
                        <td className="table-cell">
                          <button className="text-left hover:underline" onClick={() => setReport(i)}>
                            <span className="block font-medium text-secondary-900">{i.issuer_name}</span>
                            <span className="block text-xs tabular text-secondary-500">{i.contact_number}</span>
                          </button>
                        </td>
                        <td className="table-cell num">{formatNumber(i.diaries_held)}</td>
                        <td className="table-cell num">{formatNumber(i.diaries_paid)}</td>
                        <td className="table-cell num">{formatNumber(i.diaries_pending)}</td>
                        <td className="table-cell num">{formatNumber(i.tickets_sold)}</td>
                        <td className="table-cell num">{formatINR(i.amount_collected)}</td>
                        <td className={cx('table-cell num', i.amount_pending > 0 && 'font-semibold text-warning-800')}>{formatINR(i.amount_pending)}</td>
                        <td className="table-cell">
                          {i.amount_collected + i.amount_pending > 0 ? (
                            <div className="flex items-center gap-2">
                              <ProgressBar value={i.amount_collected} max={i.amount_collected + i.amount_pending} tone="paid" className="h-1.5 flex-1" />
                              <span className="w-10 text-right text-xs tabular text-secondary-600">{Math.round(i.collection_pct)}%</span>
                            </div>
                          ) : <span className="text-xs text-secondary-400">No diaries</span>}
                        </td>
                        <td className="table-cell">
                          <div className="flex justify-end gap-0.5">
                            {canEdit && <button className="btn-icon" title="Allot diaries" aria-label={`Allot diaries to ${i.issuer_name}`} onClick={() => setAllot({ issuerId: i.issuer_id })}><Plus className="h-4 w-4" /></button>}
                            <button className="btn-icon" title="View report" aria-label={`View report for ${i.issuer_name}`} onClick={() => setReport(i)}><FileText className="h-4 w-4" /></button>
                            {canEdit && <button className="btn-icon" title="Edit issuer" aria-label={`Edit ${i.issuer_name}`} onClick={() => setIssuerModal({ editing: i })}><Pencil className="h-4 w-4" /></button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="divide-y divide-secondary-100 lg:hidden">
                {filteredIssuers.map(i => (
                  <li key={i.issuer_id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <button className="min-w-0 text-left" onClick={() => setReport(i)}>
                        <p className="truncate font-semibold text-secondary-900">{i.issuer_name}</p>
                        <p className="text-xs tabular text-secondary-500">{i.contact_number}</p>
                      </button>
                      <div className="-mr-2 flex shrink-0">
                        {canEdit && <button className="btn-icon" aria-label={`Allot diaries to ${i.issuer_name}`} onClick={() => setAllot({ issuerId: i.issuer_id })}><Plus className="h-4 w-4" /></button>}
                        <button className="btn-icon" aria-label={`View report for ${i.issuer_name}`} onClick={() => setReport(i)}><FileText className="h-4 w-4" /></button>
                        {canEdit && <button className="btn-icon" aria-label={`Edit ${i.issuer_name}`} onClick={() => setIssuerModal({ editing: i })}><Pencil className="h-4 w-4" /></button>}
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-secondary-600">
                      {plural(i.diaries_held, 'diary', 'diaries')} · {i.diaries_paid} paid · {formatNumber(i.tickets_sold)} tickets sold
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <ProgressBar value={i.amount_collected} max={i.amount_collected + i.amount_pending} tone="paid" className="h-1.5 flex-1" />
                      <span className="text-xs tabular text-secondary-600">{Math.round(i.collection_pct)}%</span>
                    </div>
                    <p className="mt-1 flex justify-between text-xs tabular">
                      <span className="text-success-700">{formatINR(i.amount_collected)} collected</span>
                      <span className={i.amount_pending > 0 ? 'font-semibold text-warning-800' : 'text-secondary-500'}>{formatINR(i.amount_pending)} pending</span>
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {/* ---------- Modals ---------- */}
      <AllotModal
        open={canEdit && !!allot}
        onClose={() => setAllot(null)}
        db={db}
        season={season}
        issuers={issuers}
        diaries={diaries}
        initialIssuerId={allot?.issuerId}
        initialDiaries={allot?.diaries}
        onDone={refresh}
      />

      <IssuerModal
        open={canEdit && !!issuerModal}
        onClose={() => setIssuerModal(null)}
        db={db}
        editing={issuerModal?.editing ?? null}
        issuers={issuers}
        onSaved={refresh}
        onDelete={i => setDeleting(i)}
      />

      <ReportModal issuer={report} onClose={() => setReport(null)} db={db} season={season} diaries={diaries} />

      {/* Status change confirmation */}
      {canEdit && change && (() => {
        const { diary: d, to } = change;
        const who = d.issuer_name ?? 'the issuer';
        const amount = formatINR(d.expected_amount);
        const content: Record<AllotStatus, { title: string; body: React.ReactNode; cta: string; danger?: boolean }> = {
          paid: {
            title: `Mark diary ${d.diary_number} as paid?`,
            body: <>{who} has paid <strong>{amount}</strong> for this diary. It will be counted as collected and removed from their pending amount.</>,
            cta: `Mark paid (${amount})`,
          },
          fully_sold: {
            title: `Mark diary ${d.diary_number} as fully sold?`,
            body: <>All tickets in this diary have been sold by {who}. The {amount} will still show as pending until you mark it paid.
              {d.tickets_sold < d.total_tickets && <span className="mt-2 block text-warning-800">Only {d.tickets_sold} of {d.total_tickets} tickets have been entered so far.</span>}</>,
            cta: 'Mark fully sold',
          },
          returned: {
            title: `Take back diary ${d.diary_number} from ${who}?`,
            body: <>The diary will be marked as returned to the trust. It will no longer count towards {who}'s pending amount, and you can allot it to someone else.
              {d.tickets_sold > 0 && <span className="mt-2 block text-warning-800">{d.tickets_sold} ticket{d.tickets_sold === 1 ? ' is' : 's are'} already recorded from this diary. Those sales are kept as they are.</span>}</>,
            cta: 'Mark returned',
            danger: true,
          },
          allotted: {
            title: `Move diary ${d.diary_number} back to ${who}?`,
            body: d.status === 'paid'
              ? <>This diary will no longer count as paid. <strong>{amount}</strong> moves from collected back to pending with {who}.</>
              : d.status === 'returned'
                ? <>The diary will be given back to {who} and {amount} will count as pending with them again.</>
                : <>The diary will show as with {who} (not fully sold). Nothing changes in the amounts.</>,
            cta: 'Move back',
            danger: d.status === 'paid',
          },
        };
        const c = content[to];
        return (
          <Modal open onClose={() => !busy && setChange(null)} size="sm" title={c.title}
            footer={<>
              <button className="btn-secondary btn-md" onClick={() => setChange(null)} disabled={busy}>Cancel</button>
              <button className={cx(c.danger ? 'btn-danger' : 'btn-primary', 'btn-md')} onClick={() => applyStatus(change)} disabled={busy}>
                {busy ? 'Saving…' : c.cta}
              </button>
            </>}>
            <p className="text-sm leading-relaxed text-secondary-700">{c.body}</p>
          </Modal>
        );
      })()}

      {/* Bulk mark paid */}
      <Modal open={canEdit && bulkPaidOpen} onClose={() => !busy && setBulkPaidOpen(false)} size="md"
        title={`Mark ${plural(selectedDiaries.length, 'diary', 'diaries')} as paid?`}
        footer={<>
          <button className="btn-secondary btn-md" onClick={() => setBulkPaidOpen(false)} disabled={busy}>Cancel</button>
          <button className="btn-primary btn-md" onClick={applyBulkPaid} disabled={busy || selectedDiaries.length === 0}>
            {busy ? 'Saving…' : `Mark paid (${formatINR(selectedValue)})`}
          </button>
        </>}>
        <div className="space-y-3 text-sm text-secondary-700">
          <p><strong className="tabular">{formatINR(selectedValue)}</strong> will be counted as collected for these diaries.</p>
          <ul className="max-h-60 divide-y divide-secondary-100 overflow-y-auto rounded-lg border border-secondary-200">
            {selectedDiaries.map(d => (
              <li key={d.diary_id} className="flex justify-between gap-3 px-3 py-2">
                <span><span className="font-medium tabular text-secondary-900">Diary {d.diary_number}</span> · {d.issuer_name}</span>
                <span className="tabular">{formatINR(d.expected_amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      </Modal>

      {/* Delete issuer */}
      {canEdit && deleting && (() => {
        const blocked = deleting.diaries_held > 0 || deleting.tickets_sold > 0;
        return (
          <Modal open onClose={() => !busy && setDeleting(null)} size="sm"
            title={blocked ? `${deleting.issuer_name} can't be deleted yet` : `Delete ${deleting.issuer_name}?`}
            footer={<>
              <button className="btn-secondary btn-md" onClick={() => setDeleting(null)} disabled={busy}>{blocked ? 'Close' : 'Cancel'}</button>
              {!blocked && (
                <button className="btn-danger btn-md" onClick={() => deleteIssuer(deleting)} disabled={busy}>{busy ? 'Deleting…' : 'Delete issuer'}</button>
              )}
            </>}>
            {blocked ? (
              <div className="space-y-2 text-sm leading-relaxed text-secondary-700">
                <p>
                  Deleting an issuer also deletes everything recorded under them. {deleting.issuer_name} still has{' '}
                  {deleting.diaries_held > 0 && <strong>{plural(deleting.diaries_held, 'diary', 'diaries')} (including paid ones)</strong>}
                  {deleting.diaries_held > 0 && deleting.tickets_sold > 0 && ' and '}
                  {deleting.tickets_sold > 0 && <strong>{plural(deleting.tickets_sold, 'ticket sale')}</strong>}.
                </p>
                <p>To protect these records, mark their diaries as returned and move their ticket sales to another issuer first.</p>
              </div>
            ) : (
              <p className="text-sm leading-relaxed text-secondary-700">
                {deleting.issuer_name} ({deleting.contact_number}) will be removed from the issuer list for {season.name}, along with their history of returned diaries. This can't be undone.
              </p>
            )}
          </Modal>
        );
      })()}
    </div>
  );
};

export default DiaryManagement;
