import { getToken } from './settings';
import type { Paginated, UpAccount, UpCategory, UpTag, UpTransaction } from './upTypes';

export const BASE = 'https://api.up.com.au/api/v1';

export class UpAuthError extends Error {
  constructor(message = 'Your Up token was revoked or expired.') {
    super(message);
    this.name = 'UpAuthError';
  }
}

export class UpApiError extends Error {
  status: number;
  errors: unknown[];
  constructor(message: string, status: number, errors: unknown[] = []) {
    super(message);
    this.name = 'UpApiError';
    this.status = status;
    this.errors = errors;
  }
}

export class UpRateLimitError extends UpApiError {
  constructor() {
    super('Rate limited by the Up API', 429);
    this.name = 'UpRateLimitError';
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Retry `fn` on UpRateLimitError with exponential backoff: 0.5s, 1s, 2s, 4s, 8s
 * (5 retries, 6 attempts total), then rethrow. Other errors propagate immediately.
 * `sleepFn` is injectable for tests.
 */
export async function withBackoff<T>(
  fn: () => Promise<T>,
  opts: { retries?: number; baseMs?: number; sleepFn?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const { retries = 5, baseMs = 500, sleepFn = sleep } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof UpRateLimitError) || attempt >= retries) throw e;
      await sleepFn(baseMs * 2 ** attempt);
    }
  }
}

async function upFetch<T>(pathOrUrl: string, init: RequestInit = {}): Promise<T> {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : BASE + pathOrUrl;
  return withBackoff(async () => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${getToken() ?? ''}`,
    };
    if (init.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, { ...init, headers });
    if (res.status === 401) throw new UpAuthError();
    if (res.status === 429) throw new UpRateLimitError();
    if (!res.ok) {
      let errors: unknown[] = [];
      let detail = `Up API error (HTTP ${res.status})`;
      try {
        const j = (await res.json()) as { errors?: { detail?: string }[] };
        errors = j.errors ?? [];
        detail = j.errors?.[0]?.detail ?? detail;
      } catch {
        // non-JSON body — keep generic message
      }
      throw new UpApiError(detail, res.status, errors);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  });
}

/** Build a query string with proper encoding for bracketed params like page[size]. */
export function qs(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

/** Follow links.next until null, concatenating data. 120ms between pages. */
export async function fetchAllPages<T>(firstPath: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = firstPath;
  while (next) {
    const page: Paginated<T> = await upFetch<Paginated<T>>(next);
    out.push(...page.data);
    next = page.links?.next ?? null;
    if (next) await sleep(120);
  }
  return out;
}

/**
 * Follow links.next until null, invoking `onPage` per page (for progress UI +
 * incremental bulkPut). 120ms between pages.
 */
export async function forEachPage<T>(
  firstPath: string,
  onPage: (data: T[]) => Promise<void>,
): Promise<void> {
  let next: string | null = firstPath;
  while (next) {
    const page: Paginated<T> = await upFetch<Paginated<T>>(next);
    await onPage(page.data);
    next = page.links?.next ?? null;
    if (next) await sleep(120);
  }
}

export const up = {
  ping: () => upFetch<{ meta: { id: string; statusEmoji: string } }>('/util/ping'),
  accounts: () => fetchAllPages<UpAccount>(`/accounts?${qs({ 'page[size]': '100' })}`),
  categories: () => upFetch<{ data: UpCategory[] }>('/categories'),
  transactionsPage: (url: string) => upFetch<Paginated<UpTransaction>>(url),
  transaction: (id: string) => upFetch<{ data: UpTransaction }>(`/transactions/${id}`),
  tags: () => fetchAllPages<UpTag>(`/tags?${qs({ 'page[size]': '100' })}`),
  setCategory: (txId: string, categoryId: string | null) =>
    upFetch<void>(`/transactions/${txId}/relationships/category`, {
      method: 'PATCH',
      body: JSON.stringify({ data: categoryId ? { type: 'categories', id: categoryId } : null }),
    }),
  addTags: (txId: string, tags: string[]) =>
    upFetch<void>(`/transactions/${txId}/relationships/tags`, {
      method: 'POST',
      body: JSON.stringify({ data: tags.map((id) => ({ type: 'tags', id })) }),
    }),
  removeTags: (txId: string, tags: string[]) =>
    upFetch<void>(`/transactions/${txId}/relationships/tags`, {
      method: 'DELETE',
      body: JSON.stringify({ data: tags.map((id) => ({ type: 'tags', id })) }),
    }),
};
