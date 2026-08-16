// Recurring-payment detection (plan §6.5) — pure functions over row arrays.
//
// Candidates: SETTLED, external debits only, grouped by normalized merchant key.
// A group is recurring iff:
//   • ≥3 occurrences spanning ≥40 days,
//   • the median gap between consecutive occurrences (local calendar days) lands
//     in a cadence window — weekly 6–8, fortnightly 13–16, monthly 27–33,
//     quarterly 84–98, yearly 350–380,
//   • amount stability holds: median absolute deviation of the amounts is
//     ≤ max(150 cents, 15% of the median amount).

import { addDays, differenceInCalendarDays, format, parseISO, startOfDay } from 'date-fns';
import type { TransactionRow } from './db';
import { dayKeyOf, isExternal, merchantKey } from './metrics';

export interface RecurringItem {
  /** Merchant key (normalized description) — pass to Activity's `?merchant=` filter. */
  key: string;
  /** Display label: the most common raw description in the group. */
  name: string;
  cadence: 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'yearly';
  /** Positive. */
  medianAmountCents: number;
  /** 'YYYY-MM-DD' local date of the last occurrence. */
  lastDate: string;
  /** 'YYYY-MM-DD' — lastDate + median gap. */
  nextDue: string;
  status: 'upcoming' | 'overdue';
  /** Median amount normalized to a monthly figure (weekly ×52/12, quarterly ÷3, …). */
  monthlyEquivalentCents: number;
}

type Cadence = RecurringItem['cadence'];

const CADENCE_WINDOWS: ReadonlyArray<{
  cadence: Cadence;
  minGap: number;
  maxGap: number;
  perYear: number;
}> = [
  { cadence: 'weekly', minGap: 6, maxGap: 8, perYear: 52 },
  { cadence: 'fortnightly', minGap: 13, maxGap: 16, perYear: 26 },
  { cadence: 'monthly', minGap: 27, maxGap: 33, perYear: 12 },
  { cadence: 'quarterly', minGap: 84, maxGap: 98, perYear: 4 },
  { cadence: 'yearly', minGap: 350, maxGap: 380, perYear: 1 },
];

const MIN_OCCURRENCES = 3;
const MIN_SPAN_DAYS = 40;
const MAD_FLOOR_CENTS = 150;
const MAD_RELATIVE = 0.15;

/** Median of a non-empty list; even lengths average the middle pair (may be fractional). */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mostCommonDescription(txns: TransactionRow[]): string {
  const counts = new Map<string, number>();
  let best = '';
  let bestCount = 0;
  for (const t of txns) {
    const c = (counts.get(t.description) ?? 0) + 1;
    counts.set(t.description, c);
    if (c > bestCount) {
      bestCount = c;
      best = t.description;
    }
  }
  return best;
}

/**
 * Detect recurring merchants per the rules above. Sorted by nextDue ascending
 * (ties broken by key so ordering is deterministic).
 */
export function detectRecurring(rows: TransactionRow[]): RecurringItem[] {
  const groups = new Map<string, TransactionRow[]>();
  for (const t of rows) {
    if (t.status !== 'SETTLED' || !isExternal(t) || t.amountCents >= 0) continue;
    const key = merchantKey(t.description);
    if (!key) continue;
    const g = groups.get(key);
    if (g) g.push(t);
    else groups.set(key, [t]);
  }

  const todayKey = format(new Date(), 'yyyy-MM-dd');
  const items: RecurringItem[] = [];

  for (const [key, txns] of groups) {
    if (txns.length < MIN_OCCURRENCES) continue;

    const dated = txns
      .map((t) => ({ t, at: parseISO(t.createdAt) }))
      .sort((a, b) => a.at.getTime() - b.at.getTime());

    const first = dated[0];
    const last = dated[dated.length - 1];
    if (differenceInCalendarDays(last.at, first.at) < MIN_SPAN_DAYS) continue;

    const gaps: number[] = [];
    for (let i = 1; i < dated.length; i++) {
      gaps.push(differenceInCalendarDays(dated[i].at, dated[i - 1].at));
    }
    const medianGap = median(gaps);
    const window = CADENCE_WINDOWS.find((w) => medianGap >= w.minGap && medianGap <= w.maxGap);
    if (!window) continue;

    const amounts = dated.map((d) => -d.t.amountCents); // positive
    const medianAmount = median(amounts);
    const mad = median(amounts.map((a) => Math.abs(a - medianAmount)));
    if (mad > Math.max(MAD_FLOOR_CENTS, MAD_RELATIVE * medianAmount)) continue;

    const nextDue = format(addDays(startOfDay(last.at), Math.round(medianGap)), 'yyyy-MM-dd');
    // A merchant overdue by more than a full cycle (floor 14 days) has lapsed,
    // not recurring — without this, one-time habits linger as "overdue" forever.
    const lapsedCutoff = format(
      addDays(startOfDay(new Date()), -Math.max(14, Math.round(medianGap))),
      'yyyy-MM-dd',
    );
    if (nextDue < lapsedCutoff) continue;
    items.push({
      key,
      name: mostCommonDescription(txns),
      cadence: window.cadence,
      medianAmountCents: Math.round(medianAmount),
      lastDate: dayKeyOf(last.t.createdAt),
      nextDue,
      status: nextDue < todayKey ? 'overdue' : 'upcoming', // 'YYYY-MM-DD' compares lexicographically
      monthlyEquivalentCents: Math.round((medianAmount * window.perYear) / 12),
    });
  }

  items.sort((a, b) => a.nextDue.localeCompare(b.nextDue) || a.key.localeCompare(b.key));
  return items;
}

/** Σ normalized-to-monthly amounts — "$412/month across 7 subscriptions". */
export function recurringMonthlyTotal(items: RecurringItem[]): number {
  return items.reduce((sum, item) => sum + item.monthlyEquivalentCents, 0);
}
