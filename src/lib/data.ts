// Shared data layer. Every page reads its numbers from here so the same
// figure is computed the same way everywhere (backed by the SQL views
// diary_overview, season_stats, issuer_summary, prize_summary).
import type { SeasonDb } from '../contexts/SeasonContext';

export type DiaryStatus = 'available' | 'allotted' | 'fully_sold' | 'paid' | 'returned';

export interface SeasonStats {
  total_tickets: number;
  total_diaries: number;
  tickets_sold: number;
  tickets_value: number;
  diaries_available: number;
  diaries_allotted: number;
  diaries_fully_sold: number;
  diaries_paid: number;
  diaries_returned: number;
  amount_collected: number;
  amount_pending: number;
  total_potential: number;
  total_issuers: number;
  winners_declared: number;
  total_prizes: number;
}

export interface DiaryOverview {
  diary_id: string;
  diary_number: number;
  ticket_start_range: number;
  ticket_end_range: number;
  total_tickets: number;
  expected_amount: number;
  allotment_id: string | null;
  issuer_id: string | null;
  issuer_name: string | null;
  issuer_contact: string | null;
  allotment_date: string | null;
  notes: string | null;
  status_updated_at: string | null;
  status: DiaryStatus;
  amount_collected: number;
  amount_pending: number;
  tickets_sold: number;
  tickets_value: number;
}

export interface IssuerSummary {
  issuer_id: string;
  issuer_name: string;
  contact_number: string;
  address: string | null;
  diaries_held: number;
  diaries_paid: number;
  diaries_pending: number;
  tickets_sold: number;
  tickets_value: number;
  amount_collected: number;
  amount_pending: number;
  collection_pct: number;
}

export interface PrizeSummary {
  id: string;
  category_name: string;
  name_hi: string | null;
  total_quantity: number;
  sort_order: number;
  winners_count: number;
  remaining: number;
  /** Season 2 only, e.g. "या 8 लाख". Absent in Season 1. */
  cash_option?: string | null;
}

const PAGE = 1000;

/**
 * Fetch every row of a query, past Supabase's 1,000-row response limit.
 * Pass a factory that builds the query for a given range.
 */
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

const num = (v: unknown) => (v == null ? 0 : Number(v));

export async function getSeasonStats(db: SeasonDb): Promise<SeasonStats> {
  const { data, error } = await db.from('season_stats').select('*').single();
  if (error) throw error;
  const out: any = {};
  Object.entries(data as Record<string, unknown>).forEach(([k, v]) => (out[k] = num(v)));
  return out as SeasonStats;
}

export async function getDiaryOverview(db: SeasonDb): Promise<DiaryOverview[]> {
  const rows = await fetchAll<DiaryOverview>((from, to) =>
    db.from('diary_overview').select('*').order('diary_number').range(from, to)
  );
  return rows.map(r => ({
    ...r,
    expected_amount: num(r.expected_amount),
    amount_collected: num(r.amount_collected),
    amount_pending: num(r.amount_pending),
    tickets_sold: num(r.tickets_sold),
    tickets_value: num(r.tickets_value),
  }));
}

export async function getIssuerSummary(db: SeasonDb): Promise<IssuerSummary[]> {
  const rows = await fetchAll<IssuerSummary>((from, to) =>
    db.from('issuer_summary').select('*').order('issuer_name').range(from, to)
  );
  return rows.map(r => ({
    ...r,
    tickets_value: num(r.tickets_value),
    amount_collected: num(r.amount_collected),
    amount_pending: num(r.amount_pending),
    collection_pct: num(r.collection_pct),
  }));
}

export async function getPrizeSummary(db: SeasonDb): Promise<PrizeSummary[]> {
  const { data, error } = await db.from('prize_summary').select('*').order('sort_order');
  if (error) throw error;
  return (data ?? []) as PrizeSummary[];
}

// ---------- formatting ----------
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const nf = new Intl.NumberFormat('en-IN');

export const formatINR = (v: number | null | undefined) => inr.format(Math.round(num(v)));
export const formatNumber = (v: number | null | undefined) => nf.format(num(v));

/** Indian short form: 18,59,000 -> "18.59 L", 1,99,95,000 -> "2.00 Cr" */
export const formatINRShort = (v: number | null | undefined) => {
  const n = num(v);
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return formatINR(n);
};

export const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

export const formatDate = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const errorMessage = (e: any) =>
  e?.message || e?.error_description || (typeof e === 'string' ? e : 'Something went wrong');
