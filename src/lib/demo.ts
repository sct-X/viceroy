// Demo dataset — deterministic (mulberry32, seed 42), dates relative to `new Date()`
// at seed time. Populates the exact same Dexie tables as the live sync so every
// screen and metric downstream is oblivious to the source. See plan §6.6.

import { addDays, endOfMonth, format, startOfDay, subDays, subMonths } from 'date-fns';
import {
  db,
  getMeta,
  setMeta,
  type AccountRow,
  type CategoryRow,
  type SnapshotRow,
  type TransactionRow,
} from './db';
import { getSyncDepth } from './settings';

export const DEMO_TOAST = 'Demo — not saved to Up';

// ---------------------------------------------------------------------------
// Deterministic PRNG
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Fixed identities
// ---------------------------------------------------------------------------

const SPENDING = 'demo-acc-spending';
const HOLIDAY = 'demo-acc-holiday';
const EMERGENCY = 'demo-acc-emergency';
const CARD_SUFFIX = '0553';
const MONTHS_BACK = 9;
const SNAPSHOT_DAYS = 95; // covers the Home 90-day sparkline

// Category tree mirroring Up's real slugs (live mode always uses /categories;
// these only need internal consistency).
const PARENTS: CategoryRow[] = [
  { id: 'good-life', name: 'Good Life', parentId: null },
  { id: 'home', name: 'Home', parentId: null },
  { id: 'personal', name: 'Personal', parentId: null },
  { id: 'transport', name: 'Transport', parentId: null },
];

const CHILDREN: CategoryRow[] = [
  { id: 'restaurants-and-cafes', name: 'Restaurants & Cafés', parentId: 'good-life' },
  { id: 'takeaway', name: 'Takeaway', parentId: 'good-life' },
  { id: 'pubs-and-bars', name: 'Pubs & Bars', parentId: 'good-life' },
  { id: 'events-and-gigs', name: 'Events & Gigs', parentId: 'good-life' },
  { id: 'tv-and-music', name: 'TV, Music & Streaming', parentId: 'good-life' },
  { id: 'holidays-and-travel', name: 'Holidays & Travel', parentId: 'good-life' },
  { id: 'rent-and-mortgage', name: 'Rent & Mortgage', parentId: 'home' },
  { id: 'groceries', name: 'Groceries', parentId: 'home' },
  { id: 'utilities', name: 'Utilities', parentId: 'home' },
  { id: 'homeware-and-appliances', name: 'Homeware & Appliances', parentId: 'home' },
  { id: 'fitness-and-wellbeing', name: 'Fitness & Wellbeing', parentId: 'personal' },
  { id: 'internet', name: 'Internet', parentId: 'personal' },
  { id: 'mobile-phone', name: 'Mobile Phone', parentId: 'personal' },
  { id: 'health-and-medical', name: 'Health & Medical', parentId: 'personal' },
  { id: 'technology', name: 'Technology', parentId: 'personal' },
  { id: 'gifts-and-charity', name: 'Gifts & Charity', parentId: 'personal' },
  { id: 'public-transport', name: 'Public Transport', parentId: 'transport' },
  { id: 'fuel', name: 'Fuel', parentId: 'transport' },
  { id: 'car-insurance-and-maintenance', name: 'Car Insurance & Maintenance', parentId: 'transport' },
  { id: 'taxis-and-share-cars', name: 'Taxis & Share Cars', parentId: 'transport' },
  { id: 'parking', name: 'Parking', parentId: 'transport' },
];

