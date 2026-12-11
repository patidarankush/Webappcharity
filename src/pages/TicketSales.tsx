import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  AlertTriangle,
  BookOpen,
  Ticket,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useSearchParams } from 'react-router-dom';
import { useSeason, SeasonDb } from '../contexts/SeasonContext';
import { CheckCircle2 } from 'lucide-react';
import { useSpeech, getVoiceLang, spokenToDigits, VoiceLang } from '../lib/speech';
import { VoiceButton, VoiceLangToggle } from '../components/VoiceButton';
import type { SeasonConfig } from '../config/seasons';
import { formatLotteryNumber } from '../lib/supabase';
import { diaryForTicket as sharedDiaryForTicket, ticketRangeForDiary as sharedTicketRange } from '../lib/diary';
import {
  DiaryOverview,
  fetchAll,
  formatDate,
  formatINR,
  formatNumber,
  errorMessage,
} from '../lib/data';
import {
  PageHeader,
  StatusBadge,
  Modal,
  EmptyState,
  Loader,
  ErrorState,
  Field,
  cx,
} from '../components/ui';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

interface IssuerOption {
  id: string;
  issuer_name: string;
  contact_number: string | null;
}

interface SaleRow {
  id: string;
  lottery_number: number;
  purchaser_name: string;
  purchaser_contact: string;
  purchaser_address: string | null;
  issuer_id: string | null;
  diary_id: string | null;
  purchase_date: string;
  amount_paid: number;
  created_at: string;
  issuer: { id: string; issuer_name: string; contact_number: string | null } | null;
  diary: { id: string; diary_number: number } | null;
}

type SortKey = 'recent' | 'number';

interface Filters {
  search: string;
  issuerId: string;
  dateFrom: string;
  dateTo: string;
  sort: SortKey;
}

const PAGE_SIZE = 50;
const SALE_SELECT =
  'id, lottery_number, purchaser_name, purchaser_contact, purchaser_address, issuer_id, diary_id, purchase_date, amount_paid, created_at, issuer:issuers(id, issuer_name, contact_number), diary:diaries(id, diary_number)';

/* ------------------------------------------------------------------ */
/* Season-aware ticket/diary maths (no hardcoded structure)            */
/* ------------------------------------------------------------------ */

// Shared rules (last diary = 3 tickets) live in lib/diary.ts
const diaryForTicket = (n: number, s: SeasonConfig) => sharedDiaryForTicket(s, n);
const ticketRangeForDiary = (d: number, s: SeasonConfig) => sharedTicketRange(s, d);

/** Returns the ticket number if the text is a valid lottery number for this season. */
const parseTicket = (raw: string, s: SeasonConfig): number | null => {
  const t = raw.trim();
  if (!/^\d{1,5}$/.test(t)) return null;
  const n = parseInt(t, 10);
  return n >= 1 && n <= s.totalTickets ? n : null;
};

const todayLocal = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time

const num = (v: unknown) => (v == null ? 0 : Number(v));

