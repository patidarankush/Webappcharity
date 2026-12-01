import { assertStructure } from '../lib/diary';

// Season registry. Each season keeps its data in its own Postgres schema
// (Season 1 = "public", Season 2 = "season2"), so seasons never mix.
// Adding a future season = run the season SQL for a new schema + add an entry here.

export interface SeasonConfig {
  id: string;
  name: string;          // "Season 2"
  year: string;          // "2026"
  schema: string;        // Postgres schema holding this season's tables
  status: 'active' | 'archived';
  /** Locked seasons can't be opened in the app (data access is also revoked in the database). */
  locked?: boolean;
  totalTickets: number;
  totalDiaries: number;
  ticketsPerDiary: number;
  lastDiaryTickets: number;
  ticketPrice: number;
  /** Date of the lucky draw (YYYY-MM-DD), shown on screens */
  drawDate?: string;
}

const STRUCTURE = {
  totalTickets: 39999,
  totalDiaries: 1819,
  ticketsPerDiary: 22,
  lastDiaryTickets: 3,
  ticketPrice: 500,
};

export const SEASONS: SeasonConfig[] = [
  { id: 'season2', name: 'Season 2', year: '2026–27', schema: 'season2', status: 'active', drawDate: '2027-01-22', ...STRUCTURE },
  { id: 'season1', name: 'Season 1', year: '2025', schema: 'public', status: 'archived', locked: true, ...STRUCTURE },
];

// Fail fast if a season's numbers don't add up (39,999 = 1,818 × 22 + 3).
SEASONS.forEach(assertStructure);

export const DEFAULT_SEASON_ID = 'season2';

/** Returns the season, never a locked one (falls back to the current season). */
export const getSeason = (id: string | null | undefined): SeasonConfig =>
  SEASONS.find(s => s.id === id && !s.locked) ?? SEASONS.find(s => s.id === DEFAULT_SEASON_ID)!;

// Trust details exactly as printed on the coupon
export const ORG_NAME = 'श्री श्याम सांवलिया चेरीटेबल ट्रस्ट, धरगाँव';
/** English form, used where Hindi can't be rendered (PDF exports) */
export const ORG_NAME_EN = 'Shri Shyam Sanwaliya Charitable Trust, Dhargaon';
export const ORG_TAGLINE = 'परमार्थ कार्य एवं सेवा संकल्प हेतु सहयोग दान';
export const ORG_ADDRESS = 'मंदिर स्थल : उमिया गेट रोड, धरगाँव तह. महेश्वर, जिला खरगोन (म.प्र.)';
export const APP_NAME = 'Lottery Management';

export const formatDrawDate = (d?: string) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : null;