// Sydney merchant pools
const GROCERS = ['Woolworths Metro', 'Coles', 'ALDI', 'Harris Farm Markets', 'IGA Newtown'] as const;
const CAFES = ['Single O', 'Mecca Coffee', 'Sample Coffee', 'Reuben Hills', 'Gumption Coffee'] as const;
const LUNCH = ['Soul Origin', 'Fishbowl', 'Guzman y Gomez', 'Sushi Hub', 'Chat Thai', 'Mad Mex'] as const;
const DINNER = ['Ippudo Sydney', 'The Grounds of Alexandria', 'Mr Wong', 'Bodega 1904', 'Continental Deli'] as const;
const PUBS = ['Opera Bar', 'The Clock Hotel', 'Young Henrys', 'The Royal Leichhardt'] as const;
const EVENTS = ['Ticketek', 'Hoyts Broadway', 'Sydney Opera House', 'Moshtix'] as const;
const GIFTS = ['Etsy', 'Oxfam Australia'] as const;
const FUEL = ['Ampol Foodary', 'BP Connect'] as const;
const SHOPS = [
  { name: 'Kmart', cat: 'homeware-and-appliances', min: 1900, max: 9800 },
  { name: 'IKEA Tempe', cat: 'homeware-and-appliances', min: 3500, max: 24500 },
  { name: 'JB Hi-Fi', cat: 'technology', min: 2900, max: 19900 },
  { name: 'Amazon AU', cat: 'technology', min: 1900, max: 15900 },
  { name: 'Chemist Warehouse', cat: 'health-and-medical', min: 1200, max: 6900 },
  { name: 'Priceline Pharmacy', cat: 'health-and-medical', min: 900, max: 4200 },
] as const;

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

interface TxOpts {
  date: Date;
  amountCents: number; // signed: negative = money out
  description: string;
  accountId?: string; // default: Spending
  categoryId?: string;
  transferAccountId?: string;
  status?: 'HELD' | 'SETTLED';
  rawText?: string;
  message?: string;
  cardMethod?: 'CONTACTLESS' | 'CARD_PIN' | 'ECOMMERCE';
  roundUp?: boolean; // round to next dollar (card purchases)
  foreignAmountCents?: number;
  foreignCurrency?: string;
  cashbackCents?: number;
  cashbackDescription?: string;
  tags?: string[];
  noteText?: string;
  isCategorizable?: boolean;
  transactionType?: string;
}

interface DemoData {
  accounts: AccountRow[];
  categories: CategoryRow[];
  transactions: TransactionRow[];
  snapshots: SnapshotRow[];
}

