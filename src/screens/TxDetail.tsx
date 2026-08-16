import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useQuery } from '@tanstack/react-query';
import { format, formatDistanceToNowStrict, parseISO } from 'date-fns';
import { Check, ChevronRight, CircleAlert, ExternalLink, Plus } from 'lucide-react';
import { db, flattenTransaction, type CategoryRow } from '../lib/db';
import { formatCents } from '../lib/money';
import { useSession } from '../lib/settings';
import { up, UpApiError, UpAuthError } from '../lib/upClient';
import { DEMO_TOAST } from '../lib/demo';
import NavHeader from '../components/NavHeader';
import Sheet from '../components/Sheet';
import Chip from '../components/Chip';
import Card from '../components/Card';
import AmountText from '../components/AmountText';
import EmptyState from '../components/EmptyState';

function humanizeSlug(id: string): string {
  return id
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function humanizeCardMethod(method: string | null): string {
  if (!method) return 'Card';
  const known: Record<string, string> = {
    CONTACTLESS: 'Contactless',
    CARD_PIN: 'Chip & PIN',
    ECOMMERCE: 'Online',
    CARD_ON_FILE: 'Card on file',
    MAGNETIC_STRIPE: 'Swiped',
    OTHER: 'Card',
  };
  // Fallback for any other Up card-method enum value: 'BAR_CODE' -> 'Bar Code'.
  return (
    known[method] ??
    method
      .toLowerCase()
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  );
}

interface DetailRowProps {
  label: string;
  value: ReactNode;
}

function DetailRow({ label, value }: DetailRowProps): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <span className="flex-none text-[15px] text-muted">{label}</span>
      <span className="max-w-[60%] truncate text-right text-[15px] text-ink">{value}</span>
    </div>
  );
}

function HeroSkeleton(): JSX.Element {
  return (
    <div className="px-4 pb-24 pt-2">
      <div className="skeleton h-7 w-3/5" />
      <div className="skeleton mt-3 h-9 w-2/5" />
      <div className="skeleton mt-2 h-4 w-1/3" />
      <div className="skeleton mt-6 h-24 w-full rounded-card" />
      <div className="skeleton mt-4 h-32 w-full rounded-card" />
    </div>
  );
}

type Toast = { message: string; tone: 'error' | 'info' } | null;

/**
 * Transaction detail: hero, category editor (writes back to Up), tag editor
 * (writes back to Up), attribute list, and an "Open in Up" deep link. Demo
 * mode mutates Dexie only and shows the shared DEMO_TOAST copy.
 */
