export interface Money {
  currencyCode: string;
  value: string;
  valueInBaseUnits: number;
}

export interface Paginated<T> {
  data: T[];
  links: { prev: string | null; next: string | null };
}

export interface UpAccount {
  type: 'accounts';
  id: string;
  attributes: {
    displayName: string;
    accountType: 'TRANSACTIONAL' | 'SAVER' | 'HOME_LOAN';
    ownershipType: 'INDIVIDUAL' | 'JOINT';
    balance: Money;
    createdAt: string;
  };
}

export interface UpTransaction {
  type: 'transactions';
  id: string;
  attributes: {
    status: 'HELD' | 'SETTLED';
    rawText: string | null;
    description: string;
    message: string | null;
    isCategorizable: boolean;
    holdInfo: { amount: Money; foreignAmount: Money | null } | null;
    roundUp: { amount: Money; boostPortion: Money | null } | null;
    cashback: { description: string; amount: Money } | null;
    amount: Money;
    foreignAmount: Money | null;
    cardPurchaseMethod: { method: string; cardNumberSuffix: string | null } | null;
    settledAt: string | null;
    createdAt: string;
    transactionType: string | null;
    note: { text: string } | null;
    performingCustomer: { displayName: string } | null;
    deepLinkURL: string;
  };
  relationships: {
    account: { data: { id: string } };
    transferAccount: { data: { id: string } | null };
    category: { data: { id: string } | null };
    parentCategory: { data: { id: string } | null };
    tags: { data: { type: 'tags'; id: string }[] };
  };
}

export interface UpCategory {
  type: 'categories';
  id: string;
  attributes: { name: string };
  relationships: {
    parent: { data: { id: string } | null };
    children: { data: { id: string }[] };
  };
}

export interface UpTag {
  type: 'tags';
  id: string;
}