export function generateDemoData(now: Date): DemoData {
  const rand = mulberry32(42);
  const randInt = (min: number, max: number): number => min + Math.floor(rand() * (max - min + 1));
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];
  const chance = (p: number): boolean => rand() < p;

  const dayStart = startOfDay(now);
  const windowStart = subMonths(dayStart, MONTHS_BACK);
  const nowMs = now.getTime();
  const startMs = windowStart.getTime();

  // Time-of-day helper (adds deterministic second jitter)
  const at = (day: Date, hour: number, minute: number): Date => {
    const d = new Date(day);
    d.setHours(hour, minute, randInt(0, 59), 0);
    return d;
  };

  const parentOf = new Map<string, string>();
  for (const c of CHILDREN) if (c.parentId) parentOf.set(c.id, c.parentId);

  let seq = 0;
  const transactions: TransactionRow[] = [];

  const push = (o: TxOpts): void => {
    if (o.date.getTime() > nowMs || o.date.getTime() < startMs) return;
    const id = `demo-tx-${String(++seq).padStart(4, '0')}`;
    const status = o.status ?? 'SETTLED';
    const categoryId = o.categoryId ?? null;
    const absCents = Math.abs(o.amountCents) % 100;
    const roundUpCents = o.roundUp && o.cardMethod && absCents !== 0 ? -(100 - absCents) : null;
    transactions.push({
      id,
      createdAt: o.date.toISOString(),
      settledAt: status === 'SETTLED' ? o.date.toISOString() : null,
      status,
      description: o.description,
      rawText: o.rawText ?? (o.cardMethod ? `${o.description.toUpperCase()} SYDNEY NS AUS` : null),
      message: o.message ?? null,
      amountCents: o.amountCents,
      currency: 'AUD',
      foreignAmountCents: o.foreignAmountCents ?? null,
      foreignCurrency: o.foreignCurrency ?? null,
      accountId: o.accountId ?? SPENDING,
      transferAccountId: o.transferAccountId ?? null,
      categoryId,
      parentCategoryId: categoryId ? (parentOf.get(categoryId) ?? null) : null,
      tags: o.tags ?? [],
      isCategorizable: o.isCategorizable ?? o.amountCents < 0,
      roundUpCents,
      cashbackCents: o.cashbackCents ?? null,
      cashbackDescription: o.cashbackDescription ?? null,
      cardMethod: o.cardMethod ?? null,
      cardSuffix: o.cardMethod ? CARD_SUFFIX : null,
      noteText: o.noteText ?? null,
      performedBy: null,
      transactionType:
        o.transactionType ??
        (o.transferAccountId
          ? 'Transfer'
          : o.cardMethod
            ? 'Purchase'
            : o.amountCents > 0
              ? 'Direct Credit'
              : 'Direct Debit'),
      deepLinkURL: `up://transactions/${id}`,
    });
  };

  // --- Fortnightly salary (~+$2,450), most recent 4 days ago -------------------
  for (let d = subDays(dayStart, 4); d.getTime() >= startMs; d = subDays(d, 14)) {
    push({
      date: at(d, 7, 2),
      amountCents: 245000,
      description: 'Meridian Digital Pty Ltd',
      message: 'Salary',
      isCategorizable: false,
    });
  }

  // --- Monthly rent −$2,300 on the 1st ----------------------------------------
  for (let k = 0; k <= MONTHS_BACK; k++) {
    const m = subMonths(dayStart, k);
    push({
      date: new Date(m.getFullYear(), m.getMonth(), 1, 8, 15, randInt(0, 59)),
      amountCents: -230000,
      description: 'Ray White Surry Hills',
      message: 'Rent · 44 Foveaux St',
      categoryId: 'rent-and-mortgage',
    });
  }

  // --- Subscriptions at exact cadences (recurring detection must fire) --------
  const monthlySub = (
    offsetDays: number,
    amountCents: number,
    description: string,
    categoryId: string,
    hour: number,
    rawText?: string,
  ): void => {
    const base = subDays(dayStart, offsetDays);
    for (let k = 0; ; k++) {
      const d = subMonths(base, k);
      if (d.getTime() < startMs) break;
      push({
        date: at(d, hour, randInt(0, 59)),
        amountCents,
        description,
        categoryId,
        cardMethod: 'ECOMMERCE',
        rawText,
        });
    }
  };
  monthlySub(8, -1399, 'Spotify', 'tv-and-music', 4);
  monthlySub(17, -499, 'iCloud', 'technology', 5, 'APPLE.COM/BILL SYDNEY NS AUS');
  monthlySub(12, -3200, 'amaysim Mobile', 'mobile-phone', 6);
  monthlySub(21, -7900, 'Aussie Broadband', 'internet', 7);

  // Gym — fortnightly direct debit, $27.90
  for (let d = subDays(dayStart, 6); d.getTime() >= startMs; d = subDays(d, 14)) {
    push({
      date: at(d, 5, 30),
      amountCents: -2790,
      description: 'Fitness First',
      categoryId: 'fitness-and-wellbeing',
      rawText: 'FITNESS FIRST AUSTRALIA DD',
    });
  }

  // Car insurance — quarterly, $221.40 (3 hits spanning ~182 days)
  for (let k = 0; k < 4; k++) {
    push({
      date: at(subDays(dayStart, 33 + 91 * k), 6, 10),
      amountCents: -22140,
      description: 'NRMA Insurance',
      categoryId: 'car-insurance-and-maintenance',
      rawText: 'NRMA INSURANCE LTD DD',
    });
  }

  // Energy — quarterly bill, slight variation
  const energyAmounts = [-18320, -17650, -19480, -18940];
  for (let k = 0; k < 4; k++) {
    push({
      date: at(subDays(dayStart, 47 + 91 * k), 9, 20),
      amountCents: energyAmounts[k],
      description: 'AGL Energy',
      categoryId: 'utilities',
      message: 'Electricity',
    });
  }

  // --- Monthly-ish transport --------------------------------------------------
  for (let k = 0; k <= MONTHS_BACK; k++) {
    const base = subMonths(subDays(dayStart, 9), k);
    // Opal auto top-up (constant amount, jittered day)
    push({
      date: at(addDays(base, randInt(-4, 4)), randInt(7, 20), randInt(0, 59)),
      amountCents: -4000,
      description: 'Transport for NSW Opal',
      categoryId: 'public-transport',
      cardMethod: 'ECOMMERCE',
    });
    // Fuel
    push({
      date: at(addDays(base, randInt(3, 12)), randInt(10, 18), randInt(0, 59)),
      amountCents: -randInt(5200, 8600),
      description: pick(FUEL),
      categoryId: 'fuel',
      cardMethod: 'CARD_PIN',
      roundUp: true,
    });
  }

  // --- Weekly discretionary spending ------------------------------------------
  for (let ws = new Date(windowStart); ws.getTime() <= nowMs; ws = addDays(ws, 7)) {
    const onDay = (offset: number): Date => addDays(ws, offset);

    // Groceries 2–3×/week, $38–$142
    const nGroc = 2 + (chance(0.3) ? 1 : 0);
    for (let i = 0; i < nGroc; i++) {
      push({
        date: at(onDay(randInt(0, 6)), randInt(16, 19), randInt(0, 59)),
        amountCents: -randInt(3800, 14200),
        description: pick(GROCERS),
        categoryId: 'groceries',
        cardMethod: 'CONTACTLESS',
        roundUp: chance(0.75),
        });
    }
    // Coffee 1–2×/week (wide price spread so cafés never read as subscriptions)
    const nCoffee = randInt(1, 2);
    for (let i = 0; i < nCoffee; i++) {
      push({
        date: at(onDay(randInt(0, 6)), randInt(7, 9), randInt(0, 59)),
        amountCents: -randInt(380, 1150),
        description: pick(CAFES),
        categoryId: 'restaurants-and-cafes',
        cardMethod: 'CONTACTLESS',
        roundUp: true,
        });
    }
    // Lunch / takeaway (wide spread — keeps casual merchants out of Recurring)
    const nLunch = 1 + (chance(0.4) ? 1 : 0);
    for (let i = 0; i < nLunch; i++) {
      push({
        date: at(onDay(randInt(0, 6)), randInt(12, 13), randInt(0, 59)),
        amountCents: -randInt(900, 3400),
        description: pick(LUNCH),
        categoryId: 'takeaway',
        cardMethod: 'CONTACTLESS',
        roundUp: chance(0.6),
        });
    }
    if (chance(0.35)) {
      push({
        date: at(onDay(randInt(4, 6)), randInt(19, 21), randInt(0, 59)),
        amountCents: -randInt(4500, 12000),
        description: pick(DINNER),
        categoryId: 'restaurants-and-cafes',
        cardMethod: 'CONTACTLESS',
        roundUp: chance(0.5),
        });
    }
    if (chance(0.2)) {
      push({
        date: at(onDay(randInt(4, 6)), randInt(17, 22), randInt(0, 59)),
        amountCents: -randInt(1800, 6200),
        description: pick(PUBS),
        categoryId: 'pubs-and-bars',
        cardMethod: 'CONTACTLESS',
        roundUp: chance(0.5),
        });
    }
    if (chance(0.2)) {
      push({
        date: at(onDay(randInt(0, 6)), randInt(8, 23), randInt(0, 59)),
        amountCents: -randInt(1400, 3900),
        description: 'Uber* Trip',
        categoryId: 'taxis-and-share-cars',
        cardMethod: 'ECOMMERCE',
        });
    }
    if (chance(0.3)) {
      const shop = pick(SHOPS);
      push({
        date: at(onDay(randInt(0, 6)), randInt(10, 17), randInt(0, 59)),
        amountCents: -randInt(shop.min, shop.max),
        description: shop.name,
        categoryId: shop.cat,
        cardMethod: chance(0.5) ? 'CONTACTLESS' : 'ECOMMERCE',
        roundUp: chance(0.5),
        });
    }
    if (chance(0.12)) {
      push({
        date: at(onDay(randInt(3, 6)), randInt(18, 21), randInt(0, 59)),
        amountCents: -randInt(2400, 14900),
        description: pick(EVENTS),
        categoryId: 'events-and-gigs',
        cardMethod: 'ECOMMERCE',
        });
    }
    if (chance(0.08)) {
      push({
        date: at(onDay(randInt(0, 6)), randInt(9, 20), randInt(0, 59)),
        amountCents: -randInt(1500, 8900),
        description: pick(GIFTS),
        categoryId: 'gifts-and-charity',
        cardMethod: 'ECOMMERCE',
        });
    }
  }

  // --- Internal transfers (the transfer-exclusion proof) ----------------------
  // Weekly $150 Spending → 🏝 Holiday, mirrored credit in the saver.
  const holidayTransferMs: number[] = [];
  for (let d = subDays(dayStart, 2); d.getTime() >= startMs; d = subDays(d, 7)) {
    const t = at(d, 9, 0);
    holidayTransferMs.push(t.getTime());
    push({
      date: t,
      amountCents: -15000,
      description: 'Transfer to 🏝 Holiday',
      transferAccountId: HOLIDAY,
      isCategorizable: false,
    });
    push({
      date: t,
      amountCents: 15000,
      description: 'Transfer from Spending',
      accountId: HOLIDAY,
      transferAccountId: SPENDING,
      isCategorizable: false,
    });
  }
  // Monthly $200 Spending → 🛟 Emergency
  const emergencyTransferMs: number[] = [];
  for (let k = 0; k <= MONTHS_BACK; k++) {
    const t = at(subMonths(subDays(dayStart, 12), k), 9, 5);
    if (t.getTime() < startMs) continue;
    emergencyTransferMs.push(t.getTime());
    push({
      date: t,
      amountCents: -20000,
      description: 'Transfer to 🛟 Emergency',
      transferAccountId: EMERGENCY,
      isCategorizable: false,
    });
    push({
      date: t,
      amountCents: 20000,
      description: 'Transfer from Spending',
      accountId: EMERGENCY,
      transferAccountId: SPENDING,
      isCategorizable: false,
    });
  }

  // --- Saver interest (external credits, end of month) ------------------------
  const HOLIDAY_OPENING = 40000;
  const EMERGENCY_OPENING = 520000;
  for (let k = 0; k <= MONTHS_BACK; k++) {
    const eom = endOfMonth(subMonths(dayStart, k));
    if (eom.getTime() > nowMs || eom.getTime() < startMs) continue;
    const t = at(startOfDay(eom), 20, 30);
    const holidayBal =
      HOLIDAY_OPENING + 15000 * holidayTransferMs.filter((ms) => ms <= t.getTime()).length;
    const emergencyBal =
      EMERGENCY_OPENING + 20000 * emergencyTransferMs.filter((ms) => ms <= t.getTime()).length;
    push({
      date: t,
      amountCents: Math.max(1, Math.round((holidayBal * 0.045) / 12)),
      description: 'Interest',
      accountId: HOLIDAY,
      isCategorizable: false,
    });
    push({
      date: at(startOfDay(eom), 20, 31),
      amountCents: Math.max(1, Math.round((emergencyBal * 0.045) / 12)),
      description: 'Interest',
      accountId: EMERGENCY,
      isCategorizable: false,
    });
  }

  // --- Foreign-currency purchases ---------------------------------------------
  push({
    date: at(subDays(dayStart, 98), 19, 42),
    amountCents: -16250,
    description: 'Grand Hyatt Bali',
    categoryId: 'holidays-and-travel',
    cardMethod: 'CONTACTLESS',
    rawText: 'GRAND HYATT BALI NUSA DUA IDN',
    foreignAmountCents: -165000000, // IDR 1,650,000.00
    foreignCurrency: 'IDR',
    tags: ['bali-trip'],
  });
  push({
    date: at(subDays(dayStart, 97), 12, 8),
    amountCents: -4890,
    description: 'Potato Head Beach Club',
    categoryId: 'restaurants-and-cafes',
    cardMethod: 'CONTACTLESS',
    rawText: 'PT HEAD BEACH CLUB SEMINYAK IDN',
    foreignAmountCents: -49600000, // IDR 496,000.00
    foreignCurrency: 'IDR',
    tags: ['bali-trip'],
  });
  push({
    date: at(subDays(dayStart, 41), 22, 17),
    amountCents: -3650,
    description: 'Steam Purchase',
    categoryId: 'technology',
    cardMethod: 'ECOMMERCE',
    rawText: 'STEAMGAMES.COM 425952 DEU',
    foreignAmountCents: -2399, // USD 23.99
    foreignCurrency: 'USD',
  });

  // --- Flavour one-offs ---------------------------------------------------------
  push({
    date: at(subDays(dayStart, 23), 13, 5),
    amountCents: -12995,
    description: 'JB Hi-Fi',
    categoryId: 'technology',
    cardMethod: 'CONTACTLESS',
    roundUp: true,
    cashbackCents: 500,
    cashbackDescription: '5% Up cashback offer',
  });
  push({
    date: at(subDays(dayStart, 37), 20, 12),
    amountCents: -18450,
    description: 'Bodega 1904',
    categoryId: 'restaurants-and-cafes',
    cardMethod: 'CONTACTLESS',
    roundUp: true,
    tags: ['date-night'],
    noteText: 'Anniversary dinner',
  });

  // --- HELD transactions in the last 72 h --------------------------------------
  push({
    date: new Date(nowMs - 5 * 3600e3),
    amountCents: -5420,
    description: 'Woolworths Metro',
    categoryId: 'groceries',
    cardMethod: 'CONTACTLESS',
    status: 'HELD',
  });
  push({
    date: new Date(nowMs - 27 * 3600e3),
    amountCents: -2740,
    description: 'Uber* Trip',
    categoryId: 'taxis-and-share-cars',
    cardMethod: 'ECOMMERCE',
    status: 'HELD',
  });
  push({
    date: new Date(nowMs - 51 * 3600e3),
    amountCents: -3999,
    description: 'Amazon AU',
    categoryId: 'technology',
    cardMethod: 'ECOMMERCE',
    status: 'HELD',
  });

  // --- Balances that foot -------------------------------------------------------
  // balance = opening + Σ txn amounts, with the Spending opening chosen so the
  // running balance never dips below a cash buffer. Savers only receive credits,
  // so they can never go negative.
  const sumFor = (accountId: string): number =>
    transactions.reduce((acc, t) => (t.accountId === accountId ? acc + t.amountCents : acc), 0);

  const spendingChrono = transactions
    .filter((t) => t.accountId === SPENDING)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  let running = 0;
  let minRunning = 0;
  for (const t of spendingChrono) {
    running += t.amountCents;
    if (running < minRunning) minRunning = running;
  }
  const spendingOpening = Math.max(180000, 60000 - minRunning);

  const balances: Record<string, number> = {
    [SPENDING]: spendingOpening + running,
    [HOLIDAY]: HOLIDAY_OPENING + sumFor(HOLIDAY),
    [EMERGENCY]: EMERGENCY_OPENING + sumFor(EMERGENCY),
  };

  const nowIso = now.toISOString();
  const accounts: AccountRow[] = [
    {
      id: SPENDING,
      displayName: 'Spending',
      accountType: 'TRANSACTIONAL',
      ownershipType: 'INDIVIDUAL',
      balanceCents: balances[SPENDING],
      currency: 'AUD',
      createdAt: subMonths(dayStart, 30).toISOString(),
      fetchedAt: nowIso,
    },
    {
      id: HOLIDAY,
      displayName: '🏝 Holiday',
      accountType: 'SAVER',
      ownershipType: 'INDIVIDUAL',
      balanceCents: balances[HOLIDAY],
      currency: 'AUD',
      createdAt: subMonths(dayStart, 26).toISOString(),
      fetchedAt: nowIso,
    },
    {
      id: EMERGENCY,
      displayName: '🛟 Emergency',
      accountType: 'SAVER',
      ownershipType: 'INDIVIDUAL',
      balanceCents: balances[EMERGENCY],
      currency: 'AUD',
      createdAt: subMonths(dayStart, 26).toISOString(),
      fetchedAt: nowIso,
    },
  ];

  // --- Daily snapshots (exact reconstruction, so charts agree with balances) ----
  const txCompact = transactions.map((t) => ({
    ms: new Date(t.createdAt).getTime(),
    accountId: t.accountId,
    amountCents: t.amountCents,
  }));
  const snapshots: SnapshotRow[] = [];
  for (let i = SNAPSHOT_DAYS - 1; i >= 0; i--) {
    const day = subDays(dayStart, i);
    const cutoffMs = addDays(day, 1).getTime(); // start of the next local day
    const byAccount: Record<string, number> = { ...balances };
    for (const t of txCompact) {
      if (t.ms >= cutoffMs) byAccount[t.accountId] -= t.amountCents;
    }
    const totalCents = Object.values(byAccount).reduce((a, b) => a + b, 0);
    snapshots.push({ date: format(day, 'yyyy-MM-dd'), totalCents, byAccount });
  }

  return { accounts, categories: [...PARENTS, ...CHILDREN], transactions, snapshots };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Seed the demo dataset into Dexie. Idempotent via meta `demoSeeded`; a fresh
 * seed replaces transactions/accounts/categories/snapshots atomically but never
 * touches budgets. Also writes `lastSyncedAt` / `initialSyncDone` so the app
 * behaves exactly as after a live sync.
 */
