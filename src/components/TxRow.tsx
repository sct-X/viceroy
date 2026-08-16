import { useNavigate } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { CircleArrowUp } from 'lucide-react';
import type { TransactionRow } from '../lib/db';
import { categoryColor } from '../lib/metrics';
import AmountText from './AmountText';

interface TxRowProps {
  tx: TransactionRow;
  categoryName?: string | null;
  /** Category color; defaults from tx.parentCategoryId via metrics. */
  color?: string;
  /** Account display name appended to the subtitle (multi-account feeds). */
  showAccount?: string;
}

function relativeTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (Math.abs(Date.now() - d.getTime()) < 60_000) return 'now';
  return formatDistanceToNowStrict(d, { addSuffix: true });
}

/**
 * 52px pressable transaction row: category-colored initial disc, description
 * (+ Pending pill when HELD, round-up glyph), relative-time subtitle, trailing
 * amount. Navigates to the transaction detail screen.
 */
export default function TxRow({ tx, categoryName, color, showAccount }: TxRowProps): JSX.Element {
  const navigate = useNavigate();

  const disc = color ?? categoryColor(tx.parentCategoryId);
  // Palette colors are 6-digit hex → append alpha for the disc tint.
  const tint = /^#[0-9a-fA-F]{6}$/.test(disc) ? `${disc}26` : disc;
  const initial = (Array.from(tx.description.trim())[0] ?? '•').toUpperCase();

  const context = tx.transferAccountId !== null ? 'Transfer' : (categoryName ?? null);
  const subtitle = [relativeTime(tx.createdAt), context, showAccount ?? null]
    .filter(Boolean)
    .join(' · ');

  return (
    <button
      type="button"
      onClick={() => navigate(`/tx/${tx.id}`)}
      className="pressable chrome flex h-[52px] w-full items-center gap-3 rounded-xl px-2 text-left"
    >
      <span
        aria-hidden="true"
        className="grid h-9 w-9 flex-none place-items-center rounded-full text-[15px] font-semibold"
        style={{ backgroundColor: tint, color: disc }}
      >
        {initial}
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-[15px] font-medium leading-5 text-ink">
            {tx.description}
          </span>
          {tx.status === 'HELD' ? (
            // Tint mirrors --warn; CSS-var token colors can't take alpha modifiers.
            <span className="flex-none rounded-full bg-[#FFB020]/[0.15] px-1.5 py-[3px] text-[10px] font-semibold uppercase leading-none tracking-[0.04em] text-warn">
              Pending
            </span>
          ) : null}
          {tx.roundUpCents !== null ? (
            <CircleArrowUp className="h-3.5 w-3.5 flex-none text-gold" aria-label="Round-up" />
          ) : null}
        </span>
        <span className="mt-0.5 block truncate text-[13px] leading-4 text-muted">{subtitle}</span>
      </span>

      <AmountText
        cents={tx.amountCents}
        currency={tx.currency}
        size="sm"
        className="flex-none font-medium"
      />
    </button>
  );
}
