import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search as SearchIcon,
  SlidersHorizontal,
  Download,
  X,
  Ticket,
  BookOpen,
  Users,
  Trophy,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Phone,
  Loader2,
  Award,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatLotteryNumber } from '../lib/supabase';
import { useSeason, SeasonDb } from '../contexts/SeasonContext';
import {
  fetchAll,
  getPrizeSummary,
  formatINR,
  formatNumber,
  formatDate,
  errorMessage,
  DiaryOverview,
  DiaryStatus,
  IssuerSummary,
  PrizeSummary,
} from '../lib/data';
import { DIARY_STATUS } from '../lib/status';
import { PageHeader, StatusBadge, Modal, EmptyState, Loader, ErrorState, Field, cx } from '../components/ui';

/* ================================================================
   Types
   ================================================================ */

type GroupKey = 'tickets' | 'diaries' | 'issuers' | 'winners';
type View = 'all' | GroupKey;

const GROUPS: GroupKey[] = ['tickets', 'diaries', 'issuers', 'winners'];
const GROUP_META: Record<GroupKey, { label: string; singular: string; icon: React.ElementType; sheet: string }> = {
  tickets: { label: 'Tickets', singular: 'ticket', icon: Ticket, sheet: 'Tickets' },
  diaries: { label: 'Diaries', singular: 'diary', icon: BookOpen, sheet: 'Diaries' },
  issuers: { label: 'Issuers', singular: 'issuer', icon: Users, sheet: 'Issuers' },
  winners: { label: 'Winners', singular: 'winner', icon: Trophy, sheet: 'Winners' },
};
const ORDER: Record<GroupKey, string> = {
  tickets: 'lottery_number',
  diaries: 'diary_number',
  issuers: 'issuer_name',
  winners: 'lottery_number',
};

const PAGE_SIZE = 50;
const PREVIEW_SIZE = 5;

interface TicketRow {
  id: string;
  lottery_number: number;
  purchaser_name: string;
  purchaser_contact: string;
  purchaser_address?: string | null;
  issuer_id: string | null;
  diary_id: string | null;
  purchase_date: string;
  amount_paid: number;
  issuer?: { issuer_name: string; contact_number: string } | null;
  diary?: { diary_number: number; ticket_start_range: number; ticket_end_range: number } | null;
}

interface WinnerRow {
  id: string;
  lottery_number: number;
  ticket_sale_id?: string | null;
  prize_category: string;
  prize_quantity: number;
  winner_name: string;
  winner_contact: string;
  winner_address?: string | null;
  diary_number?: number | null;
  registered_at: string;
}

interface Filters {
  lottery_number: string;
  purchaser_name: string;
  purchaser_contact: string;
  issuer_name: string;
  diary_number: string;
  first_ticket: string;
  date_from: string;
  date_to: string;
  status: string;
  amount_min: string;
  amount_max: string;
  prize_category: string;
}

const EMPTY_FILTERS: Filters = {
  lottery_number: '',
  purchaser_name: '',
  purchaser_contact: '',
  issuer_name: '',
  diary_number: '',
  first_ticket: '',
  date_from: '',
  date_to: '',
  status: '',
  amount_min: '',
  amount_max: '',
  prize_category: '',
};

type Intent =
  | { kind: 'none' }
  | { kind: 'ticket'; n: number }
  | { kind: 'diary'; d: number }
  | { kind: 'text'; text: string; digits: boolean; note?: string };

interface Range { start: number; end: number }

interface Resolved {
  /** Ticket range of the diary typed in the search box (null = no such diary). */
  intentDiary: Range | null | undefined;
  /** Ranges from the advanced "diary number" / "first ticket" filters. */
  filterRanges: Range[];
  issuerIds: string[] | null;
  prizeNumbers: number[] | null;
  ticketsImpossible: boolean;
  missingDiary: number | null;
}

interface GroupResult { rows: any[]; count: number }
type Results = Partial<Record<GroupKey, GroupResult>>;

/* ================================================================
   Helpers
   ================================================================ */

const TICKET_SELECT =
  '*, issuer:issuers(issuer_name, contact_number), diary:diaries(diary_number, ticket_start_range, ticket_end_range)';

const toNum = (v: unknown) => (v == null ? 0 : Number(v));
const intOrNull = (v: string) => {
  const t = v.trim();
  if (!/^\d+$/.test(t)) return null;
  return parseInt(t, 10);
};
/** Characters that would break PostgREST or()/ilike syntax. */
const clean = (s: string) => s.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim();
const localDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const statusLabel = (s: string) => DIARY_STATUS[s as DiaryStatus]?.label ?? s;