export async function seedDemoData(): Promise<void> {
  if ((await getMeta<boolean>('demoSeeded')) === true) return;
  const now = new Date();
  const { accounts, categories, transactions, snapshots } = generateDemoData(now);
  await db.transaction(
    'rw',
    [db.transactions, db.accounts, db.categories, db.snapshots, db.meta],
    async () => {
      await Promise.all([
        db.transactions.clear(),
        db.accounts.clear(),
        db.categories.clear(),
        db.snapshots.clear(),
      ]);
      await db.accounts.bulkPut(accounts);
      await db.categories.bulkPut(categories);
      await db.transactions.bulkPut(transactions);
      await db.snapshots.bulkPut(snapshots);
      await setMeta('lastSyncedAt', now.toISOString());
      await setMeta('initialSyncDone', true);
      await setMeta('demoSeeded', true);
      await setMeta('syncedDepthMonths', getSyncDepth());
    },
  );
}

/** Wipe every Dexie table (sign-out). Settings/localStorage are untouched. */
export async function clearAllData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.transactions, db.accounts, db.categories, db.budgets, db.snapshots, db.meta],
    async () => {
      await Promise.all([
        db.transactions.clear(),
        db.accounts.clear(),
        db.categories.clear(),
        db.budgets.clear(),
        db.snapshots.clear(),
        db.meta.clear(),
      ]);
    },
  );
}
