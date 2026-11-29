import type { DiaryStatus } from './data';

/** Single source of truth for how diary statuses are named and coloured. */
export const DIARY_STATUS: Record<DiaryStatus, { label: string; hint: string; badge: string; swatch: string; hex: string }> = {
  available: { label: 'Not allotted', hint: 'Still with the trust', badge: 'badge-neutral',  swatch: 'bg-status-available', hex: '#E3E6EF' },
  allotted:  { label: 'With issuer',  hint: 'Allotted, money pending', badge: 'badge-pending', swatch: 'bg-status-allotted',  hex: '#F2B33D' },
  fully_sold:{ label: 'Fully sold',   hint: 'All tickets sold, money pending', badge: 'badge-info', swatch: 'bg-status-sold', hex: '#5B7FD6' },
  paid:      { label: 'Paid',         hint: 'Money received', badge: 'badge-paid',    swatch: 'bg-status-paid',      hex: '#1F8A5B' },
  returned:  { label: 'Returned',     hint: 'Returned to the trust', badge: 'badge-returned', swatch: 'bg-status-returned', hex: '#9AA1B5' },
};

/** Statuses an admin can set on an allotment (available = no allotment). */
export const ALLOTMENT_STATUSES: Exclude<DiaryStatus, 'available'>[] = ['allotted', 'fully_sold', 'paid', 'returned'];
