// All money math happens in integer cents; these helpers exist only for display.

const fmtCache = new Map<string, Intl.NumberFormat>();

function fmt(currency: string): Intl.NumberFormat {
  let f = fmtCache.get(currency);
  if (!f) {
    f = new Intl.NumberFormat('en-AU', { style: 'currency', currency });
    fmtCache.set(currency, f);
  }
  return f;
}

export type SignMode = 'auto' | 'always' | 'never';

/**
 * Format integer cents as currency. sign 'auto' keeps the natural minus,
 * 'always' prefixes "+" on positives, 'never' formats the absolute value.
 */
export function formatCents(cents: number, currency = 'AUD', sign: SignMode = 'auto'): string {
  const abs = fmt(currency).format(Math.abs(cents) / 100);
  if (sign === 'never') return abs;
  if (cents < 0) return `-${abs}`;
  if (sign === 'always' && cents > 0) return `+${abs}`;
  return abs;
}

/** Whole-dollar display for axes/summaries: "$1,240" (rounds). */
export function formatWholeDollars(cents: number, currency = 'AUD'): string {
  const f = new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  });
  const abs = f.format(Math.round(Math.abs(cents) / 100));
  return cents < 0 ? `-${abs}` : abs;
}

/** Compact display for chart axes: "$1.2k", "$85". */
export function formatCompact(cents: number): string {
  const dollars = Math.abs(cents) / 100;
  const sign = cents < 0 ? '-' : '';
  if (dollars >= 1000) {
    const k = dollars / 1000;
    return `${sign}$${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10}k`;
  }
  return `${sign}$${Math.round(dollars)}`;
}

/** Split for hero rendering: $12,482 with small cents. Sign handled by caller via `neg`. */
export function heroParts(cents: number): { neg: boolean; dollars: string; cents: string } {
  const abs = Math.abs(cents);
  return {
    neg: cents < 0,
    dollars: new Intl.NumberFormat('en-AU').format(Math.floor(abs / 100)),
    cents: String(abs % 100).padStart(2, '0'),
  };
}
