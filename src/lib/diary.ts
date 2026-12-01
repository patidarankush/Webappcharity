// Diary <-> ticket rules, in ONE place.
//
// Diaries 1 .. (totalDiaries - 1) hold `ticketsPerDiary` tickets each.
// The LAST diary is the exception and holds `lastDiaryTickets`.
// Season 1 and 2: diaries 1–1818 = 22 tickets (00001–39996),
//                 diary 1819 = 3 tickets (39997–39999), worth ₹1,500.
import type { SeasonConfig } from '../config/seasons';

type Structure = Pick<SeasonConfig, 'totalTickets' | 'totalDiaries' | 'ticketsPerDiary' | 'lastDiaryTickets' | 'ticketPrice'>;

/** True for the short last diary (diary 1819). */
export const isLastDiary = (s: Structure, diaryNumber: number) => diaryNumber === s.totalDiaries;

/** Number of tickets in a diary: 22, or 3 for the last diary. */
export const ticketsInDiary = (s: Structure, diaryNumber: number) =>
  isLastDiary(s, diaryNumber) ? s.lastDiaryTickets : s.ticketsPerDiary;

/** First and last ticket number of a diary. Diary 1819 -> 39997–39999. */
export const ticketRangeForDiary = (s: Structure, diaryNumber: number) => {
  const start = (diaryNumber - 1) * s.ticketsPerDiary + 1;
  return { start, end: start + ticketsInDiary(s, diaryNumber) - 1 };
};

/** Diary that contains a ticket. Tickets 39997–39999 -> diary 1819. */
export const diaryForTicket = (s: Structure, lotteryNumber: number) =>
  Math.min(Math.ceil(lotteryNumber / s.ticketsPerDiary), s.totalDiaries);

/** Full value of a diary: ₹11,000, or ₹1,500 for the last diary. */
export const diaryValueOf = (s: Structure, diaryNumber: number) => ticketsInDiary(s, diaryNumber) * s.ticketPrice;

export const isValidTicket = (s: Structure, n: number) => Number.isInteger(n) && n >= 1 && n <= s.totalTickets;
export const isValidDiary = (s: Structure, d: number) => Number.isInteger(d) && d >= 1 && d <= s.totalDiaries;

/** Throws if a season's numbers don't add up (e.g. someone edits the config wrongly). */
export function assertStructure(s: Structure & { name?: string }) {
  const expected = (s.totalDiaries - 1) * s.ticketsPerDiary + s.lastDiaryTickets;
  if (expected !== s.totalTickets || s.lastDiaryTickets < 1 || s.lastDiaryTickets > s.ticketsPerDiary) {
    throw new Error(
      `${s.name ?? 'Season'} structure is inconsistent: ${s.totalDiaries - 1} diaries × ${s.ticketsPerDiary} + ` +
      `last diary ${s.lastDiaryTickets} = ${expected}, but totalTickets is ${s.totalTickets}.`
    );
  }
}
