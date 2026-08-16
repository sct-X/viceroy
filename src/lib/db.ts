import Dexie, { type Table } from 'dexie';
import type { UpAccount, UpCategory, UpTransaction } from './upTypes';

// Flattened rows — every derived metric reads these, never raw API JSON.

export interface TransactionRow {
  id: string;
  createdAt: string; // ISO
  settledAt: string | null;
  status: 'HELD' | 'SETTLED';
  description: string;
  rawText: string | null;
  message: string | null;
  amountCents: number; // signed: negative = money out
  currency: string;
  foreignAmountCents: number | null;
  foreignCurrency: string | null;
  accountId: string;
  /** non-null only for internal transfers between the user's own accounts */
  transferAccountId: string | null;
  categoryId: string | null;
  parentCategoryId: string | null;
  tags: string[];
  isCategorizable: boolean;
  roundUpCents: number | null;
  cashbackCents: number | null;
  cashbackDescription: string | null;
  cardMethod: string | null;
  cardSuffix: string | null;
  noteText: string | null;
  performedBy: string | null;
  transactionType: string | null;
  deepLinkURL: string;
}

export interface AccountRow {
  id: string;
  displayName: string;
  accountType: 'TRANSACTIONAL' | 'SAVER' | 'HOME_LOAN';
  ownershipType: 'INDIVIDUAL' | 'JOINT';
  balanceCents: number;
  currency: string;
  createdAt: string;
  fetchedAt: string;
}

export interface CategoryRow {
  id: string;
  name: string;
  parentId: string | null;
}

export interface BudgetRow {
  monthKey: string; // 'YYYY-MM'
  categoryId: string; // child category id
  amountCents: number;
}

export interface SnapshotRow {
  date: string; // 'YYYY-MM-DD' local
  totalCents: number;
  byAccount: Record<string, number>;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

class ViceroyDB extends Dexie {
  transactions!: Table<TransactionRow, string>;
  accounts!: Table<AccountRow, string>;
  categories!: Table<CategoryRow, string>;
  budgets!: Table<BudgetRow, [string, string]>;
  snapshots!: Table<SnapshotRow, string>;
  meta!: Table<MetaRow, string>;

  constructor() {
    super('viceroy');
    this.version(1).stores({
      transactions:
        'id, createdAt, [accountId+createdAt], parentCategoryId, categoryId, status, transferAccountId, *tags',
      accounts: 'id, accountType',
      categories: 'id, parentId',
      budgets: '[monthKey+categoryId], monthKey',
      snapshots: 'date',
      meta: 'key',
    });
  }
}

export const db = new ViceroyDB();

export function flattenTransaction(t: UpTransaction): TransactionRow {
  const a = t.attributes;
  const r = t.relationships;
  return {
    id: t.id,
    createdAt: a.createdAt,
    settledAt: a.settledAt ?? null,
    status: a.status,
    description: a.description,
    rawText: a.rawText ?? null,
    message: a.message ?? null,
    amountCents: a.amount.valueInBaseUnits,
    currency: a.amount.currencyCode,
    foreignAmountCents: a.foreignAmount?.valueInBaseUnits ?? null,
    foreignCurrency: a.foreignAmount?.currencyCode ?? null,
    accountId: r.account.data.id,
    transferAccountId: r.transferAccount?.data?.id ?? null,
    categoryId: r.category?.data?.id ?? null,
    parentCategoryId: r.parentCategory?.data?.id ?? null,
    tags: (r.tags?.data ?? []).map((tag) => tag.id),
    isCategorizable: a.isCategorizable,
    roundUpCents: a.roundUp?.amount.valueInBaseUnits ?? null,
    cashbackCents: a.cashback?.amount.valueInBaseUnits ?? null,
    cashbackDescription: a.cashback?.description ?? null,
    cardMethod: a.cardPurchaseMethod?.method ?? null,
    cardSuffix: a.cardPurchaseMethod?.cardNumberSuffix ?? null,
    noteText: a.note?.text ?? null,
    performedBy: a.performingCustomer?.displayName ?? null,
    transactionType: a.transactionType ?? null,
    deepLinkURL: a.deepLinkURL,
  };
}

export function flattenAccount(acc: UpAccount, fetchedAt: string): AccountRow {
  const a = acc.attributes;
  return {
    id: acc.id,
    displayName: a.displayName,
    accountType: a.accountType,
    ownershipType: a.ownershipType,
    balanceCents: a.balance.valueInBaseUnits,
    currency: a.balance.currencyCode,
    createdAt: a.createdAt,
    fetchedAt,
  };
}

export function flattenCategory(c: UpCategory): CategoryRow {
  return {
    id: c.id,
    name: c.attributes.name,
    parentId: c.relationships.parent?.data?.id ?? null,
  };
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
