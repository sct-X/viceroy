import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { differenceInCalendarDays, parseISO, startOfDay } from 'date-fns';
import { Repeat } from 'lucide-react';
import { db } from '../lib/db';
import { detectRecurring, recurringMonthlyTotal, type RecurringItem } from '../lib/recurring';
import { formatWholeDollars } from '../lib/money';
import Card from '../components/Card';
import Chip from '../components/Chip';
import AmountText from '../components/AmountText';
import EmptyState from '../components/EmptyState';
import NavHeader from '../components/NavHeader';

function cadenceLabel(cadence: RecurringItem['cadence']): string {
  return cadence.charAt(0).toUpperCase() + cadence.slice(1);
}

function dueLabel(item: RecurringItem): string {
  const days = differenceInCalendarDays(parseISO(item.nextDue), startOfDay(new Date()));
  if (days < 0) return `Overdue ${Math.abs(days)}d`;
  if (days === 0) return 'Due today';
  return `Due in ${days}d`;
}

export default function Recurring(): JSX.Element {
  const navigate = useNavigate();

  const rows = useLiveQuery(() => db.transactions.toArray(), []);
  const loading = rows === undefined;

  const items = useMemo(() => detectRecurring(rows ?? []), [rows]);
  const monthlyTotal = recurringMonthlyTotal(items);

  const subtitle =
    !loading && items.length > 0
      ? `${formatWholeDollars(monthlyTotal)}/month across ${items.length} subscription${items.length === 1 ? '' : 's'}`
      : undefined;

  return (
    <>
      <NavHeader title="Recurring" back subtitle={subtitle} />

      <div className="px-4 pb-24">
        {loading ? (
          <div className="skeleton h-64 rounded-card" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Repeat}
            title="No recurring payments yet"
            body="Viceroy looks for repeating charges — check back after a few billing cycles."
          />
        ) : (
          <>
            <Card>
              <div className="divide-y divide-hairline">
                {items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => navigate(`/activity?merchant=${encodeURIComponent(item.key)}`)}
                    className="pressable chrome flex w-full items-center gap-3 py-3 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink">{item.name}</span>
                      <span className="mt-1 flex items-center gap-2">
                        <Chip label={cadenceLabel(item.cadence)} className="h-6 px-2 text-[11px]" />
                        <span
                          className={`text-[13px] ${item.status === 'overdue' ? 'font-medium text-warn' : 'text-muted'}`}
                        >
                          {dueLabel(item)}
                        </span>
                      </span>
                    </span>
                    <AmountText cents={-item.medianAmountCents} size="sm" className="flex-none" />
                  </button>
                ))}
              </div>
            </Card>

            <p className="mt-4 px-2 text-center text-[13px] leading-5 text-muted">
              Detected from your history — Viceroy guesses, Up doesn't.
            </p>
          </>
        )}
      </div>
    </>
  );
}