function parseIntent(raw: string, totalTickets: number): Intent {
  const q = raw.trim();
  if (!q) return { kind: 'none' };

  const diary = q.match(/^(?:d|diary|dairy)\s*[-#:.]?\s*(\d{1,5})$/i);
  if (diary) return { kind: 'diary', d: parseInt(diary[1], 10) };

  const compact = q.replace(/[\s-]/g, '');
  if (/^#?\d+$/.test(compact)) {
    const digits = compact.replace('#', '');
    if (digits.length <= 5) {
      const n = parseInt(digits, 10);
      if (n >= 1 && n <= totalTickets) return { kind: 'ticket', n };
      return {
        kind: 'text',
        text: digits,
        digits: true,
        note: `Ticket numbers go from 1 to ${formatNumber(totalTickets)}, so we searched phone numbers instead.`,
      };
    }
    return { kind: 'text', text: digits, digits: true };
  }

  const text = clean(q);
  if (!text) return { kind: 'none' };
  return { kind: 'text', text, digits: false };
}

function activeGroups(intent: Intent, f: Filters): Record<GroupKey, boolean> {
  const any = intent.kind !== 'none';
  return {
    tickets: any || !!(f.lottery_number || f.purchaser_name || f.purchaser_contact || f.issuer_name || f.diary_number ||
      f.first_ticket || f.date_from || f.date_to || f.amount_min || f.amount_max || f.prize_category),
    diaries: any || !!(f.lottery_number || f.issuer_name || f.diary_number || f.first_ticket || f.date_from || f.date_to || f.status),
    issuers: intent.kind === 'text' || !!f.issuer_name,
    winners: any || !!(f.lottery_number || f.diary_number || f.first_ticket || f.purchaser_name || f.purchaser_contact || f.prize_category),
  };
}

async function resolveCriteria(db: SeasonDb, intent: Intent, f: Filters): Promise<Resolved> {
  const out: Resolved = {
    intentDiary: undefined,
    filterRanges: [],
    issuerIds: null,
    prizeNumbers: null,
    ticketsImpossible: false,
    missingDiary: null,
  };

  const diaryRange = async (column: 'diary_number' | 'ticket_start_range', value: number): Promise<Range | null> => {
    const { data, error } = await db
      .from('diaries')
      .select('ticket_start_range, ticket_end_range')
      .eq(column, value)
      .limit(1);
    if (error) throw error;
    const row = data?.[0];
    return row ? { start: toNum(row.ticket_start_range), end: toNum(row.ticket_end_range) } : null;
  };

  const jobs: Promise<void>[] = [];

  if (intent.kind === 'diary') {
    jobs.push(diaryRange('diary_number', intent.d).then(r => {
      out.intentDiary = r;
      if (!r) out.missingDiary = intent.d;
    }));
  }

  const fd = intOrNull(f.diary_number);
  if (fd != null) {
    jobs.push(diaryRange('diary_number', fd).then(r => {
      if (r) out.filterRanges.push(r);
      else out.ticketsImpossible = true;
    }));
  }

  const ft = intOrNull(f.first_ticket);
  if (ft != null) {
    jobs.push(diaryRange('ticket_start_range', ft).then(r => {
      if (r) out.filterRanges.push(r);
      else out.ticketsImpossible = true;
    }));
  }

  const issuer = clean(f.issuer_name);
  if (issuer) {
    jobs.push(
      fetchAll<{ id: string }>((from, to) =>
        db.from('issuers').select('id').ilike('issuer_name', `%${issuer}%`).order('id').range(from, to)
      ).then(rows => {
        out.issuerIds = rows.map(r => r.id);
      })
    );
  }

  if (f.prize_category) {
    jobs.push(
      fetchAll<{ lottery_number: number }>((from, to) =>
        db.from('lottery_winners').select('lottery_number').eq('prize_category', f.prize_category).order('lottery_number').range(from, to)
      ).then(rows => {
        out.prizeNumbers = rows.map(r => toNum(r.lottery_number));
      })
    );
  }

  await Promise.all(jobs);
  if (out.issuerIds && out.issuerIds.length === 0) out.ticketsImpossible = true;
  if (out.prizeNumbers && out.prizeNumbers.length === 0) out.ticketsImpossible = true;
  return out;
}

/**
 * Builds the filtered (unordered, unranged) query for one result group.
 * Returns null when the criteria can't match anything (so we skip the request).
 */
function buildGroup(
  db: SeasonDb,
  g: GroupKey,
  intent: Intent,
  f: Filters,
  r: Resolved,
  opts: { count?: 'exact'; head?: boolean } = {}
) {
  const lot = intOrNull(f.lottery_number);
  const fDiary = intOrNull(f.diary_number);
  const fFirst = intOrNull(f.first_ticket);
  const buyer = clean(f.purchaser_name);
  const contact = clean(f.purchaser_contact);
  const issuer = clean(f.issuer_name);
  const min = f.amount_min.trim() ? Number(f.amount_min) : NaN;
  const max = f.amount_max.trim() ? Number(f.amount_max) : NaN;

  switch (g) {
    case 'tickets': {
      if (r.ticketsImpossible) return null;
      let q = db.from('ticket_sales').select(TICKET_SELECT, opts);
      if (intent.kind === 'ticket') q = q.eq('lottery_number', intent.n);
      if (intent.kind === 'diary') {
        if (!r.intentDiary) return null;
        q = q.gte('lottery_number', r.intentDiary.start).lte('lottery_number', r.intentDiary.end);
      }
      if (intent.kind === 'text') {
        q = intent.digits
          ? q.ilike('purchaser_contact', `%${intent.text}%`)
          : q.or(`purchaser_name.ilike.%${intent.text}%,purchaser_contact.ilike.%${intent.text}%`);
      }
      if (lot != null) q = q.eq('lottery_number', lot);
      if (buyer) q = q.ilike('purchaser_name', `%${buyer}%`);
      if (contact) q = q.ilike('purchaser_contact', `%${contact}%`);
      if (r.issuerIds) q = q.in('issuer_id', r.issuerIds);
      r.filterRanges.forEach(rg => { q = q.gte('lottery_number', rg.start).lte('lottery_number', rg.end); });
      if (r.prizeNumbers) q = q.in('lottery_number', r.prizeNumbers);
      if (f.date_from) q = q.gte('purchase_date', f.date_from);
      if (f.date_to) q = q.lte('purchase_date', f.date_to);
      if (!Number.isNaN(min)) q = q.gte('amount_paid', min);
      if (!Number.isNaN(max)) q = q.lte('amount_paid', max);
      return q;
    }
    case 'diaries': {
      let q = db.from('diary_overview').select('*', opts);
      if (intent.kind === 'ticket') q = q.lte('ticket_start_range', intent.n).gte('ticket_end_range', intent.n);
      if (intent.kind === 'diary') q = q.eq('diary_number', intent.d);
      if (intent.kind === 'text') {
        q = intent.digits ? q.ilike('issuer_contact', `%${intent.text}%`) : q.ilike('issuer_name', `%${intent.text}%`);
      }
      if (lot != null) q = q.lte('ticket_start_range', lot).gte('ticket_end_range', lot);
      if (issuer) q = q.ilike('issuer_name', `%${issuer}%`);
      if (fDiary != null) q = q.eq('diary_number', fDiary);
      if (fFirst != null) q = q.eq('ticket_start_range', fFirst);
      if (f.date_from) q = q.gte('allotment_date', f.date_from);
      if (f.date_to) q = q.lte('allotment_date', f.date_to);
      if (f.status) q = q.eq('status', f.status);
      return q;
    }
    case 'issuers': {
      let q = db.from('issuer_summary').select('*', opts);
      if (intent.kind === 'text') {
        q = intent.digits ? q.ilike('contact_number', `%${intent.text}%`) : q.ilike('issuer_name', `%${intent.text}%`);
      }
      if (issuer) q = q.ilike('issuer_name', `%${issuer}%`);
      return q;
    }
    case 'winners': {
      let q = db.from('lottery_winners').select('*', opts);
      if (intent.kind === 'ticket') q = q.eq('lottery_number', intent.n);
      if (intent.kind === 'diary') {
        if (!r.intentDiary) return null;
        q = q.gte('lottery_number', r.intentDiary.start).lte('lottery_number', r.intentDiary.end);
      }
      if (intent.kind === 'text') {
        q = intent.digits
          ? q.ilike('winner_contact', `%${intent.text}%`)
          : q.or(`winner_name.ilike.%${intent.text}%,winner_contact.ilike.%${intent.text}%`);
      }
      if (lot != null) q = q.eq('lottery_number', lot);
      if (fDiary != null || fFirst != null) {
        if (r.filterRanges.length === 0) return null;
        r.filterRanges.forEach(rg => { q = q.gte('lottery_number', rg.start).lte('lottery_number', rg.end); });
      }
      if (buyer) q = q.ilike('winner_name', `%${buyer}%`);
      if (contact) q = q.ilike('winner_contact', `%${contact}%`);
      if (f.prize_category) q = q.eq('prize_category', f.prize_category);
      return q;
    }
  }
}

const normDiary = (r: any): DiaryOverview => ({
  ...r,
  expected_amount: toNum(r.expected_amount),
  amount_collected: toNum(r.amount_collected),
  amount_pending: toNum(r.amount_pending),
  tickets_sold: toNum(r.tickets_sold),
  tickets_value: toNum(r.tickets_value),
});
const normIssuer = (r: any): IssuerSummary => ({
  ...r,
  tickets_value: toNum(r.tickets_value),
  amount_collected: toNum(r.amount_collected),
  amount_pending: toNum(r.amount_pending),
  collection_pct: toNum(r.collection_pct),
});
const normalise = (g: GroupKey, rows: any[]) =>
  g === 'diaries' ? rows.map(normDiary) : g === 'issuers' ? rows.map(normIssuer) : rows;

/* ================================================================
   Page
   ================================================================ */

const Search: React.FC = () => {
  const { db, season, version } = useSeason();

  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);

  // Debounce the whole criteria (box + filters) by 300 ms.
  const liveKey = JSON.stringify({ q: query, f: filters });
  const [debKey, setDebKey] = useState(liveKey);
  useEffect(() => {
    if (liveKey === debKey) return;
    const t = setTimeout(() => setDebKey(liveKey), 300);
    return () => clearTimeout(t);
  }, [liveKey, debKey]);
  const criteria = useMemo(() => JSON.parse(debKey) as { q: string; f: Filters }, [debKey]);
  const intent = useMemo(() => parseIntent(criteria.q, season.totalTickets), [criteria.q, season.totalTickets]);
  const active = useMemo(() => activeGroups(intent, criteria.f), [intent, criteria.f]);
  const anyActive = GROUPS.some(g => active[g]);

  const [view, setView] = useState<View>('all');
  const [page, setPage] = useState(0);
  const [results, setResults] = useState<Results | null>(null);
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [winnerMap, setWinnerMap] = useState<Map<number, string>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [exporting, setExporting] = useState(false);

  const [prizes, setPrizes] = useState<PrizeSummary[]>([]);
  const [openTicket, setOpenTicket] = useState<number | null>(null);

  const reqRef = useRef(0);
  const lastKeyRef = useRef(`${debKey}|${version}`);

  const loadPrizes = useCallback(() => {
    getPrizeSummary(db).then(setPrizes).catch(() => setPrizes([]));
  }, [db]);
  useEffect(() => { loadPrizes(); }, [loadPrizes, version]);

  // Season switch: close any open ticket, go back to the overview.
  useEffect(() => {
    setOpenTicket(null);
    setView('all');
    setPage(0);
  }, [season.id]);

  useEffect(() => {
    // New criteria -> start again from page 1.
    const key = `${debKey}|${version}`;
    if (key !== lastKeyRef.current) {
      lastKeyRef.current = key;
      if (page !== 0) { setPage(0); return; }
    }

    if (!anyActive) {
      reqRef.current++;
      setResults(null);
      setResolved(null);
      setLoading(false);
      setError(null);
      return;
    }

    const id = ++reqRef.current;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const r = await resolveCriteria(db, intent, criteria.f);
        const entries = await Promise.all(
          GROUPS.filter(g => active[g]).map(async (g): Promise<[GroupKey, GroupResult]> => {
            const mode = view === 'all' ? 'preview' : view === g ? 'page' : 'count';
            const q = buildGroup(db, g, intent, criteria.f, r, { count: 'exact', head: mode === 'count' });
            if (!q) return [g, { rows: [], count: 0 }];
            const from = mode === 'page' ? page * PAGE_SIZE : 0;
            const to = mode === 'page' ? from + PAGE_SIZE - 1 : PREVIEW_SIZE - 1;
            const res = mode === 'count' ? await q : await q.order(ORDER[g], { ascending: true }).range(from, to);
            if (res.error) throw res.error;
            return [g, { rows: normalise(g, (res.data as any[]) ?? []), count: res.count ?? 0 }];
          })
        );
        const out: Results = Object.fromEntries(entries);

        // Mark tickets on screen that have already won.
        const nums = (out.tickets?.rows ?? []).map((t: TicketRow) => t.lottery_number);
        let wm = new Map<number, string>();
        if (nums.length) {
          const { data, error: wErr } = await db.from('lottery_winners').select('lottery_number, prize_category').in('lottery_number', nums);
          if (wErr) throw wErr;
          wm = new Map((data ?? []).map((w: any) => [toNum(w.lottery_number), w.prize_category as string]));
        }

        if (id !== reqRef.current) return;
        setResolved(r);
        setResults(out);
        setWinnerMap(wm);
      } catch (e) {
        if (id !== reqRef.current) return;
        console.error('Search failed:', e);
        setError(errorMessage(e));
      } finally {
        if (id === reqRef.current) setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debKey, view, page, version, db, retry]);

  /* ---------- actions ---------- */

  const runNow = () => setDebKey(liveKey);
  const setFilter = (k: keyof Filters, v: string) => setFilters(prev => ({ ...prev, [k]: v }));
  const activeFilterCount = Object.values(filters).filter(Boolean).length;

  const clearAll = () => {
    setQuery('');
    setFilters(EMPTY_FILTERS);
    setView('all');
  };

  const searchFor = (q: string) => {
    setQuery(q);
    setView('all');
    setDebKey(JSON.stringify({ q, f: filters }));
  };

  const showIssuer = (name: string) => {
    const f = { ...EMPTY_FILTERS, issuer_name: name };
    setQuery('');
    setFilters(f);
    setShowFilters(true);
    setView('all');
    setDebKey(JSON.stringify({ q: '', f }));
  };

  const openGroup = (g: View) => { setView(g); setPage(0); };

  const exportResults = async () => {
    if (!anyActive) return;
    setExporting(true);
    const tid = toast.loading('Preparing your Excel file…');
    try {
      const XLSX = await import('xlsx');
      const r = await resolveCriteria(db, intent, criteria.f);
      const groups = view === 'all' ? GROUPS.filter(g => active[g]) : [view];
      const wb = XLSX.utils.book_new();
      let total = 0;

      const allWinners = groups.includes('tickets')
        ? await fetchAll<{ lottery_number: number; prize_category: string }>((from, to) =>
            db.from('lottery_winners').select('lottery_number, prize_category').order('lottery_number').range(from, to))
        : [];
      const prizeOf = new Map(allWinners.map(w => [toNum(w.lottery_number), w.prize_category]));

      for (const g of groups) {
        const rows = await fetchAll<any>((from, to) => {
          const q = buildGroup(db, g, intent, criteria.f, r);
          if (!q) return Promise.resolve({ data: [], error: null });
          return q.order(ORDER[g], { ascending: true }).range(from, to);
        });
        const data = normalise(g, rows);
        total += data.length;
        let sheetRows: Record<string, unknown>[] = [];
        if (g === 'tickets') {
          sheetRows = (data as TicketRow[]).map(t => ({
            'Ticket number': formatLotteryNumber(t.lottery_number),
            'Buyer name': t.purchaser_name,
            'Buyer phone': t.purchaser_contact,
            'Buyer address': t.purchaser_address ?? '',
            Diary: t.diary?.diary_number ?? '',
            Issuer: t.issuer?.issuer_name ?? '',
            'Issuer phone': t.issuer?.contact_number ?? '',
            'Sale date': t.purchase_date,
            'Amount paid (₹)': toNum(t.amount_paid),
            'Prize won': prizeOf.get(t.lottery_number) ?? '',
          }));
        } else if (g === 'diaries') {
          sheetRows = (data as DiaryOverview[]).map(d => ({
            Diary: d.diary_number,
            'First ticket': formatLotteryNumber(d.ticket_start_range),
            'Last ticket': formatLotteryNumber(d.ticket_end_range),
            Tickets: d.total_tickets,
            Status: statusLabel(d.status),
            Issuer: d.issuer_name ?? '',
            'Issuer phone': d.issuer_contact ?? '',
            'Allotted on': d.allotment_date ?? '',
            'Tickets sold': d.tickets_sold,
            'Diary value (₹)': d.expected_amount,
            'Collected (₹)': d.amount_collected,
            'Pending (₹)': d.amount_pending,
            Notes: d.notes ?? '',
          }));
        } else if (g === 'issuers') {
          sheetRows = (data as IssuerSummary[]).map(i => ({
            Issuer: i.issuer_name,
            Phone: i.contact_number,
            Address: i.address ?? '',
            'Diaries held': i.diaries_held,
            'Diaries paid': i.diaries_paid,
            'Diaries pending': i.diaries_pending,
            'Tickets sold': i.tickets_sold,
            'Collected (₹)': i.amount_collected,
            'Pending (₹)': i.amount_pending,
          }));
        } else {
          sheetRows = (data as WinnerRow[]).map(w => ({
            'Ticket number': formatLotteryNumber(w.lottery_number),
            Prize: w.prize_category,
            Winner: w.winner_name,
            Phone: w.winner_contact,
            Address: w.winner_address ?? '',
            Diary: w.diary_number ?? '',
            'Recorded on': w.registered_at ? w.registered_at.slice(0, 10) : '',
          }));
        }
        const ws = sheetRows.length
          ? XLSX.utils.json_to_sheet(sheetRows)
          : XLSX.utils.aoa_to_sheet([[`No ${GROUP_META[g].label.toLowerCase()} match this search`]]);
        if (sheetRows.length) {
          ws['!cols'] = Object.keys(sheetRows[0]).map(k => ({
            wch: Math.min(40, Math.max(k.length + 2, ...sheetRows.slice(0, 200).map(row => String(row[k] ?? '').length + 2))),
          }));
        }
        XLSX.utils.book_append_sheet(wb, ws, GROUP_META[g].sheet);
      }

      const part = view === 'all' ? 'search' : `${GROUP_META[view].singular}-search`;
      const fileName = `${season.id}-${part}-${localDate()}.xlsx`;
      XLSX.writeFile(wb, fileName);
      toast.success(`Saved ${formatNumber(total)} rows to ${fileName}`, { id: tid });
    } catch (e) {
      console.error('Export failed:', e);
      toast.error(`Couldn't export: ${errorMessage(e)}`, { id: tid });
    } finally {
      setExporting(false);
    }
  };

  /* ---------- derived ---------- */

  const liveIntent = parseIntent(query, season.totalTickets);
  const pending = liveKey !== debKey || loading;
  const totalFound = results ? GROUPS.reduce((s, g) => s + (results[g]?.count ?? 0), 0) : 0;
  const quoted = intent.kind === 'text' ? `"${criteria.q.trim()}"` : '';

  const emptyHint = (g: GroupKey): { title: string; description: string } => {
    const label = GROUP_META[g].label.toLowerCase();
    if (intent.kind === 'text') {
      const tips: Record<GroupKey, string> = {
        tickets: 'Try the phone number or diary number, or check the spelling.',
        diaries: 'Diaries are found by issuer name. Try part of the name, or type a diary like "D 342".',
        issuers: 'Try part of the name, or the issuer’s phone number.',
        winners: 'Try the winner’s phone number or ticket number.',
      };
      return { title: `No ${label} match ${quoted}`, description: tips[g] };
    }
    if (intent.kind === 'diary' && resolved?.missingDiary != null) {
      return {
        title: `Diary ${resolved.missingDiary} doesn't exist`,
        description: `Diaries go from 1 to ${formatNumber(season.totalDiaries)}.`,
      };
    }
    if (intent.kind === 'diary') {
      return { title: `No ${label} in diary ${intent.d} yet`, description: 'Sold tickets show here once they are recorded on the Ticket sales page.' };
    }
    if (intent.kind === 'ticket') {
      return {
        title: `No ${label} for ticket ${formatLotteryNumber(intent.n)}`,
        description: g === 'tickets' ? 'This ticket has not been recorded as sold yet.' : 'This ticket has not won a prize.',
      };
    }
    return { title: `No ${label} match these filters`, description: 'Try removing a filter or widening the date range.' };
  };

  /* ---------- render ---------- */

  return (
    <div className="space-y-6">
      <PageHeader
        title="Search"
        description={`Find any ticket, buyer, diary or winner in ${season.name}`}
        actions={
          <button
            className="btn-secondary"
            onClick={exportResults}
            disabled={!anyActive || exporting || !results || totalFound === 0}
            title={view === 'all' ? 'Export every result group to Excel' : `Export all matching ${GROUP_META[view].label.toLowerCase()} to Excel`}
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Export to Excel
          </button>
        }
      />

      {/* ---------- Search box ---------- */}
      <div className="card p-4 sm:p-5">
        <form
          role="search"
          onSubmit={e => { e.preventDefault(); runNow(); }}
        >
          <label htmlFor="search-box" className="sr-only">Search tickets, buyers, diaries and winners</label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-secondary-400" />
            <input
              id="search-box"
              type="search"
              autoComplete="off"
              autoFocus
              value={query}
              onChange={e => setQuery(e.target.value)}
              className="input h-12 pl-11 pr-20 text-base"
              placeholder="Ticket number, D 342, buyer name or phone"
            />
            <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
              {pending && anyActive && <Loader2 className="h-4 w-4 animate-spin text-accent" aria-label="Searching" />}
              {query && (
                <button type="button" className="btn-icon h-8 w-8" onClick={() => setQuery('')} aria-label="Clear search">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </form>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-secondary-500" aria-live="polite">
            {liveIntent.kind === 'ticket' && <>Looking up ticket <span className="font-semibold tabular text-secondary-700">{formatLotteryNumber(liveIntent.n)}</span> and its diary</>}
            {liveIntent.kind === 'diary' && <>Looking up diary <span className="font-semibold tabular text-secondary-700">{liveIntent.d}</span> and its tickets</>}
            {liveIntent.kind === 'text' && (liveIntent.digits
              ? (liveIntent.note ?? 'Searching phone numbers of buyers, issuers and winners')
              : 'Searching names of buyers, issuers and winners')}
            {liveIntent.kind === 'none' && 'Type a ticket number, "D" and a diary number, a name or a phone number.'}
          </p>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setShowFilters(s => !s)}
            aria-expanded={showFilters}
            aria-controls="advanced-filters"
          >
            <SlidersHorizontal className="h-4 w-4" />
            Advanced filters
            {activeFilterCount > 0 && <span className="badge-info">{activeFilterCount}</span>}
            <ChevronDown className={cx('h-4 w-4 transition-transform', showFilters && 'rotate-180')} />
          </button>
        </div>

        {showFilters && (
          <AdvancedFilters
            filters={filters}
            onChange={setFilter}
            onClear={() => setFilters(EMPTY_FILTERS)}
            prizes={prizes}
            totalTickets={season.totalTickets}
            totalDiaries={season.totalDiaries}
          />
        )}
      </div>

      {/* ---------- Results ---------- */}
      {!anyActive ? (
        <IdleState onPick={searchFor} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => setRetry(n => n + 1)} />
      ) : !results ? (
        <Loader label="Searching…" />
      ) : (
        <div className={cx('space-y-5 transition-opacity', loading && 'opacity-60')}>
          {/* Group tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="tabs max-w-full overflow-x-auto scroll-thin" role="tablist" aria-label="Result groups">
              <button role="tab" aria-selected={view === 'all'} className={cx('tab whitespace-nowrap', view === 'all' && 'tab-active')} onClick={() => openGroup('all')}>
                All results
              </button>
              {GROUPS.filter(g => active[g]).map(g => (
                <button
                  key={g}
                  role="tab"
                  aria-selected={view === g}
                  className={cx('tab whitespace-nowrap', view === g && 'tab-active')}
                  onClick={() => openGroup(g)}
                >
                  {GROUP_META[g].label} <span className="tabular text-secondary-400">{formatNumber(results[g]?.count ?? 0)}</span>
                </button>
              ))}
            </div>
            {(query || activeFilterCount > 0) && (
              <button className="btn-ghost btn-sm" onClick={clearAll}>
                <X className="h-4 w-4" /> Clear search
              </button>
            )}
          </div>

          {view === 'all' ? (
            totalFound === 0 && intent.kind !== 'ticket' ? (
              <div className="card">
                <EmptyState
                  icon={SearchIcon}
                  title={
                    intent.kind === 'text' ? `Nothing matches ${quoted}`
                      : intent.kind === 'diary' && resolved?.missingDiary != null ? `Diary ${resolved.missingDiary} doesn't exist`
                      : 'Nothing matches this search'
                  }
                  description={
                    intent.kind === 'text'
                      ? (intent.digits
                          ? 'Check the phone number, or try the last 5 digits only.'
                          : 'Try the phone number or the diary number (for example "D 342"), or check the spelling.')
                      : intent.kind === 'diary' && resolved?.missingDiary != null
                        ? `Diaries go from 1 to ${formatNumber(season.totalDiaries)}.`
                        : 'Try removing a filter or widening the date range.'
                  }
                  action={(query || activeFilterCount > 0) ? <button className="btn-secondary btn-sm" onClick={clearAll}>Start a new search</button> : undefined}
                />
              </div>
            ) : (
              <>
                {intent.kind === 'ticket' && (
                  <TicketSpotlight
                    n={intent.n}
                    ticket={results.tickets?.rows[0] as TicketRow | undefined}
                    diary={results.diaries?.rows[0] as DiaryOverview | undefined}
                    prize={winnerMap.get(intent.n)}
                    onOpen={() => setOpenTicket(intent.n)}
                    onDiary={d => searchFor(`D ${d}`)}
                  />
                )}
                {GROUPS.filter(g => active[g] && (results[g]?.count ?? 0) > 0)
                  .filter(g => !(intent.kind === 'ticket' && (g === 'tickets' || g === 'diaries')))
                  .map(g => (
                    <GroupSection
                      key={g}
                      group={g}
                      count={results[g]!.count}
                      onShowAll={() => openGroup(g)}
                    >
                      <GroupRows
                        group={g}
                        rows={results[g]!.rows}
                        winnerMap={winnerMap}
                        onTicket={setOpenTicket}
                        onDiary={d => searchFor(`D ${d}`)}
                        onIssuer={showIssuer}
                      />
                    </GroupSection>
                  ))}
                {(() => {
                  const none = GROUPS.filter(g => active[g] && (results[g]?.count ?? 0) === 0)
                    .filter(g => !(intent.kind === 'ticket' && (g === 'tickets' || g === 'diaries')));
                  if (!none.length) return null;
                  const names = none.map(g => GROUP_META[g].label.toLowerCase());
                  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
                  return <p className="text-sm text-secondary-500">No matching {list}.</p>;
                })()}
              </>
            )
          ) : (
            <div className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-secondary-100 px-5 py-3">
                <h2 className="card-title flex items-center gap-2">
                  {React.createElement(GROUP_META[view].icon, { className: 'h-4 w-4 text-secondary-400' })}
                  {GROUP_META[view].label}
                </h2>
                <p className="text-sm text-secondary-500 tabular" aria-live="polite">
                  {(results[view]?.count ?? 0) > 0
                    ? `Showing ${formatNumber(page * PAGE_SIZE + 1)}–${formatNumber(Math.min((page + 1) * PAGE_SIZE, results[view]!.count))} of ${formatNumber(results[view]!.count)}`
                    : 'No results'}
                </p>
              </div>
              {(results[view]?.count ?? 0) === 0 ? (
                <EmptyState icon={GROUP_META[view].icon} {...emptyHint(view)} />
              ) : (
                <>
                  <GroupRows
                    group={view}
                    rows={results[view]!.rows}
                    winnerMap={winnerMap}
                    onTicket={setOpenTicket}
                    onDiary={d => searchFor(`D ${d}`)}
                    onIssuer={showIssuer}
                  />
                  <Pagination page={page} count={results[view]!.count} onPage={setPage} />
                </>
              )}
            </div>
          )}
        </div>
      )}

      <TicketDetailModal
        lotteryNumber={openTicket}
        onClose={() => setOpenTicket(null)}
        prizes={prizes}
        onRegistered={() => { loadPrizes(); setRetry(n => n + 1); }}
      />
    </div>
  );
};

export default Search;

/* ================================================================
   Idle state
   ================================================================ */

const IdleState: React.FC<{ onPick: (q: string) => void }> = ({ onPick }) => {
  const examples: { q: string; label: string; icon: React.ElementType }[] = [
    { q: '1234', label: 'A ticket number', icon: Ticket },
    { q: 'D 342', label: 'A diary', icon: BookOpen },
    { q: 'Ramesh', label: 'A buyer or issuer name', icon: Users },
    { q: '98290', label: 'Part of a phone number', icon: Phone },
  ];
  return (
    <div className="card p-6">
      <p className="font-semibold text-secondary-800">What can I search for?</p>
      <p className="mt-1 text-sm text-secondary-500">Type in the box above, or try one of these examples.</p>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {examples.map(e => (
          <button
            key={e.q}
            onClick={() => onPick(e.q)}
            className="flex items-center gap-3 rounded-lg border border-secondary-200 px-3 py-2.5 text-left transition-colors hover:border-accent hover:bg-secondary-50"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary-100 text-secondary-500">
              <e.icon className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs text-secondary-500">{e.label}</span>
              <span className="block font-medium text-secondary-900 tabular">{e.q}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

/* ================================================================
   Advanced filters
   ================================================================ */

const AdvancedFilters: React.FC<{
  filters: Filters;
  onChange: (k: keyof Filters, v: string) => void;
  onClear: () => void;
  prizes: PrizeSummary[];
  totalTickets: number;
  totalDiaries: number;
}> = ({ filters: f, onChange, onClear, prizes, totalTickets, totalDiaries }) => {
  const input = (k: keyof Filters, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input id={`f-${k}`} className="input" value={f[k]} onChange={e => onChange(k, e.target.value)} {...props} />
  );
  return (
    <div id="advanced-filters" className="mt-4 border-t border-secondary-100 pt-4">
      <p className="mb-4 text-xs text-secondary-500">Results update as you type. Filters combine with the search box.</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Ticket number" htmlFor="f-lottery_number" help={`1 to ${formatNumber(totalTickets)}`}>
          {input('lottery_number', { inputMode: 'numeric', placeholder: 'e.g. 1234' })}
        </Field>
        <Field label="Buyer name" htmlFor="f-purchaser_name">
          {input('purchaser_name', { placeholder: 'Part of the name' })}
        </Field>
        <Field label="Buyer phone" htmlFor="f-purchaser_contact">
          {input('purchaser_contact', { inputMode: 'tel', placeholder: 'Part of the number' })}
        </Field>
        <Field label="Issuer name" htmlFor="f-issuer_name" help="Tickets they sold and diaries they hold">
          {input('issuer_name', { placeholder: 'Part of the name' })}
        </Field>
        <Field label="Diary number" htmlFor="f-diary_number" help={`1 to ${formatNumber(totalDiaries)}`}>
          {input('diary_number', { inputMode: 'numeric', placeholder: 'e.g. 342' })}
        </Field>
        <Field label="Diary starting at ticket" htmlFor="f-first_ticket" help="The first ticket number printed in the diary">
          {input('first_ticket', { inputMode: 'numeric', placeholder: 'e.g. 7503' })}
        </Field>
        <Field label="Diary status" htmlFor="f-status" help="Applies to diary results">
          <select id="f-status" className="input" value={f.status} onChange={e => onChange('status', e.target.value)}>
            <option value="">Any status</option>
            {(Object.keys(DIARY_STATUS) as DiaryStatus[]).map(s => (
              <option key={s} value={s}>{DIARY_STATUS[s].label}</option>
            ))}
          </select>
        </Field>
        <Field label="Prize won" htmlFor="f-prize_category" help="Applies to tickets and winners">
          <select id="f-prize_category" className="input" value={f.prize_category} onChange={e => onChange('prize_category', e.target.value)}>
            <option value="">Any prize</option>
            {prizes.map(p => (
              <option key={p.id} value={p.category_name}>
                {p.category_name}{p.name_hi ? ` (${p.name_hi})` : ''}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount from (₹)" htmlFor="f-amount_min">
            {input('amount_min', { type: 'number', min: 0, inputMode: 'numeric', placeholder: '0' })}
          </Field>
          <Field label="Amount to (₹)" htmlFor="f-amount_max">
            {input('amount_max', { type: 'number', min: 0, inputMode: 'numeric', placeholder: 'Any' })}
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:col-span-2 lg:col-span-1">
          <Field label="From date" htmlFor="f-date_from">
            {input('date_from', { type: 'date' })}
          </Field>
          <Field label="To date" htmlFor="f-date_to">
            {input('date_to', { type: 'date' })}
          </Field>
        </div>
      </div>
      <p className="mt-2 text-xs text-secondary-500">Dates match the sale date for tickets and the allotment date for diaries.</p>
      <div className="mt-4 flex justify-end">
        <button type="button" className="btn-secondary btn-sm" onClick={onClear}>Clear filters</button>
      </div>
    </div>
  );
};

/* ================================================================
   Result groups
   ================================================================ */

const GroupSection: React.FC<{ group: GroupKey; count: number; onShowAll: () => void; children: React.ReactNode }> = ({
  group, count, onShowAll, children,
}) => {
  const meta = GROUP_META[group];
  return (
    <section className="card overflow-hidden" aria-label={meta.label}>
      <div className="flex items-center justify-between gap-2 border-b border-secondary-100 px-5 py-3">
        <h2 className="card-title flex items-center gap-2">
          <meta.icon className="h-4 w-4 text-secondary-400" />
          {meta.label}
          <span className="badge-neutral tabular">{formatNumber(count)}</span>
        </h2>
        {count > PREVIEW_SIZE && (
          <button className="btn-ghost btn-sm" onClick={onShowAll}>
            Show all {formatNumber(count)} <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
      {children}
    </section>
  );
};

const GroupRows: React.FC<{
  group: GroupKey;
  rows: any[];
  winnerMap: Map<number, string>;
  onTicket: (n: number) => void;
  onDiary: (d: number) => void;
  onIssuer: (name: string) => void;
}> = ({ group, rows, winnerMap, onTicket, onDiary, onIssuer }) => {
  switch (group) {
    case 'tickets': return <TicketList rows={rows as TicketRow[]} winnerMap={winnerMap} onOpen={onTicket} />;
    case 'diaries': return <DiaryList rows={rows as DiaryOverview[]} onOpen={onDiary} />;
    case 'issuers': return <IssuerList rows={rows as IssuerSummary[]} onOpen={onIssuer} />;
    case 'winners': return <WinnerList rows={rows as WinnerRow[]} onOpen={onTicket} />;
  }
};

const rowKeys = (fn: () => void) => ({
  tabIndex: 0,
  onClick: fn,
  onKeyDown: (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); }
  },
});

const MobileCard: React.FC<{ onClick: () => void; children: React.ReactNode; label: string }> = ({ onClick, children, label }) => (
  <li>
    <button onClick={onClick} aria-label={label} className="block w-full px-4 py-3 text-left transition-colors hover:bg-secondary-50 focus:bg-secondary-50 focus:outline-none">
      {children}
    </button>
  </li>
);

const PrizeTag: React.FC<{ prize: string }> = ({ prize }) => (
  <span className="badge bg-accent-soft text-accent-ink ring-1 ring-inset ring-accent/30">
    <Trophy className="h-3 w-3" /> {prize}
  </span>
);

const TicketList: React.FC<{ rows: TicketRow[]; winnerMap: Map<number, string>; onOpen: (n: number) => void }> = ({ rows, winnerMap, onOpen }) => (
  <>
    <div className="table-wrap hidden sm:block">
      <table className="table">
        <thead className="table-header">
          <tr>
            <th className="table-header-cell">Ticket</th>
            <th className="table-header-cell">Buyer</th>
            <th className="table-header-cell">Phone</th>
            <th className="table-header-cell">Diary</th>
            <th className="table-header-cell">Issuer</th>
            <th className="table-header-cell">Sold on</th>
            <th className="table-header-cell text-right">Amount</th>
          </tr>
        </thead>
        <tbody className="table-body">
          {rows.map(t => {
            const prize = winnerMap.get(t.lottery_number);
            return (
              <tr key={t.id} className="table-row cursor-pointer focus:bg-secondary-50 focus:outline-none" {...rowKeys(() => onOpen(t.lottery_number))} aria-label={`Open ticket ${formatLotteryNumber(t.lottery_number)}`}>
                <td className="table-cell">
                  <span className="font-semibold text-secondary-900 tabular">{formatLotteryNumber(t.lottery_number)}</span>
                  {prize && <div className="mt-1"><PrizeTag prize={prize} /></div>}
                </td>
                <td className="table-cell">
                  <div className="font-medium text-secondary-900">{t.purchaser_name}</div>
                  {t.purchaser_address && <div className="max-w-xs truncate text-xs text-secondary-500">{t.purchaser_address}</div>}
                </td>
                <td className="table-cell tabular">{t.purchaser_contact}</td>
                <td className="table-cell tabular">{t.diary?.diary_number ?? '—'}</td>
                <td className="table-cell">{t.issuer?.issuer_name ?? '—'}</td>
                <td className="table-cell whitespace-nowrap">{formatDate(t.purchase_date)}</td>
                <td className="table-cell num">{formatINR(t.amount_paid)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    <ul className="divide-y divide-secondary-100 sm:hidden">
      {rows.map(t => {
        const prize = winnerMap.get(t.lottery_number);
        return (
          <MobileCard key={t.id} onClick={() => onOpen(t.lottery_number)} label={`Open ticket ${formatLotteryNumber(t.lottery_number)}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-secondary-900">{t.purchaser_name}</p>
                <p className="text-sm text-secondary-500 tabular">{t.purchaser_contact}</p>
              </div>
              <span className="shrink-0 text-right">
                <span className="block font-semibold text-secondary-900 tabular">{formatLotteryNumber(t.lottery_number)}</span>
                <span className="block text-xs text-secondary-500 tabular">Diary {t.diary?.diary_number ?? '—'}</span>
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary-500">
              <span>{t.issuer?.issuer_name ?? 'No issuer'}</span>
              <span>{formatDate(t.purchase_date)}</span>
              <span className="tabular">{formatINR(t.amount_paid)}</span>
              {prize && <PrizeTag prize={prize} />}
            </div>
          </MobileCard>
        );
      })}
    </ul>
  </>
);

const DiaryList: React.FC<{ rows: DiaryOverview[]; onOpen: (d: number) => void }> = ({ rows, onOpen }) => (
  <>
    <div className="table-wrap hidden sm:block">
      <table className="table">
        <thead className="table-header">
          <tr>
            <th className="table-header-cell">Diary</th>
            <th className="table-header-cell">Tickets</th>
            <th className="table-header-cell">Status</th>
            <th className="table-header-cell">Issuer</th>
            <th className="table-header-cell">Allotted on</th>
            <th className="table-header-cell text-right">Sold</th>
            <th className="table-header-cell text-right">Collected</th>
            <th className="table-header-cell text-right">Pending</th>
          </tr>
        </thead>
        <tbody className="table-body">
          {rows.map(d => (
            <tr key={d.diary_id} className="table-row cursor-pointer focus:bg-secondary-50 focus:outline-none" {...rowKeys(() => onOpen(d.diary_number))} aria-label={`Show diary ${d.diary_number}`}>
              <td className="table-cell font-semibold text-secondary-900 tabular">{d.diary_number}</td>
              <td className="table-cell whitespace-nowrap tabular text-secondary-500">
                {formatLotteryNumber(d.ticket_start_range)}–{formatLotteryNumber(d.ticket_end_range)}
              </td>
              <td className="table-cell"><StatusBadge status={d.status} /></td>
              <td className="table-cell">
                {d.issuer_name ? (
                  <>
                    <div className="font-medium text-secondary-900">{d.issuer_name}</div>
                    {d.issuer_contact && <div className="text-xs text-secondary-500 tabular">{d.issuer_contact}</div>}
                  </>
                ) : <span className="text-secondary-400">With the trust</span>}
              </td>
              <td className="table-cell whitespace-nowrap">{formatDate(d.allotment_date)}</td>
              <td className="table-cell num">{formatNumber(d.tickets_sold)} / {formatNumber(d.total_tickets)}</td>
              <td className="table-cell num">{formatINR(d.amount_collected)}</td>
              <td className="table-cell num">{formatINR(d.amount_pending)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <ul className="divide-y divide-secondary-100 sm:hidden">
      {rows.map(d => (
        <MobileCard key={d.diary_id} onClick={() => onOpen(d.diary_number)} label={`Show diary ${d.diary_number}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-secondary-900">Diary <span className="tabular">{d.diary_number}</span></p>
              <p className="text-xs text-secondary-500 tabular">Tickets {formatLotteryNumber(d.ticket_start_range)}–{formatLotteryNumber(d.ticket_end_range)}</p>
            </div>
            <StatusBadge status={d.status} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-secondary-500">
            <span>{d.issuer_name ?? 'With the trust'}</span>
            <span className="tabular">{formatNumber(d.tickets_sold)} of {formatNumber(d.total_tickets)} sold</span>
            {d.amount_pending > 0 && <span className="tabular">{formatINR(d.amount_pending)} pending</span>}
          </div>
        </MobileCard>
      ))}
    </ul>
  </>
);

const IssuerList: React.FC<{ rows: IssuerSummary[]; onOpen: (name: string) => void }> = ({ rows, onOpen }) => (
  <>
    <div className="table-wrap hidden sm:block">
      <table className="table">
        <thead className="table-header">
          <tr>
            <th className="table-header-cell">Issuer</th>
            <th className="table-header-cell">Phone</th>
            <th className="table-header-cell text-right">Diaries</th>
            <th className="table-header-cell text-right">Tickets sold</th>
            <th className="table-header-cell text-right">Collected</th>
            <th className="table-header-cell text-right">Pending</th>
          </tr>
        </thead>
        <tbody className="table-body">
          {rows.map(i => (
            <tr key={i.issuer_id} className="table-row cursor-pointer focus:bg-secondary-50 focus:outline-none" {...rowKeys(() => onOpen(i.issuer_name))} aria-label={`Show tickets and diaries of ${i.issuer_name}`}>
              <td className="table-cell">
                <div className="font-medium text-secondary-900">{i.issuer_name}</div>
                {i.address && <div className="max-w-xs truncate text-xs text-secondary-500">{i.address}</div>}
              </td>
              <td className="table-cell tabular">{i.contact_number}</td>
              <td className="table-cell num">{formatNumber(i.diaries_held)}</td>
              <td className="table-cell num">{formatNumber(i.tickets_sold)}</td>
              <td className="table-cell num">{formatINR(i.amount_collected)}</td>
              <td className="table-cell num">{formatINR(i.amount_pending)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <ul className="divide-y divide-secondary-100 sm:hidden">
      {rows.map(i => (
        <MobileCard key={i.issuer_id} onClick={() => onOpen(i.issuer_name)} label={`Show tickets and diaries of ${i.issuer_name}`}>
          <p className="font-semibold text-secondary-900">{i.issuer_name}</p>
          <p className="text-sm text-secondary-500 tabular">{i.contact_number}</p>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-secondary-500 tabular">
            <span>{formatNumber(i.diaries_held)} diaries</span>
            <span>{formatNumber(i.tickets_sold)} tickets sold</span>
            {i.amount_pending > 0 && <span>{formatINR(i.amount_pending)} pending</span>}
          </div>
        </MobileCard>
      ))}
    </ul>
  </>
);

const WinnerList: React.FC<{ rows: WinnerRow[]; onOpen: (n: number) => void }> = ({ rows, onOpen }) => (
  <>
    <div className="table-wrap hidden sm:block">
      <table className="table">
        <thead className="table-header">
          <tr>
            <th className="table-header-cell">Ticket</th>
            <th className="table-header-cell">Prize</th>
            <th className="table-header-cell">Winner</th>
            <th className="table-header-cell">Phone</th>
            <th className="table-header-cell">Diary</th>
            <th className="table-header-cell">Recorded on</th>
          </tr>
        </thead>
        <tbody className="table-body">
          {rows.map(w => (
            <tr key={w.id} className="table-row cursor-pointer focus:bg-secondary-50 focus:outline-none" {...rowKeys(() => onOpen(w.lottery_number))} aria-label={`Open ticket ${formatLotteryNumber(w.lottery_number)}`}>
              <td className="table-cell font-semibold text-secondary-900 tabular">{formatLotteryNumber(w.lottery_number)}</td>
              <td className="table-cell"><PrizeTag prize={w.prize_category} /></td>
              <td className="table-cell font-medium text-secondary-900">{w.winner_name}</td>
              <td className="table-cell tabular">{w.winner_contact}</td>
              <td className="table-cell tabular">{w.diary_number ?? '—'}</td>
              <td className="table-cell whitespace-nowrap">{formatDate(w.registered_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <ul className="divide-y divide-secondary-100 sm:hidden">
      {rows.map(w => (
        <MobileCard key={w.id} onClick={() => onOpen(w.lottery_number)} label={`Open ticket ${formatLotteryNumber(w.lottery_number)}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-secondary-900">{w.winner_name}</p>
              <p className="text-sm text-secondary-500 tabular">{w.winner_contact}</p>
            </div>
            <span className="shrink-0 font-semibold text-secondary-900 tabular">{formatLotteryNumber(w.lottery_number)}</span>
          </div>
          <div className="mt-1.5"><PrizeTag prize={w.prize_category} /></div>
        </MobileCard>
      ))}
    </ul>
  </>
);

const Pagination: React.FC<{ page: number; count: number; onPage: (p: number) => void }> = ({ page, count, onPage }) => {
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-between gap-3 border-t border-secondary-100 px-5 py-3" aria-label="Pages">
      <button className="btn-secondary btn-sm" onClick={() => onPage(page - 1)} disabled={page === 0}>
        <ChevronLeft className="h-4 w-4" /> Previous
      </button>
      <span className="text-sm text-secondary-500 tabular">Page {formatNumber(page + 1)} of {formatNumber(pages)}</span>
      <button className="btn-secondary btn-sm" onClick={() => onPage(page + 1)} disabled={page >= pages - 1}>
        Next <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
};

/* ================================================================
   Ticket spotlight (search box holds a ticket number)
   ================================================================ */

const TicketSpotlight: React.FC<{
  n: number;
  ticket?: TicketRow;
  diary?: DiaryOverview;
  prize?: string;
  onOpen: () => void;
  onDiary: (d: number) => void;
}> = ({ n, ticket, diary, prize, onOpen, onDiary }) => (
  <section className="card overflow-hidden" aria-label={`Ticket ${formatLotteryNumber(n)}`}>
    <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-secondary-100 text-secondary-600">
          <Ticket className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-medium text-secondary-500">Ticket</p>
          <p className="text-2xl font-semibold tracking-tight text-secondary-900 tabular">{formatLotteryNumber(n)}</p>
          {ticket ? (
            <p className="mt-1 text-sm text-secondary-700">
              Sold to <span className="font-medium">{ticket.purchaser_name}</span>
              <span className="tabular text-secondary-500"> · {ticket.purchaser_contact}</span>
            </p>
          ) : (
            <p className="mt-1 text-sm text-secondary-500">Not recorded as sold yet.</p>
          )}
          {prize && <div className="mt-2"><PrizeTag prize={`Won ${prize}`} /></div>}
        </div>
      </div>
      {ticket && (
        <button className="btn-primary" onClick={onOpen}>
          View details <ArrowRight className="h-4 w-4" />
        </button>
      )}
    </div>
    {diary ? (
      <button
        onClick={() => onDiary(diary.diary_number)}
        className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-secondary-100 bg-secondary-50/60 px-5 py-3 text-left text-sm transition-colors hover:bg-secondary-50"
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-secondary-900">In diary <span className="tabular">{diary.diary_number}</span></span>
          <span className="tabular text-secondary-500">{formatLotteryNumber(diary.ticket_start_range)}–{formatLotteryNumber(diary.ticket_end_range)}</span>
          <StatusBadge status={diary.status} />
          <span className="text-secondary-600">{diary.issuer_name ? `with ${diary.issuer_name}` : 'still with the trust'}</span>
        </span>
        <span className="flex items-center gap-1 text-secondary-500">See all tickets in this diary <ArrowRight className="h-4 w-4" /></span>
      </button>
    ) : (
      <p className="border-t border-secondary-100 bg-secondary-50/60 px-5 py-3 text-sm text-secondary-500">
        No diary contains this ticket number in this season.
      </p>
    )}
  </section>
);

/* ================================================================
   Ticket detail modal
   ================================================================ */

const DetailItem: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <dt className="text-xs font-medium text-secondary-500">{label}</dt>
    <dd className="mt-0.5 text-sm text-secondary-900">{children}</dd>
  </div>
);

const DetailSection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section>
    <h3 className="mb-2 text-sm font-semibold text-secondary-800">{title}</h3>
    <dl className="grid grid-cols-1 gap-3 rounded-lg border border-secondary-100 bg-secondary-50/50 p-4 sm:grid-cols-2">{children}</dl>
  </section>
);

const TicketDetailModal: React.FC<{
  lotteryNumber: number | null;
  onClose: () => void;
  prizes: PrizeSummary[];
  onRegistered: () => void;
}> = ({ lotteryNumber, onClose, prizes, onRegistered }) => {
  const { db, season, canEdit } = useSeason();
  const [ticket, setTicket] = useState<TicketRow | null>(null);
  const [diary, setDiary] = useState<DiaryOverview | null>(null);
  const [winner, setWinner] = useState<WinnerRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [prizeChoice, setPrizeChoice] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (lotteryNumber == null) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPrizeChoice('');
    (async () => {
      try {
        const [t, d, w] = await Promise.all([
          db.from('ticket_sales').select(TICKET_SELECT).eq('lottery_number', lotteryNumber).maybeSingle(),
          db.from('diary_overview').select('*').lte('ticket_start_range', lotteryNumber).gte('ticket_end_range', lotteryNumber).limit(1),
          db.from('lottery_winners').select('*').eq('lottery_number', lotteryNumber).maybeSingle(),
        ]);
        if (t.error) throw t.error;
        if (d.error) throw d.error;
        if (w.error) throw w.error;
        if (cancelled) return;
        setTicket((t.data as TicketRow) ?? null);
        setDiary(d.data?.[0] ? normDiary(d.data[0]) : null);
        setWinner((w.data as WinnerRow) ?? null);
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [lotteryNumber, db, reload]);

  const prizeMeta = (name: string) => prizes.find(p => p.category_name === name);

  const registerWinner = async () => {
    if (!canEdit || !ticket || !prizeChoice) return;
    if (!ticket.purchaser_name?.trim() || !ticket.purchaser_contact?.trim()) {
      toast.error('This ticket has no buyer name or phone. Add them on the Ticket sales page first.');
      return;
    }
    setSaving(true);
    try {
      // Re-check stock against the database, not the cached list.
      const fresh = await getPrizeSummary(db);
      const prize = fresh.find(p => p.category_name === prizeChoice);
      if (!prize) throw new Error('This prize no longer exists.');
      if (prize.remaining <= 0) {
        toast.error(`All ${prize.category_name} prizes have already been given.`);
        onRegistered();
        return;
      }
      const { error: insErr } = await db.from('lottery_winners').insert([{
        lottery_number: ticket.lottery_number,
        ticket_sale_id: ticket.id,
        prize_category: prize.category_name,
        prize_quantity: prize.total_quantity,
        winner_name: ticket.purchaser_name.trim(),
        winner_contact: ticket.purchaser_contact.trim(),
        winner_address: ticket.purchaser_address?.trim() || null,
        diary_number: ticket.diary?.diary_number ?? diary?.diary_number ?? null,
      }]);
      if (insErr) {
        if (insErr.code === '23505') {
          toast.error(`Ticket ${formatLotteryNumber(ticket.lottery_number)} has already won a prize.`);
          setReload(n => n + 1);
          return;
        }
        throw insErr;
      }
      toast.success(`${ticket.purchaser_name} recorded as the winner of ${prize.category_name}`);
      setReload(n => n + 1);
      onRegistered();
    } catch (e) {
      toast.error(`Couldn't record the winner: ${errorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const open = lotteryNumber != null;
  const title = open ? `Ticket ${formatLotteryNumber(lotteryNumber!)}` : 'Ticket';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={season.name}
      size="lg"
      footer={<button className="btn-secondary" onClick={onClose}>Close</button>}
    >
      {loading ? (
        <Loader label="Loading ticket…" className="py-10" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => setReload(n => n + 1)} />
      ) : (
        <div className="space-y-5">
          {winner && (
            <div className="flex items-start gap-3 rounded-lg border border-accent/30 bg-accent-soft p-4 text-accent-ink">
              <Trophy className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">
                  Won {winner.prize_category}
                  {prizeMeta(winner.prize_category)?.name_hi ? ` (${prizeMeta(winner.prize_category)!.name_hi})` : ''}
                </p>
                <p className="text-sm">Recorded on {formatDate(winner.registered_at)} for {winner.winner_name}.</p>
              </div>
            </div>
          )}

          {ticket ? (
            <>
              <DetailSection title="Buyer">
                <DetailItem label="Name">{ticket.purchaser_name}</DetailItem>
                <DetailItem label="Phone">
                  <a className="tabular text-primary-700 underline-offset-2 hover:underline" href={`tel:${ticket.purchaser_contact}`}>{ticket.purchaser_contact}</a>
                </DetailItem>
                {ticket.purchaser_address && <div className="sm:col-span-2"><DetailItem label="Address">{ticket.purchaser_address}</DetailItem></div>}
              </DetailSection>
              <DetailSection title="Sale">
                <DetailItem label="Sold on">{formatDate(ticket.purchase_date)}</DetailItem>
                <DetailItem label="Amount paid"><span className="tabular">{formatINR(ticket.amount_paid)}</span></DetailItem>
              </DetailSection>
            </>
          ) : (
            <div className="rounded-lg border border-secondary-200 bg-secondary-50 p-4 text-sm text-secondary-600">
              This ticket has not been recorded as sold yet. If it was sold, add it on the Ticket sales page.
            </div>
          )}

          <DetailSection title="Diary and issuer">
            {diary ? (
              <>
                <DetailItem label="Diary"><span className="tabular">{diary.diary_number}</span></DetailItem>
                <DetailItem label="Tickets in diary">
                  <span className="tabular">{formatLotteryNumber(diary.ticket_start_range)}–{formatLotteryNumber(diary.ticket_end_range)}</span>
                </DetailItem>
                <DetailItem label="Diary status"><StatusBadge status={diary.status} /></DetailItem>
                <DetailItem label="Tickets sold"><span className="tabular">{formatNumber(diary.tickets_sold)} of {formatNumber(diary.total_tickets)}</span></DetailItem>
                <DetailItem label="Issuer">{ticket?.issuer?.issuer_name ?? diary.issuer_name ?? 'Still with the trust'}</DetailItem>
                <DetailItem label="Issuer phone">
                  {(ticket?.issuer?.contact_number ?? diary.issuer_contact)
                    ? <a className="tabular text-primary-700 underline-offset-2 hover:underline" href={`tel:${ticket?.issuer?.contact_number ?? diary.issuer_contact}`}>{ticket?.issuer?.contact_number ?? diary.issuer_contact}</a>
                    : '—'}
                </DetailItem>
              </>
            ) : (
              <div className="sm:col-span-2 text-sm text-secondary-500">No diary contains this ticket number.</div>
            )}
          </DetailSection>

          {canEdit && ticket && !winner && prizes.length > 0 && (
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-secondary-800">
                <Award className="h-4 w-4 text-secondary-400" /> Record as a winner
              </h3>
              <div className="flex flex-col gap-3 rounded-lg border border-secondary-100 p-4 sm:flex-row sm:items-end">
                <Field label="Prize" htmlFor="prize-choice" className="flex-1" help="Only use this on draw day, after the ticket is drawn.">
                  <select id="prize-choice" className="input" value={prizeChoice} onChange={e => setPrizeChoice(e.target.value)}>
                    <option value="">Choose a prize</option>
                    {prizes.map(p => (
                      <option key={p.id} value={p.category_name} disabled={p.remaining <= 0}>
                        {p.category_name}{p.name_hi ? ` (${p.name_hi})` : ''} – {p.remaining > 0 ? `${formatNumber(p.remaining)} of ${formatNumber(p.total_quantity)} left` : 'none left'}
                      </option>
                    ))}
                  </select>
                </Field>
                <button className="btn-success sm:mb-[1.375rem]" onClick={registerWinner} disabled={!prizeChoice || saving}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trophy className="h-4 w-4" />}
                  {saving ? 'Saving…' : 'Record winner'}
                </button>
              </div>
            </section>
          )}
        </div>
      )}
    </Modal>
  );
};