export default function TxDetail(): JSX.Element {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const demo = useSession((s) => s.demo);

  // Wrap in an object so `undefined` unambiguously means "still loading" —
  // a bare `db.transactions.get(id)` result of `undefined` is otherwise
  // indistinguishable from "not found".
  const result = useLiveQuery(async () => ({ tx: await db.transactions.get(id) }), [id]);
  const loading = result === undefined;
  const tx = result?.tx;

  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const accountById = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a])), [accounts]);
  const categoryById = useMemo(() => new Map((categories ?? []).map((c) => [c.id, c])), [categories]);
  const parents = useMemo(
    () => (categories ?? []).filter((c) => c.parentId === null).sort((a, b) => a.name.localeCompare(b.name)),
    [categories],
  );
  const childrenByParent = useMemo(() => {
    const m = new Map<string, CategoryRow[]>();
    for (const c of categories ?? []) {
      if (!c.parentId) continue;
      const list = m.get(c.parentId) ?? [];
      list.push(c);
      m.set(c.parentId, list);
    }
    for (const list of m.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return m;
  }, [categories]);

  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);
  function showToast(message: string, tone: 'error' | 'info' = 'info'): void {
    setToast({ message, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }

  function handleMutationError(e: unknown, fallback: string): void {
    if (e instanceof UpAuthError) {
      useSession.getState().setToken(null);
      navigate('/connect');
      return;
    }
    showToast(e instanceof UpApiError ? e.message : fallback, 'error');
  }

  const [categorySheetOpen, setCategorySheetOpen] = useState(false);
  const [categoryBusy, setCategoryBusy] = useState(false);

  async function applyCategory(newCategoryId: string | null, newParentId: string | null): Promise<void> {
    if (!tx || categoryBusy) return;
    const prev = { categoryId: tx.categoryId, parentCategoryId: tx.parentCategoryId };
    setCategorySheetOpen(false);
    setCategoryBusy(true);
    await db.transactions.update(tx.id, { categoryId: newCategoryId, parentCategoryId: newParentId });
    if (demo) {
      setCategoryBusy(false);
      showToast(DEMO_TOAST);
      return;
    }
    try {
      await up.setCategory(tx.id, newCategoryId);
    } catch (e) {
      await db.transactions.update(tx.id, prev);
      handleMutationError(e, "Couldn't update the category — try again.");
      setCategoryBusy(false);
      return;
    }
    try {
      const fresh = await up.transaction(tx.id);
      const row = flattenTransaction(fresh.data);
      await db.transactions.update(tx.id, { categoryId: row.categoryId, parentCategoryId: row.parentCategoryId });
    } catch (e) {
      if (e instanceof UpAuthError) {
        handleMutationError(e, "Couldn't update the category — try again.");
      } else {
        showToast("Saved — couldn't refresh details", 'info');
      }
    } finally {
      setCategoryBusy(false);
    }
  }

  const [tagSheetOpen, setTagSheetOpen] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [tagBusy, setTagBusy] = useState(false);

  const tagsQuery = useQuery({
    queryKey: ['up-tags'],
    queryFn: () => up.tags(),
    enabled: tagSheetOpen && !demo,
    staleTime: 60_000,
  });
  const localTagOptions = useLiveQuery(
    () => db.transactions.toArray().then((rows) => Array.from(new Set(rows.flatMap((r) => r.tags))).sort()),
    [],
  );
  const suggestions = demo ? (localTagOptions ?? []) : (tagsQuery.data ?? []).map((t) => t.id);

  async function addTag(label: string): Promise<void> {
    const clean = label.trim();
    if (!tx || !clean || tagBusy) return;
    if (tx.tags.includes(clean) || tx.tags.length >= 6) return;
    const prevTags = tx.tags;
    const nextTags = [...tx.tags, clean];
    setTagBusy(true);
    await db.transactions.update(tx.id, { tags: nextTags });
    setTagInput('');
    if (demo) {
      setTagBusy(false);
      showToast(DEMO_TOAST);
      return;
    }
    try {
      await up.addTags(tx.id, [clean]);
    } catch (e) {
      await db.transactions.update(tx.id, { tags: prevTags });
      handleMutationError(e, "Couldn't add the tag — try again.");
      setTagBusy(false);
      return;
    }
    try {
      const fresh = await up.transaction(tx.id);
      await db.transactions.update(tx.id, { tags: flattenTransaction(fresh.data).tags });
    } catch (e) {
      if (e instanceof UpAuthError) {
        handleMutationError(e, "Couldn't add the tag — try again.");
      } else {
        showToast("Saved — couldn't refresh details", 'info');
      }
    } finally {
      setTagBusy(false);
    }
  }

  async function removeTag(label: string): Promise<void> {
    if (!tx || tagBusy) return;
    const prevTags = tx.tags;
    const nextTags = tx.tags.filter((t) => t !== label);
    setTagBusy(true);
    await db.transactions.update(tx.id, { tags: nextTags });
    if (demo) {
      setTagBusy(false);
      showToast(DEMO_TOAST);
      return;
    }
    try {
      await up.removeTags(tx.id, [label]);
    } catch (e) {
      await db.transactions.update(tx.id, { tags: prevTags });
      handleMutationError(e, "Couldn't remove the tag — try again.");
      setTagBusy(false);
      return;
    }
    try {
      const fresh = await up.transaction(tx.id);
      await db.transactions.update(tx.id, { tags: flattenTransaction(fresh.data).tags });
    } catch (e) {
      if (e instanceof UpAuthError) {
        handleMutationError(e, "Couldn't remove the tag — try again.");
      } else {
        showToast("Saved — couldn't refresh details", 'info');
      }
    } finally {
      setTagBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <NavHeader title="Transaction" back />
        <HeroSkeleton />
      </>
    );
  }

  if (!tx) {
    return (
      <>
        <NavHeader title="Transaction" back />
        <div className="pb-24">
          <EmptyState
            icon={CircleAlert}
            title="Transaction not found"
            body="It may have been removed, or the link is invalid."
            action={{ label: 'Back to Activity', onClick: () => navigate('/activity') }}
          />
        </div>
      </>
    );
  }

  const createdDate = parseISO(tx.createdAt);
  const relative = formatDistanceToNowStrict(createdDate, { addSuffix: true });
  const absolute = format(createdDate, 'd MMM yyyy, h:mm a');

  const parentName = tx.parentCategoryId
    ? (categoryById.get(tx.parentCategoryId)?.name ?? humanizeSlug(tx.parentCategoryId))
    : null;
  const childName = tx.categoryId ? (categoryById.get(tx.categoryId)?.name ?? humanizeSlug(tx.categoryId)) : null;
  const categoryLabel = childName ? (parentName ? `${parentName} › ${childName}` : childName) : 'Add category';

  const accountName = accountById.get(tx.accountId)?.displayName ?? tx.accountId;
  const transferAccountName = tx.transferAccountId
    ? (accountById.get(tx.transferAccountId)?.displayName ?? tx.transferAccountId)
    : null;
  const cardLabel = tx.cardSuffix ? `•• ${tx.cardSuffix} · ${humanizeCardMethod(tx.cardMethod)}` : null;
  const foreignLabel =
    tx.foreignAmountCents !== null ? formatCents(tx.foreignAmountCents, tx.foreignCurrency ?? 'USD') : null;
  const cashbackLabel =
    tx.cashbackCents !== null
      ? `${formatCents(tx.cashbackCents, tx.currency, 'always')}${tx.cashbackDescription ? ` · ${tx.cashbackDescription}` : ''}`
      : null;
  const roundUpLabel = tx.roundUpCents !== null ? formatCents(tx.roundUpCents, tx.currency) : null;

  return (
    <>
      <NavHeader title="Transaction" back />

      <div className="pb-24">
        <div className="px-4 pt-1">
          <h1 className="text-[22px] font-bold leading-7 text-ink">{tx.description}</h1>
          <div className="mt-2 flex items-center gap-2">
            <AmountText cents={tx.amountCents} currency={tx.currency} size="lg" />
            {tx.status === 'HELD' ? (
              <span className="flex-none rounded-full bg-[#FFB020]/[0.15] px-2 py-0.5 text-[11px] font-semibold uppercase leading-none tracking-[0.04em] text-warn">
                Pending
              </span>
            ) : (
              <span className="flex-none rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold uppercase leading-none tracking-[0.04em] text-muted">
                Settled
              </span>
            )}
          </div>
          <p className="mt-1 text-[13px] text-muted">
            {relative} · {absolute}
          </p>
        </div>

        {tx.isCategorizable ? (
          <Card title="Category" className="mx-4 mt-4">
            <button
              type="button"
              disabled={categoryBusy}
              onClick={() => setCategorySheetOpen(true)}
              className="pressable chrome -mx-2 flex w-full items-center justify-between rounded-xl px-2 py-1 text-left disabled:opacity-60"
            >
              <span className="text-[15px] text-ink">{categoryLabel}</span>
              <ChevronRight className="h-4 w-4 flex-none text-muted" aria-hidden />
            </button>
          </Card>
        ) : null}

        <Card title="Tags" className="mx-4 mt-4">
          <div className="flex flex-wrap gap-2">
            {tx.tags.map((t) => (
              <Chip key={t} label={t} onRemove={tagBusy ? undefined : () => removeTag(t)} />
            ))}
            {tx.tags.length < 6 ? (
              <Chip label="Tag" icon={<Plus />} onClick={() => setTagSheetOpen(true)} />
            ) : null}
          </div>
        </Card>

        <Card title="Details" className="mx-4 mt-4">
          <div className="divide-y divide-hairline">
            <DetailRow label="Account" value={accountName} />
            {transferAccountName ? <DetailRow label="Transfer account" value={transferAccountName} /> : null}
            {tx.rawText ? <DetailRow label="Raw text" value={tx.rawText} /> : null}
            {tx.message ? <DetailRow label="Message" value={tx.message} /> : null}
            {tx.noteText ? <DetailRow label="Note" value={tx.noteText} /> : null}
            {cardLabel ? <DetailRow label="Card" value={cardLabel} /> : null}
            {foreignLabel ? <DetailRow label="Foreign amount" value={foreignLabel} /> : null}
            {roundUpLabel ? <DetailRow label="Round-up" value={roundUpLabel} /> : null}
            {cashbackLabel ? <DetailRow label="Cashback" value={cashbackLabel} /> : null}
            {tx.transactionType ? (
              <DetailRow label="Transaction type" value={tx.transactionType} />
            ) : null}
            {tx.performedBy ? <DetailRow label="Performed by" value={tx.performedBy} /> : null}
          </div>
        </Card>

        {tx.deepLinkURL ? (
          <a
            href={tx.deepLinkURL}
            className="pressable chrome mx-4 mt-4 flex h-12 items-center justify-center gap-2 rounded-card bg-surface text-[15px] font-semibold text-accent"
          >
            Open in Up
            <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        ) : null}
      </div>

      <Sheet open={categorySheetOpen} onClose={() => setCategorySheetOpen(false)} title="Category">
        <div className="flex flex-col gap-1 pb-2">
          <button
            type="button"
            onClick={() => applyCategory(null, null)}
            className="pressable chrome flex h-11 items-center rounded-lg px-3 text-left text-[15px] text-danger"
          >
            Remove category
          </button>
          {parents.map((p) => {
            const children = childrenByParent.get(p.id) ?? [];
            if (!children.length) return null;
            return (
              <div key={p.id} className="mt-3">
                <div className="px-3 pb-1 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">
                  {p.name}
                </div>
                {children.map((c) => {
                  const selected = tx.categoryId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => applyCategory(c.id, p.id)}
                      className={`pressable chrome flex h-11 w-full items-center justify-between rounded-lg px-3 text-left text-[15px] ${
                        selected ? 'font-medium text-accent' : 'text-ink'
                      }`}
                    >
                      <span>{c.name}</span>
                      {selected ? <Check className="h-4 w-4 flex-none" aria-hidden /> : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </Sheet>

      <Sheet open={tagSheetOpen} onClose={() => setTagSheetOpen(false)} title="Add tag">
        <div className="pb-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addTag(tagInput);
              }}
              placeholder="New tag"
              disabled={tx.tags.length >= 6}
              className="h-11 min-w-0 flex-1 rounded-lg bg-surface-2 px-3 text-[15px] text-ink placeholder:text-muted focus:outline-none disabled:opacity-60"
            />
            <button
              type="button"
              disabled={!tagInput.trim() || tx.tags.length >= 6 || tagBusy}
              onClick={() => void addTag(tagInput)}
              className="pressable chrome h-11 flex-none rounded-full bg-accent px-4 text-[15px] font-semibold text-bg disabled:opacity-50"
            >
              Add
            </button>
          </div>
          {tx.tags.length >= 6 ? (
            <p className="mt-2 text-[13px] text-muted">Maximum 6 tags per transaction.</p>
          ) : null}

          {suggestions.length ? (
            <div className="mt-5">
              <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">
                {demo ? 'Used before' : 'Your tags'}
              </h3>
              <div className="flex flex-wrap gap-2">
                {suggestions
                  .filter((s) => !tx.tags.includes(s))
                  .map((s) => (
                    <Chip key={s} label={s} onClick={() => void addTag(s)} />
                  ))}
              </div>
            </div>
          ) : !demo && tagsQuery.isLoading ? (
            <p className="mt-5 text-[13px] text-muted">Loading tags…</p>
          ) : null}
        </div>
      </Sheet>

      {toast ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-6">
          <div
            className={`pointer-events-auto rounded-full px-4 py-2.5 text-[13px] font-medium ${
              toast.tone === 'error' ? 'bg-danger text-bg' : 'bg-surface-2 text-ink'
            }`}
          >
            {toast.message}
          </div>
        </div>
      ) : null}
    </>
  );
}