/** Apply the list filters to a ticket_sales query (server side). */
function applyFilters(q: any, f: Filters, s: SeasonConfig) {
  const term = f.search.trim();
  if (term) {
    const compact = term.replace(/[\s-]/g, '');
    const diaryMatch = /^d(?:iary)?\s*#?\s*(\d{1,5})$/i.exec(term);
    if (diaryMatch) {
      const d = parseInt(diaryMatch[1], 10);
      if (d >= 1 && d <= s.totalDiaries) {
        const r = ticketRangeForDiary(d, s);
        q = q.gte('lottery_number', r.start).lte('lottery_number', r.end);
      } else {
        q = q.eq('lottery_number', -1); // no such diary: no results
      }
    } else if (/^\+?\d+$/.test(compact)) {
      const digits = compact.replace('+', '');
      if (digits.length <= 5) {
        q = q.eq('lottery_number', parseInt(digits, 10));
      } else {
        q = q.ilike('purchaser_contact', `%${digits}%`);
      }
    } else {
      // Strip characters that have meaning in PostgREST filter syntax.
      const safe = term.replace(/[,()*%\\:"']/g, ' ').replace(/\s+/g, ' ').trim();
      if (safe) q = q.or(`purchaser_name.ilike.*${safe}*,purchaser_contact.ilike.*${safe}*`);
    }
  }
  if (f.issuerId) q = q.eq('issuer_id', f.issuerId);
  if (f.dateFrom) q = q.gte('purchase_date', f.dateFrom);
  if (f.dateTo) q = q.lte('purchase_date', f.dateTo);
  return q;
}

function applySort(q: any, sort: SortKey) {
  return sort === 'number'
    ? q.order('lottery_number', { ascending: true })
    : q.order('created_at', { ascending: false }).order('lottery_number', { ascending: false });
}

const normaliseSale = (r: any): SaleRow => ({
  ...r,
  amount_paid: num(r.amount_paid),
  issuer: Array.isArray(r.issuer) ? r.issuer[0] ?? null : r.issuer ?? null,
  diary: Array.isArray(r.diary) ? r.diary[0] ?? null : r.diary ?? null,
});

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/* ------------------------------------------------------------------ */
/* Lottery-number lookup (diary + duplicate check)                     */
/* ------------------------------------------------------------------ */

interface LookupResult {
  lottery: number;
  diaryNumber: number;
  diary: DiaryOverview | null;
  duplicate: { id: string; purchaser_name: string } | null;
}

async function lookupTicket(db: SeasonDb, lottery: number, s: SeasonConfig): Promise<LookupResult> {
  const diaryNumber = diaryForTicket(lottery, s);
  const [dRes, tRes] = await Promise.all([
    db.from('diary_overview').select('*').eq('diary_number', diaryNumber).maybeSingle(),
    db.from('ticket_sales').select('id, purchaser_name').eq('lottery_number', lottery).maybeSingle(),
  ]);
  if (dRes.error) throw dRes.error;
  if (tRes.error) throw tRes.error;
  const d = dRes.data as any;
  return {
    lottery,
    diaryNumber,
    diary: d
      ? { ...d, tickets_sold: num(d.tickets_sold), total_tickets: num(d.total_tickets), expected_amount: num(d.expected_amount) }
      : null,
    duplicate: (tRes.data as any) ?? null,
  };
}

/** Why the chosen issuer can't record a ticket from this diary (or null if it matches). */
function issuerMismatch(diary: DiaryOverview, issuerId: string): string | null {
  const allotted = diary.issuer_id && diary.status !== 'available' && diary.status !== 'returned';
  if (!allotted) return `Diary ${diary.diary_number} is not allotted to any issuer. Allot it in Diaries & issuers first.`;
  if (!issuerId) return null; // "choose an issuer" is reported separately
  if (issuerId !== diary.issuer_id) return `Diary ${diary.diary_number} is allotted to ${diary.issuer_name?.trim()}. Check the issuer on the coupon.`;
  return null;
}

/* ------------------------------------------------------------------ */
/* Record / edit sale modal                                            */
/* ------------------------------------------------------------------ */

interface FormValues {
  lottery: string;
  purchaser_name: string;
  purchaser_contact: string;
  purchaser_address: string;
  issuer_id: string;
  purchase_date: string;
}

type FormErrors = Partial<Record<keyof FormValues, string>>;

const SaleFormModal: React.FC<{
  open: boolean;
  editing: SaleRow | null;
  /** Suggested ticket number for a new sale */
  suggestedLottery?: string;
  issuers: IssuerOption[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ open, editing, suggestedLottery, issuers, onClose, onSaved }) => {
  const { db, season, canEdit } = useSeason();

  const blank = useCallback(
    (): FormValues => ({
      lottery: suggestedLottery ?? '',
      purchaser_name: '',
      purchaser_contact: '',
      purchaser_address: '',
      issuer_id: '',
      purchase_date: todayLocal(),
    }),
    [season.ticketPrice, suggestedLottery]
  );

  const [values, setValues] = useState<FormValues>(blank);
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [stickyNext, setStickyNext] = useState(false);
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lotteryTouched, setLotteryTouched] = useState(false);

  const reqRef = useRef(0);
  const autoFilledFor = useRef<number | null>(null);
  const lotteryRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const speech = useSpeech();
  const [voiceLang, setVoiceLangState] = useState<VoiceLang>(getVoiceLang);
  type VoiceField = 'lottery' | 'purchaser_name' | 'purchaser_address' | 'purchaser_contact';
  const VOICE_LABEL: Record<VoiceField, string> = {
    lottery: 'Lottery number', purchaser_name: 'Name', purchaser_address: 'Address', purchaser_contact: 'Mobile',
  };
  const voice = (id: VoiceField, label: string) => ({
    label,
    listening: speech.listeningId === id,
    onStop: speech.stop,
    onStart: () => {
      // Name / address: speech is added after whatever is already typed.
      // Each live update replaces the spoken part, so the field always shows exactly what is understood.
      const base = id === 'purchaser_name' || id === 'purchaser_address' ? values[id].trim() : '';
      speech.start(id, voiceLang, (text, final) => {
        if (id === 'lottery') {
          const d = spokenToDigits(text).slice(0, 5);
          if (d) setValues(v => ({ ...v, lottery: d }));
          if (final) setLotteryTouched(true);
        } else if (id === 'purchaser_contact') {
          const all = spokenToDigits(text);
          const d = all.length > 10 ? all.slice(-10) : all; // drop a spoken "+91" prefix
          if (d) setValues(v => ({ ...v, purchaser_contact: d }));
        } else {
          setValues(v => ({ ...v, [id]: base ? `${base} ${text}` : text }));
        }
        if (final) setErrors(er => ({ ...er, [id]: undefined }));
      });
    },
  });
  const listeningField = speech.listeningId as VoiceField | null;
  const listenCls = (id: VoiceField) => speech.listeningId === id && '!border-danger-400 !shadow-[0_0_0_4px_rgba(201,58,58,0.15)] bg-danger-50/30';

  // Reset whenever the modal opens.
  useEffect(() => {
    if (!open) { speech.cancel(); return; }
    if (editing) {
      setValues({
        lottery: formatLotteryNumber(editing.lottery_number),
        purchaser_name: editing.purchaser_name ?? '',
        purchaser_contact: editing.purchaser_contact ?? '',
        purchaser_address: editing.purchaser_address ?? '',
        issuer_id: editing.issuer_id ?? '',
        purchase_date: editing.purchase_date ?? todayLocal(),
      });
      autoFilledFor.current = diaryForTicket(editing.lottery_number, season);
      setLotteryTouched(true);
    } else {
      setValues(blank());
      autoFilledFor.current = null;
      setLotteryTouched(false);
    }
    setErrors({});
    setSubmitted(false);
    setStickyNext(false);
    setLookup(null);
    setLookupError(null);
    const t = setTimeout(() => (editing ? nameRef.current : lotteryRef.current)?.focus(), 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  const lotteryNumber = parseTicket(values.lottery, season);

  // Instant diary lookup as the lottery number is typed.
  useEffect(() => {
    if (!open) return;
    const id = ++reqRef.current;
    if (lotteryNumber == null) {
      setLookup(null);
      setLookupLoading(false);
      setLookupError(null);
      return;
    }
    setLookupLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await lookupTicket(db, lotteryNumber, season);
        if (id !== reqRef.current) return;
        setLookup(res);
        setLookupError(null);
      } catch (e) {
        if (id !== reqRef.current) return;
        setLookup(null);
        setLookupError(errorMessage(e));
      } finally {
        if (id === reqRef.current) setLookupLoading(false);
      }
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotteryNumber, open, db, season.id]);

  const set = (k: keyof FormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target.value;
    setValues(v => ({ ...v, [k]: value }));
    if (errors[k]) setErrors(er => ({ ...er, [k]: undefined }));
  };

  const duplicate = lookup && lookup.lottery === lotteryNumber && lookup.duplicate && lookup.duplicate.id !== editing?.id
    ? lookup.duplicate
    : null;

  const lotteryLiveError = (() => {
    if (!lotteryTouched && !submitted) return undefined;
    if (!values.lottery.trim()) return submitted ? 'Enter the lottery number' : undefined;
    if (lotteryNumber == null) return `Enter a number from ${formatLotteryNumber(1)} to ${formatLotteryNumber(season.totalTickets)}`;
    if (duplicate) return `Ticket ${formatLotteryNumber(lotteryNumber)} is already recorded (sold to ${duplicate.purchaser_name})`;
    if (lookup && lookup.lottery === lotteryNumber && !lookup.diary) return `Diary ${lookup.diaryNumber} was not found in ${season.name}`;
    return undefined;
  })();

  const validate = (v: FormValues): FormErrors => {
    const e: FormErrors = {};
    if (!v.purchaser_name.trim()) e.purchaser_name = 'Enter the purchaser’s name';
    const phone = v.purchaser_contact.trim();
    if (!phone) e.purchaser_contact = 'Enter the mobile number';
    else if (!/^[6-9]\d{9}$/.test(phone)) e.purchaser_contact = 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9';
    if (!v.issuer_id) e.issuer_id = 'Choose who sold this ticket';
    if (!v.purchase_date) e.purchase_date = 'Choose the date of sale';
    return e;
  };

  const submit = async (andNext: boolean) => {
    if (saving || !canEdit) return;
    setSubmitted(true);
    setLotteryTouched(true);
    const fieldErrors = validate(values);
    setErrors(fieldErrors);
    if (lotteryNumber == null) {
      lotteryRef.current?.focus();
      return;
    }

    setSaving(true);
    try {
      // Always re-check with fresh data: another volunteer may have just recorded this ticket.
      const fresh = await lookupTicket(db, lotteryNumber, season);
      setLookup(fresh);
      if (fresh.duplicate && fresh.duplicate.id !== editing?.id) {
        lotteryRef.current?.focus();
        return;
      }
      if (!fresh.diary) {
        lotteryRef.current?.focus();
        return;
      }
      // Double verification: chosen issuer must be the one this diary is allotted to.
      const issuerProblem = issuerMismatch(fresh.diary, values.issuer_id);
      if (issuerProblem && !fieldErrors.issuer_id) fieldErrors.issuer_id = issuerProblem;
      setErrors({ ...fieldErrors });
      if (Object.keys(fieldErrors).length) {
        const first = Object.keys(fieldErrors)[0];
        document.getElementById(`sale-${first}`)?.focus();
        return;
      }

      const payload = {
        lottery_number: lotteryNumber,
        purchaser_name: values.purchaser_name.trim(),
        purchaser_contact: values.purchaser_contact.trim(),
        purchaser_address: values.purchaser_address.trim() || null,
        issuer_id: values.issuer_id,
        diary_id: fresh.diary.diary_id,
        purchase_date: values.purchase_date,
        amount_paid: season.ticketPrice, // fixed coupon price
      };

      const { error } = editing
        ? await db.from('ticket_sales').update(payload).eq('id', editing.id)
        : await db.from('ticket_sales').insert([payload]);

      if (error) {
        if ((error as any).code === '23505') {
          setLookup({ ...fresh, duplicate: { id: 'unknown', purchaser_name: 'someone else' } });
          lotteryRef.current?.focus();
          return;
        }
        throw error;
      }

      toast.success(`${editing ? 'Sale updated' : 'Sale recorded'}: ticket ${formatLotteryNumber(lotteryNumber)}`);
      onSaved();

      if (andNext && !editing) {
        const next = lotteryNumber + 1 <= season.totalTickets ? formatLotteryNumber(lotteryNumber + 1) : '';
        setValues(v => ({
          ...v,
          lottery: next,
          purchaser_name: '',
          purchaser_contact: '',
          purchaser_address: '',
        }));
        setErrors({});
        setSubmitted(false);
        setStickyNext(true);
        setTimeout(() => (next ? nameRef.current : lotteryRef.current)?.focus(), 30);
      } else {
        onClose();
      }
    } catch (e) {
      toast.error(`Couldn’t save the sale: ${errorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const onFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement;
    if (target.tagName === 'TEXTAREA' && !(e.ctrlKey || e.metaKey)) return;
    if (target.tagName === 'BUTTON') return;
    e.preventDefault();
    submit(!editing && (stickyNext || e.shiftKey));
  };

  const diary = lookup && lookup.lottery === lotteryNumber ? lookup.diary : null;
  const diaryNumber = lotteryNumber != null ? diaryForTicket(lotteryNumber, season) : null;
  const range = diaryNumber != null ? ticketRangeForDiary(diaryNumber, season) : null;
  const noIssuer = diary && (!diary.issuer_id || diary.status === 'available' || diary.status === 'returned');
  const liveIssuerProblem = diary ? issuerMismatch(diary, values.issuer_id) : null;
  const issuerVerified = !!diary && !!values.issuer_id && !liveIssuerProblem;

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={editing ? `Edit sale of ticket ${formatLotteryNumber(editing.lottery_number)}` : 'Record a sale'}
      description={editing ? undefined : `${season.name} · one ticket at a time`}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
            <button type="button" className={cx('btn-secondary btn-md', stickyNext ? 'flex-1 sm:flex-none' : 'hidden sm:inline-flex')} onClick={onClose} disabled={saving}>
              {stickyNext ? 'Done' : 'Cancel'}
            </button>
            {!editing && (
              <button type="button" className="btn-secondary btn-md flex-1 sm:flex-none" onClick={() => { setStickyNext(true); submit(true); }} disabled={saving}>
                <span className="sm:hidden">Save + next</span><span className="hidden sm:inline">Save and record next</span>
              </button>
            )}
            <button type="button" className="btn-primary btn-md flex-1 sm:flex-none" onClick={() => submit(false)} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {editing ? 'Save changes' : 'Save sale'}
            </button>
        </div>
      }
    >
      <form
        id="sale-form"
        noValidate
        onKeyDown={onFormKeyDown}
        onSubmit={e => { e.preventDefault(); submit(!editing && stickyNext); }}
        className="space-y-4"
      >
        <VoiceLangToggle lang={voiceLang} onChange={setVoiceLangState} />
        {speech.error && <p role="alert" className="rounded-lg bg-warning-50 px-3 py-2 text-xs text-warning-800">{speech.error}</p>}
        {/* Live voice status: what is being heard, then what was filled in */}
        {listeningField ? (
          <div aria-live="polite" className="sticky top-0 z-10 rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 shadow-soft">
            <p className="flex items-center gap-2 text-xs font-semibold text-danger-700">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="absolute inline-flex h-full w-full rounded-full bg-danger-400 opacity-75 motion-safe:animate-ping" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-danger-500" />
              </span>
              Listening for {VOICE_LABEL[listeningField]} · {voiceLang === 'hi-IN' ? 'हिंदी' : 'English'}
              <button type="button" onClick={speech.stop} className="ml-auto rounded-md px-2 py-1 text-xs font-semibold text-danger-700 underline-offset-2 hover:underline">Done</button>
            </p>
            <p className="mt-1 min-h-[1.5rem] break-words text-base leading-snug text-secondary-900">
              {speech.interim ? <>“{speech.interim}”</> : <span className="text-secondary-400">Speak now…</span>}
            </p>
            {speech.interim && (listeningField === 'lottery' || listeningField === 'purchaser_contact') && (
              <p className="text-xs text-secondary-600">
                Numbers understood: <span className="font-mono font-semibold tracking-wider tabular">{spokenToDigits(speech.interim) || '—'}</span>
              </p>
            )}
          </div>
        ) : speech.heard && !speech.error ? (
          <p aria-live="polite" className="flex items-start gap-2 rounded-xl border border-success-200 bg-success-50 px-3 py-2 text-sm text-success-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              {VOICE_LABEL[speech.heard.id as VoiceField] ?? 'Field'} filled from voice: “{speech.heard.text}”. Check it before saving.
            </span>
          </p>
        ) : null}

        {/* Same order as the printed ticket: number, date, name, address, mobile, issuer */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1.2fr_1fr]">
        <Field
          label="Lottery number"
          htmlFor="sale-lottery"
          error={lotteryLiveError}
          help={`5 digits, ${formatLotteryNumber(1)} to ${formatLotteryNumber(season.totalTickets)}`}
        >
          <div className="relative">
          <input
            id="sale-lottery"
            ref={lotteryRef}
            className={cx('input pr-12 sm:pr-10 font-mono text-lg tracking-widest tabular', lotteryLiveError && 'border-danger-400', listenCls('lottery'))}
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            placeholder="00000"
            value={values.lottery}
            onChange={e => setValues(v => ({ ...v, lottery: e.target.value.replace(/\D/g, '').slice(0, 5) }))}
            onBlur={() => {
              setLotteryTouched(true);
              if (lotteryNumber != null) setValues(v => ({ ...v, lottery: formatLotteryNumber(lotteryNumber) }));
            }}
            aria-invalid={!!lotteryLiveError}
          />
          <VoiceButton {...voice('lottery', 'lottery number')} />
          </div>
        </Field>
          <Field label="Date" htmlFor="sale-purchase_date" error={errors.purchase_date}>
            <input
              id="sale-purchase_date"
              className="input"
              type="date"
              max={todayLocal()}
              value={values.purchase_date}
              onChange={set('purchase_date')}
            />
          </Field>
        </div>

        {/* Diary + issuer card */}
        {diaryNumber != null && range && (
          <div
            className={cx(
              'rounded-xl border px-4 py-3 text-sm',
              noIssuer ? 'border-warning-200 bg-warning-50/60' : 'border-secondary-200 bg-secondary-50'
            )}
            aria-live="polite"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold text-secondary-900">
                <BookOpen className="h-4 w-4 text-secondary-500" />
                Diary {diaryNumber}
                <span className="font-normal text-secondary-500 tabular">
                  ({formatLotteryNumber(range.start)}–{formatLotteryNumber(range.end)})
                </span>
              </span>
              {lookupLoading && !diary ? (
                <Loader2 className="h-4 w-4 animate-spin text-secondary-400" />
              ) : diary ? (
                <StatusBadge status={diary.status} />
              ) : null}
            </div>
            {diary && (
              <div className="mt-2 grid grid-cols-1 gap-1 text-secondary-600 sm:grid-cols-2">
                <span>
                  Allotted to:{' '}
                  <span className="font-medium text-secondary-900">{diary.issuer_name ?? 'Not allotted'}</span>
                  {diary.issuer_contact && <span className="text-secondary-500"> · {diary.issuer_contact}</span>}
                </span>
                <span className="tabular sm:text-right">
                  {formatNumber(diary.tickets_sold)} of {formatNumber(diary.total_tickets)} tickets recorded
                </span>
              </div>
            )}
            {noIssuer && (
              <p className="mt-2 flex items-start gap-2 text-warning-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {diary!.status === 'returned'
                  ? 'This diary was returned to the trust. Allot it again before recording its tickets.'
                  : 'This diary is not allotted to anyone yet. Allot it in Diaries & issuers before recording its tickets.'}
              </p>
            )}
            {lookupError && <p className="mt-2 text-danger-600">Couldn’t look up this diary: {lookupError}</p>}
          </div>
        )}

        <Field label="Name" htmlFor="sale-purchaser_name" error={errors.purchaser_name}>
          <div className="relative">
            <input
              id="sale-purchaser_name"
              ref={nameRef}
              className={cx('input pr-12 sm:pr-10', listenCls('purchaser_name'))}
              autoComplete="off"
              value={values.purchaser_name}
              onChange={set('purchaser_name')}
              placeholder="Purchaser’s full name"
            />
            <VoiceButton {...voice('purchaser_name', 'name')} />
          </div>
        </Field>

        <Field label="Address" htmlFor="sale-purchaser_address" error={errors.purchaser_address} help="Optional">
          <div className="relative">
            <textarea
              id="sale-purchaser_address"
              className={cx('input resize-none pr-12 sm:pr-10', listenCls('purchaser_address'))}
              rows={2}
              value={values.purchaser_address}
              onChange={set('purchaser_address')}
              placeholder="Village, town or street"
            />
            <VoiceButton {...voice('purchaser_address', 'address')} />
          </div>
        </Field>

        <Field label="Mobile" htmlFor="sale-purchaser_contact" error={errors.purchaser_contact}>
          <div className="relative">
          <input
            id="sale-purchaser_contact"
            className={cx('input pr-12 sm:pr-10 tabular tracking-wide', listenCls('purchaser_contact'))}
            type="tel"
            inputMode="numeric"
            autoComplete="off"
            maxLength={10}
            value={values.purchaser_contact}
            onChange={e => setValues(v => ({ ...v, purchaser_contact: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
            placeholder="10-digit mobile number"
          />
          <VoiceButton {...voice('purchaser_contact', 'mobile number')} />
          </div>
        </Field>

        <Field
          label="Issuer"
          htmlFor="sale-issuer_id"
          error={errors.issuer_id ?? (values.issuer_id ? liveIssuerProblem ?? undefined : undefined)}
          help={issuerVerified ? undefined : 'Choose the issuer named on the coupon. It is checked against the diary.'}
        >
          <select
            id="sale-issuer_id"
            className={cx('input', issuerVerified && 'border-success-400', values.issuer_id && liveIssuerProblem && 'border-danger-400')}
            value={values.issuer_id}
            onChange={set('issuer_id')}
          >
            <option value="">Choose issuer</option>
            {issuers.map(i => (
              <option key={i.id} value={i.id}>
                {i.issuer_name}
              </option>
            ))}
          </select>
          {issuerVerified && (
            <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-success-700">
              <CheckCircle2 className="h-3.5 w-3.5" /> Matches the allotment of diary {diary!.diary_number}
            </p>
          )}
        </Field>

        {/* Fixed coupon price – shown, not editable */}
        <div className="flex items-center justify-between rounded-xl bg-accent-soft px-4 py-3 text-sm text-accent-ink">
          <span>Coupon price</span>
          <span className="text-base font-semibold tabular">{formatINR(season.ticketPrice)}</span>
        </div>
        {/* Hidden submit so the browser's implicit submission works too */}
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
      </form>
    </Modal>
  );
};

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

const EMPTY_FILTERS: Filters = { search: '', issuerId: '', dateFrom: '', dateTo: '', sort: 'recent' };

const TicketSales: React.FC = () => {
  const { db, season, version, canEdit } = useSeason();

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const debouncedSearch = useDebounced(filters.search, 300);
  const activeFilters = useMemo<Filters>(() => ({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);
  const [page, setPage] = useState(0);

  const [rows, setRows] = useState<SaleRow[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [totalRecorded, setTotalRecorded] = useState<number | null>(null);
  const [issuers, setIssuers] = useState<IssuerOption[]>([]);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SaleRow | null>(null);
  const [deleting, setDeleting] = useState<SaleRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const reqRef = useRef(0);

  // Home-screen shortcut "Record a sale" opens /tickets?new=1
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    setSearchParams({}, { replace: true });
    if (canEdit) { setEditing(null); setFormOpen(true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, canEdit]);

  const hasFilters = !!(filters.search.trim() || filters.issuerId || filters.dateFrom || filters.dateTo);

  // Season switch: clear season-specific filters (issuer ids differ per season).
  useEffect(() => {
    setFilters(EMPTY_FILTERS);
    setPage(0);
    setHasLoaded(false);
  }, [season.id]);

  // Back to page 1 whenever the filters change.
  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, filters.issuerId, filters.dateFrom, filters.dateTo, filters.sort]);

  // Issuers + overall count.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchAll<IssuerOption>((from, to) =>
          db.from('issuers').select('id, issuer_name, contact_number').order('issuer_name').range(from, to)
        );
        if (!cancelled) setIssuers(list);
      } catch (e) {
        if (!cancelled) toast.error(`Couldn’t load issuers: ${errorMessage(e)}`);
      }
    })();
    return () => { cancelled = true; };
  }, [db, season.id, version]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { count: c, error: e } = await db.from('ticket_sales').select('id', { count: 'exact', head: true });
      if (!cancelled) setTotalRecorded(e ? null : c ?? 0);
    })();
    return () => { cancelled = true; };
  }, [db, season.id, version, refreshKey]);

  // The current page of sales.
  useEffect(() => {
    const id = ++reqRef.current;
    setLoading(true);
    (async () => {
      try {
        const from = page * PAGE_SIZE;
        let q = db.from('ticket_sales').select(SALE_SELECT, { count: 'exact' });
        q = applyFilters(q, activeFilters, season);
        q = applySort(q, activeFilters.sort);
        const { data, error: e, count: c } = await q.range(from, from + PAGE_SIZE - 1);
        if (id !== reqRef.current) return;
        if (e) throw e;
        const total = c ?? 0;
        // If the page is now past the end (e.g. after a delete), step back.
        if (page > 0 && from >= total) {
          setPage(Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
          return;
        }
        setRows((data ?? []).map(normaliseSale));
        setCount(total);
        setError(null);
        setHasLoaded(true);
      } catch (e) {
        if (id !== reqRef.current) return;
        setError(errorMessage(e));
      } finally {
        if (id === reqRef.current) setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, season.id, version, activeFilters, page, refreshKey]);

  const refresh = () => setRefreshKey(k => k + 1);

  const openCreate = () => { if (!canEdit) return; setEditing(null); setFormOpen(true); };
  const openEdit = (row: SaleRow) => { if (!canEdit) return; setEditing(row); setFormOpen(true); };

  // Archived season is view-only: close any open write dialogs.
  useEffect(() => {
    if (!canEdit) { setFormOpen(false); setEditing(null); setDeleting(null); }
  }, [canEdit]);

  const confirmDelete = async () => {
    if (!deleting || !canEdit) return;
    setDeleteBusy(true);
    try {
      const { error: e } = await db.from('ticket_sales').delete().eq('id', deleting.id);
      if (e) throw e;
      toast.success(`Sale deleted: ticket ${formatLotteryNumber(deleting.lottery_number)}`);
      setDeleting(null);
      refresh();
    } catch (e) {
      toast.error(`Couldn’t delete the sale: ${errorMessage(e)}`);
    } finally {
      setDeleteBusy(false);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const all = await fetchAll<any>((from, to) =>
        applySort(applyFilters(db.from('ticket_sales').select(SALE_SELECT), activeFilters, season), activeFilters.sort).range(from, to)
      );
      const sales = all.map(normaliseSale);
      const header = ['Lottery no.', 'Purchaser', 'Phone', 'Address', 'Diary', 'Issuer', 'Date of sale', 'Amount'];
      const lines = [header, ...sales.map(s => [
        formatLotteryNumber(s.lottery_number),
        s.purchaser_name,
        s.purchaser_contact,
        s.purchaser_address ?? '',
        s.diary?.diary_number ?? diaryForTicket(s.lottery_number, season),
        s.issuer?.issuer_name ?? '',
        s.purchase_date,
        s.amount_paid,
      ])].map(r => r.map(csvCell).join(','));
      const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ticket-sales-${season.id}-${todayLocal()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${formatNumber(sales.length)} sales`);
    } catch (e) {
      toast.error(`Couldn’t export: ${errorMessage(e)}`);
    } finally {
      setExporting(false);
    }
  };

  // Suggest the ticket after the most recently recorded one.
  const suggestedLottery = useMemo(() => {
    if (activeFilters.sort !== 'recent' || hasFilters || rows.length === 0 || page !== 0) return undefined;
    const next = rows[0].lottery_number + 1;
    return next <= season.totalTickets ? formatLotteryNumber(next) : undefined;
  }, [rows, activeFilters.sort, hasFilters, page, season.totalTickets]);

  const firstShown = count === 0 ? 0 : page * PAGE_SIZE + 1;
  const lastShown = Math.min(count, (page + 1) * PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));

  const description =
    totalRecorded == null
      ? `Tickets sold in ${season.name}, one record per ticket.`
      : `${formatNumber(totalRecorded)} of ${formatNumber(season.totalTickets)} tickets recorded in ${season.name}.`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ticket sales"
        description={description}
        actions={
          <>
            <button className="btn-secondary btn-md" onClick={exportCsv} disabled={exporting || count === 0}>
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Export
            </button>
            {canEdit && (
              <button className="btn-primary btn-md" onClick={openCreate}>
                <Plus className="h-4 w-4" />
                Record a sale
              </button>
            )}
          </>
        }
      />

      <div className="card">
        {/* Filters */}
        <div className="flex flex-col gap-3 border-b border-secondary-100 p-4 lg:flex-row lg:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="sales-search" className="sr-only">Search sales</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-400" />
              <input
                id="sales-search"
                type="search"
                className="input pl-9"
                placeholder="Ticket no., name, phone, “diary 56”"
                value={filters.search}
                onChange={e => setFilters(f => ({ ...f, search: e.target.value }))}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:flex lg:items-end">
            <div className="col-span-2 sm:col-span-1 lg:w-48">
              <label htmlFor="sales-issuer" className="sr-only">Issuer</label>
              <select
                id="sales-issuer"
                className="input"
                value={filters.issuerId}
                onChange={e => setFilters(f => ({ ...f, issuerId: e.target.value }))}
              >
                <option value="">All issuers</option>
                {issuers.map(i => (
                  <option key={i.id} value={i.id}>{i.issuer_name}</option>
                ))}
              </select>
            </div>
            <div className="lg:w-40">
              <label htmlFor="sales-from" className="text-xs text-secondary-500">From</label>
              <input
                id="sales-from"
                type="date"
                className="input"
                value={filters.dateFrom}
                max={filters.dateTo || undefined}
                onChange={e => setFilters(f => ({ ...f, dateFrom: e.target.value }))}
              />
            </div>
            <div className="lg:w-40">
              <label htmlFor="sales-to" className="text-xs text-secondary-500">To</label>
              <input
                id="sales-to"
                type="date"
                className="input"
                value={filters.dateTo}
                min={filters.dateFrom || undefined}
                onChange={e => setFilters(f => ({ ...f, dateTo: e.target.value }))}
              />
            </div>
            <div className="col-span-2 sm:col-span-1 lg:w-40">
              <label htmlFor="sales-sort" className="sr-only">Sort</label>
              <select
                id="sales-sort"
                className="input"
                value={filters.sort}
                onChange={e => setFilters(f => ({ ...f, sort: e.target.value as SortKey }))}
              >
                <option value="recent">Newest first</option>
                <option value="number">By lottery number</option>
              </select>
            </div>
          </div>
          {hasFilters && (
            <button className="btn-ghost btn-md self-start lg:self-end" onClick={() => setFilters(f => ({ ...EMPTY_FILTERS, sort: f.sort }))}>
              <X className="h-4 w-4" />
              Clear filters
            </button>
          )}
        </div>

        {/* Body */}
        {error && !loading ? (
          <div className="p-4">
            <ErrorState error={error} onRetry={refresh} />
          </div>
        ) : !hasLoaded && loading ? (
          <Loader label="Loading sales…" />
        ) : rows.length === 0 ? (
          hasFilters ? (
            <EmptyState
              icon={Search}
              title="No sales match these filters"
              description="Try a different number or name, or clear the filters to see every sale."
              action={
                <button className="btn-secondary btn-md" onClick={() => setFilters(f => ({ ...EMPTY_FILTERS, sort: f.sort }))}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={Ticket}
              title={`No sales recorded in ${season.name} yet`}
              description={canEdit ? 'Record each ticket as it comes back from the issuers. The diary and issuer fill in automatically.' : undefined}
              action={
                canEdit ? (
                  <button className="btn-primary btn-md" onClick={openCreate}>
                    <Plus className="h-4 w-4" />
                    Record a sale
                  </button>
                ) : undefined
              }
            />
          )
        ) : (
          <div className={cx('transition-opacity', loading && 'pointer-events-none opacity-60')} aria-busy={loading}>
            {/* Mobile: stacked cards */}
            <ul className="divide-y divide-secondary-100 sm:hidden">
              {rows.map(r => (
                <li key={r.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-base font-semibold tracking-wider text-secondary-900 tabular">
                        {formatLotteryNumber(r.lottery_number)}
                      </span>
                      <span className="text-sm font-medium text-secondary-900 tabular">{formatINR(r.amount_paid)}</span>
                    </div>
                    <p className="truncate text-sm font-medium text-secondary-800">{r.purchaser_name}</p>
                    <p className="text-xs text-secondary-500 tabular">{r.purchaser_contact}</p>
                    <p className="mt-1 text-xs text-secondary-500">
                      Diary {r.diary?.diary_number ?? diaryForTicket(r.lottery_number, season)}
                      {' · '}
                      {r.issuer?.issuer_name ?? 'No issuer'}
                      {' · '}
                      {formatDate(r.purchase_date)}
                    </p>
                  </div>
                  {canEdit && <div className="flex shrink-0 flex-col">
                    <button className="btn-icon" onClick={() => openEdit(r)} aria-label={`Edit ticket ${formatLotteryNumber(r.lottery_number)}`}>
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button className="btn-icon hover:text-danger-600" onClick={() => setDeleting(r)} aria-label={`Delete ticket ${formatLotteryNumber(r.lottery_number)}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>}
                </li>
              ))}
            </ul>

            {/* Desktop: table */}
            <div className="table-wrap hidden sm:block">
              <table className="table">
                <thead className="table-header">
                  <tr>
                    <th className="table-header-cell">Lottery no.</th>
                    <th className="table-header-cell">Purchaser</th>
                    <th className="table-header-cell">Diary</th>
                    <th className="table-header-cell">Issuer</th>
                    <th className="table-header-cell">Date</th>
                    <th className="table-header-cell text-right">Amount</th>
                    {canEdit && <th className="table-header-cell w-24 text-right"><span className="sr-only">Actions</span></th>}
                  </tr>
                </thead>
                <tbody className="table-body">
                  {rows.map(r => (
                    <tr key={r.id} className="table-row">
                      <td className="table-cell font-mono font-semibold tracking-wider text-secondary-900 tabular">
                        {formatLotteryNumber(r.lottery_number)}
                      </td>
                      <td className="table-cell">
                        <div className="max-w-[16rem] truncate font-medium text-secondary-900" title={r.purchaser_name}>
                          {r.purchaser_name}
                        </div>
                        <div className="text-xs text-secondary-500 tabular">{r.purchaser_contact}</div>
                      </td>
                      <td className="table-cell tabular">{r.diary?.diary_number ?? diaryForTicket(r.lottery_number, season)}</td>
                      <td className="table-cell">
                        <div className="max-w-[12rem] truncate">{r.issuer?.issuer_name ?? <span className="text-secondary-400">No issuer</span>}</div>
                      </td>
                      <td className="table-cell whitespace-nowrap">{formatDate(r.purchase_date)}</td>
                      <td className="table-cell num font-medium text-secondary-900">{formatINR(r.amount_paid)}</td>
                      {canEdit && <td className="table-cell">
                        <div className="flex justify-end gap-1">
                          <button className="btn-icon" onClick={() => openEdit(r)} aria-label={`Edit ticket ${formatLotteryNumber(r.lottery_number)}`} title="Edit">
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button className="btn-icon hover:text-danger-600" onClick={() => setDeleting(r)} aria-label={`Delete ticket ${formatLotteryNumber(r.lottery_number)}`} title="Delete">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex flex-col gap-3 border-t border-secondary-100 px-4 py-3 text-sm text-secondary-600 sm:flex-row sm:items-center sm:justify-between">
              <p className="tabular">
                Showing {formatNumber(firstShown)}–{formatNumber(lastShown)} of {formatNumber(count)}
                {hasFilters && totalRecorded != null && count !== totalRecorded && (
                  <span className="text-secondary-400"> (filtered from {formatNumber(totalRecorded)})</span>
                )}
              </p>
              <div className="flex items-center gap-2">
                <span className="mr-1 text-xs text-secondary-500 tabular">
                  Page {formatNumber(page + 1)} of {formatNumber(pageCount)}
                </span>
                <button className="btn-secondary btn-sm" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0 || loading}>
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </button>
                <button className="btn-secondary btn-sm" onClick={() => setPage(p => p + 1)} disabled={lastShown >= count || loading}>
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {canEdit && <SaleFormModal
        open={formOpen}
        editing={editing}
        suggestedLottery={editing ? undefined : suggestedLottery}
        issuers={issuers}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        onSaved={refresh}
      />}

      <Modal
        open={canEdit && !!deleting}
        onClose={() => !deleteBusy && setDeleting(null)}
        title={deleting ? `Delete ticket ${formatLotteryNumber(deleting.lottery_number)}?` : 'Delete sale'}
        size="sm"
        footer={
          <>
            <button className="btn-secondary btn-md" onClick={() => setDeleting(null)} disabled={deleteBusy}>
              Cancel
            </button>
            <button className="btn-danger btn-md" onClick={confirmDelete} disabled={deleteBusy}>
              {deleteBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              Delete sale
            </button>
          </>
        }
      >
        {deleting && (
          <p className="text-sm text-secondary-600">
            This removes the sale of ticket{' '}
            <span className="font-mono font-semibold text-secondary-900">{formatLotteryNumber(deleting.lottery_number)}</span> to{' '}
            <span className="font-medium text-secondary-900">{deleting.purchaser_name}</span>. The ticket will show as not sold
            again. This can’t be undone.
          </p>
        )}
      </Modal>
    </div>
  );
};

export default TicketSales;
