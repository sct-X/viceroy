import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Landmark } from 'lucide-react';
import { db } from '../lib/db';
import type { AccountRow } from '../lib/db';
import { heroParts } from '../lib/money';
import NavHeader from '../components/NavHeader';
import AmountText from '../components/AmountText';
import EmptyState from '../components/EmptyState';

interface Section {
  key: 'TRANSACTIONAL' | 'SAVER' | 'HOME_LOAN';
  label: string;
  headerClass: string;
  rows: AccountRow[];
}

function AccountsSkeleton() {
  return (
    <div className="pb-24">
      <div className="chrome px-4 pb-2 pt-1">
        <div className="skeleton h-10 w-40 rounded-lg" />
      </div>
      <div className="px-4 pt-2">
        <div className="skeleton h-3 w-16 rounded" />
        <div className="skeleton mt-2 h-9 w-44 rounded-lg" />
      </div>
      <div className="mt-8 space-y-6 px-4">
        <div className="skeleton h-28 w-full rounded-card" />
        <div className="skeleton h-20 w-full rounded-card" />
      </div>
    </div>
  );
}

function AccountRowItem({ account }: { account: AccountRow }) {
  return (
    <Link
      to={`/accounts/${account.id}`}
      className="pressable chrome flex items-center justify-between gap-3 border-b border-hairline px-4 py-3.5 last:border-b-0"
    >
      <div className="flex min-w-0 flex-col">
        <span className="flex items-center gap-2">
          <span className="truncate text-[17px] font-medium leading-5 text-ink">
            {account.displayName}
          </span>
          {account.ownershipType === 'JOINT' ? (
            <span className="flex-none rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-[0.05em] text-muted">
              2Up
            </span>
          ) : null}
        </span>
      </div>
      <AmountText
        cents={account.balanceCents}
        currency={account.currency}
        colorize={false}
        size="md"
        className="flex-none font-semibold"
      />
    </Link>
  );
}

/** Accounts — total header, then Spending / Savers (gold) / Home Loan sections. */
export default function Accounts(): JSX.Element {
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);

  const sections = useMemo<Section[]>(() => {
    const rows = accounts ?? [];
    const byType = (t: Section['key']) =>
      rows
        .filter((a) => a.accountType === t)
        .sort((a, b) => b.balanceCents - a.balanceCents || a.displayName.localeCompare(b.displayName));
    const base: Section[] = [
      { key: 'TRANSACTIONAL', label: 'Spending', headerClass: 'text-muted', rows: byType('TRANSACTIONAL') },
      { key: 'SAVER', label: 'Savers', headerClass: 'text-gold', rows: byType('SAVER') },
      { key: 'HOME_LOAN', label: 'Home Loan', headerClass: 'text-muted', rows: byType('HOME_LOAN') },
    ];
    return base.filter((s) => s.rows.length > 0);
  }, [accounts]);

  const totalCents = useMemo(
    () => (accounts ?? []).reduce((sum, a) => sum + a.balanceCents, 0),
    [accounts],
  );
  const hero = heroParts(totalCents);

  if (accounts === undefined) return <AccountsSkeleton />;

  if (accounts.length === 0) {
    return (
      <div className="pb-24">
        <NavHeader title="Accounts" />
        <EmptyState
          icon={Landmark}
          title="No accounts yet"
          body="Once your Up accounts sync, they'll show up here."
        />
      </div>
    );
  }

  return (
    <div className="pb-24">
      <NavHeader title="Accounts" />

      <div className="px-4 pb-2 pt-1">
        <p className="text-[13px] font-medium uppercase tracking-[0.05em] text-muted">
          Total balance
        </p>
        <p className="tabular mt-1 text-[32px] font-bold leading-9 tracking-[-0.4px] text-ink">
          {hero.neg ? '-' : ''}${hero.dollars}
          <span className="text-[0.55em] font-semibold text-muted">.{hero.cents}</span>
        </p>
      </div>

      <div className="mt-4 flex flex-col gap-6">
        {sections.map((section) => (
          <section key={section.key}>
            <h2
              className={`px-4 pb-2 text-[13px] font-semibold uppercase tracking-[0.05em] ${section.headerClass}`}
            >
              {section.label}
            </h2>
            <div className="mx-4 overflow-hidden rounded-card bg-surface">
              {section.rows.map((account) => (
                <AccountRowItem key={account.id} account={account} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
