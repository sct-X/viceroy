import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { useSyncStore } from '../lib/settings';
import { incrementalSync } from '../lib/sync';

/**
 * Thin status strip rendered above the screen scroll area (by main.tsx).
 * Hidden while idle. While syncing: phase-aware progress copy with a spinner.
 * On error: danger-tinted banner with the message and a Retry button that
 * kicks off an incremental sync.
 */
export default function SyncBanner() {
  const status = useSyncStore((s) => s.status);
  const phase = useSyncStore((s) => s.phase);
  const fetched = useSyncStore((s) => s.fetched);
  const error = useSyncStore((s) => s.error);

  if (status === 'syncing') {
    const label =
      phase === 'accounts'
        ? 'Syncing accounts…'
        : phase === 'categories'
          ? 'Syncing categories…'
          : phase === 'transactions'
            ? fetched > 0
              ? `Syncing… ${fetched.toLocaleString('en-AU')} transactions`
              : 'Syncing transactions…'
            : 'Syncing…';
    return (
      <div
        role="status"
        aria-live="polite"
        className="chrome flex items-center gap-2 border-b border-hairline bg-surface px-4 py-1.5"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 6px)' }}
      >
        <LoaderCircle size={14} className="shrink-0 animate-spin text-accent" aria-hidden />
        <span className="tabular truncate text-[13px] text-muted">{label}</span>
      </div>
    );
  }

  if (status === 'error' && error) {
    return (
      <div
        role="alert"
        className="chrome flex items-center gap-2.5 border-b border-hairline bg-[color-mix(in_srgb,var(--danger)_12%,var(--bg))] px-4 py-2"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}
      >
        <TriangleAlert size={15} className="shrink-0 text-danger" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[13px] text-danger">{error}</span>
        <button
          type="button"
          onClick={() => {
            // sync.ts reports failures via the store; swallow the rejection here.
            void incrementalSync().catch(() => undefined);
          }}
          className="pressable shrink-0 rounded-full border border-danger px-3 py-1 text-[13px] font-semibold leading-tight text-danger"
        >
          Retry
        </button>
      </div>
    );
  }

  return null;
}
