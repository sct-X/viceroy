import { formatCents } from '../lib/money';

// iOS scale: sm = Subhead 15, md = Body 17, lg = Title2 22.
const SIZE_CLASS = {
  sm: 'text-[15px]',
  md: 'text-[17px]',
  lg: 'text-[22px] font-bold',
} as const;

interface AmountTextProps {
  cents: number;
  currency?: string;
  size?: 'sm' | 'md' | 'lg';
  /** default true; false = always ink, natural sign */
  colorize?: boolean;
  className?: string;
}

/**
 * Monetary figure with tabular numerals.
 * Colorized (default): debits render plain ink "$12.34" (no minus),
 * credits render "+$45.00" in positive green.
 */
export default function AmountText({
  cents,
  currency = 'AUD',
  size = 'md',
  colorize = true,
  className = '',
}: AmountTextProps): JSX.Element {
  const credit = colorize && cents > 0;
  const text = colorize
    ? formatCents(cents, currency, cents > 0 ? 'always' : 'never')
    : formatCents(cents, currency, 'auto');
  return (
    <span
      className={`tabular ${SIZE_CLASS[size]} ${credit ? 'text-positive' : 'text-ink'} ${className}`}
    >
      {text}
    </span>
  );
}
