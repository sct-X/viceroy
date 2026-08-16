import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useQuery } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import {
  CalendarClock,
  Check,
  ChevronRight,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  FlaskConical,
  Info,
  KeyRound,
  LoaderCircle,
  Lock,
  LockKeyholeOpen,
  LogOut,
  RefreshCw,
  Upload,
  Wifi,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';

import NavHeader from '../components/NavHeader';
import Sheet from '../components/Sheet';
import PinPad from '../components/PinPad';
import { db, type BudgetRow, type SnapshotRow } from '../lib/db';
import { up, UpAuthError } from '../lib/upClient';
import { cancelSync, ensureInitialSync, fullResync, incrementalSync } from '../lib/sync';
import { clearAllData } from '../lib/demo';
import { clearPin, setPin, verifyPin } from '../lib/pin';
import { useSession, useSyncStore, type SyncDepth } from '../lib/settings';

// Exact copy from plan §8 / §12.
const WRONG_TOKEN_MESSAGE = "That token didn't work — check it in the Up app under Data sharing.";
const NETWORK_ERROR_MESSAGE = 'Could not reach Up. Check your connection and try again.';
const DISCLAIMER =
  "Unofficial app, not affiliated with Up or Monarch. Personal use per Up's API Acceptable Use Policy.";
const APP_VERSION = '1.0.0';
const SYNC_DEPTH_OPTIONS: SyncDepth[] = [3, 6, 12, 24];

type PinStage =
  | { kind: 'idle' }
  | { kind: 'verify-before-change' }
  | { kind: 'create'; forChange: boolean }
  | { kind: 'confirm'; forChange: boolean; firstPin: string }
  | { kind: 'remove-verify' };

// ---------------------------------------------------------------------------
// Local layout helpers — iOS grouped list.
// ---------------------------------------------------------------------------

function Section({
  title,
  footer,
  children,
}: {
  title: string;
  footer?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="mt-6 first:mt-1">
      <h2 className="mb-2 px-4 text-[13px] font-medium uppercase tracking-wide text-muted">
        {title}
      </h2>
      <div className="mx-4 divide-y divide-hairline overflow-hidden rounded-card bg-surface">
        {children}
      </div>
      {footer ? <p className="mx-4 mt-2 text-[13px] leading-5 text-muted">{footer}</p> : null}
    </section>
  );
}

interface RowProps {
  icon?: LucideIcon;
  label: string;
  sub?: string;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
}

function Row({ icon: Icon, label, sub, onClick, href, danger, disabled, trailing }: RowProps): JSX.Element {
  const interactive = Boolean(onClick) || Boolean(href);
  const inner = (
    <div className="flex min-h-[46px] items-center gap-3 px-4 py-2.5">
      {Icon ? (
        <div
          className={`grid h-7 w-7 flex-none place-items-center rounded-md ${
            // Plain `bg-danger/15` silently emits no CSS here — the color
            // tokens are `var(--x)` refs, not the `<alpha-value>` RGB pattern
            // Tailwind's opacity modifiers require. Use color-mix directly.
            danger ? 'bg-[color-mix(in_srgb,var(--danger)_15%,var(--bg))]' : 'bg-surface-2'
          }`}
        >
          <Icon size={16} strokeWidth={2} className={danger ? 'text-danger' : 'text-muted'} aria-hidden />
        </div>
      ) : null}
      <div className="min-w-0 flex-1 text-left">
        <div className={`text-[17px] leading-6 ${danger ? 'text-danger' : 'text-ink'}`}>{label}</div>
        {sub ? <div className="mt-0.5 truncate text-[13px] leading-4 text-muted">{sub}</div> : null}
      </div>
      <div className="flex flex-none items-center gap-1.5">
        {trailing ?? (interactive ? <ChevronRight size={16} className="text-muted" aria-hidden /> : null)}
      </div>
    </div>
  );
  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className="pressable block w-full">
        {inner}
      </a>
    );
  }
  if (!interactive) return inner;
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="pressable block w-full disabled:opacity-40">
      {inner}
    </button>
  );
}

function ValueChevron({ value }: { value: string }): JSX.Element {
  return (
    <span className="flex items-center gap-1.5">
      <span className="tabular text-[15px] text-muted">{value}</span>
      <ChevronRight size={16} className="text-muted" aria-hidden />
    </span>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`pressable relative h-[31px] w-[51px] flex-none rounded-full transition-colors duration-200 ${
        checked ? 'bg-positive' : 'bg-surface-2'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <span
        className={`absolute top-[2px] h-[27px] w-[27px] rounded-full bg-ink shadow transition-transform duration-200 ${
          checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

function isBudgetRow(x: unknown): x is BudgetRow {
  const r = x as Partial<BudgetRow> | null;
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.monthKey === 'string' &&
    typeof r.categoryId === 'string' &&
    typeof r.amountCents === 'number'
  );
}

function isSnapshotRow(x: unknown): x is SnapshotRow {
  const r = x as Partial<SnapshotRow> | null;
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.date === 'string' &&
    typeof r.totalCents === 'number' &&
    typeof r.byAccount === 'object' &&
    r.byAccount !== null
  );
}

interface ExportPayload {
  version: number;
  exportedAt?: string;
  budgets?: unknown[];
  snapshots?: unknown[];
  settings?: { syncDepthMonths?: number };
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function Settings(): JSX.Element {
  const navigate = useNavigate();

  const token = useSession((s) => s.token);
  const demo = useSession((s) => s.demo);
  const syncDepth = useSession((s) => s.syncDepth);
  const hasPinFlag = useSession((s) => s.hasPin);
  const setToken = useSession((s) => s.setToken);
  const setDemo = useSession((s) => s.setDemo);
  const setSyncDepth = useSession((s) => s.setSyncDepth);
  const clearSession = useSession((s) => s.clearSession);

  const syncStatus = useSyncStore((s) => s.status);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);

  // ---- toast (local, per plan's "simple fixed bottom pill") ----
  const [toast, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  function showToast(msg: string): void {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToastMsg(msg);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 2600);
  }

  // ---- Connection: live ping ----
  const pingQuery = useQuery({
    queryKey: ['settings-ping', token],
    queryFn: () => up.ping(),
    enabled: Boolean(token) && !demo,
    retry: false,
    staleTime: 30_000,
  });

  let statusLabel: string;
  let statusSub: string | undefined;
  let statusColorClass: string;
  let StatusIcon: LucideIcon;
  if (demo) {
    statusLabel = 'Demo mode';
    statusSub = 'Using seeded sample data — not connected to Up';
    statusColorClass = 'text-gold';
    StatusIcon = FlaskConical;
  } else if (!token) {
    statusLabel = 'Not connected';
    statusSub = undefined;
    statusColorClass = 'text-muted';
    StatusIcon = WifiOff;
  } else if (pingQuery.status === 'pending') {
    statusLabel = 'Checking…';
    statusSub = undefined;
    statusColorClass = 'text-muted';
    StatusIcon = Wifi;
  } else if (pingQuery.status === 'error') {
    statusLabel = 'Not connected';
    statusSub = pingQuery.error instanceof UpAuthError ? WRONG_TOKEN_MESSAGE : 'Could not reach Up.';
    statusColorClass = 'text-danger';
    StatusIcon = WifiOff;
  } else {
    statusLabel = `Connected ${pingQuery.data.meta.statusEmoji}`;
    statusSub = `Up id ${pingQuery.data.meta.id.slice(0, 8)}…`;
    statusColorClass = 'text-positive';
    StatusIcon = Wifi;
  }

  // ---- Change token sheet ----
  const [tokenSheetOpen, setTokenSheetOpen] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [tokenShow, setTokenShow] = useState(false);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  function openTokenSheet(): void {
    setTokenDraft('');
    setTokenError(null);
    setTokenSheetOpen(true);
  }

  async function handleSaveToken(e: FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = tokenDraft.trim();
    if (!trimmed || tokenBusy) return;
    setTokenError(null);
    setTokenBusy(true);
    const previous = token;
    try {
      setToken(trimmed);
      await up.ping();
      setDemo(false);
      setTokenSheetOpen(false);
      setTokenDraft('');
      showToast('Token updated — resyncing…');
      void fullResync().catch(() => undefined);
    } catch (err) {
      // Best-effort revert — if storage is the thing failing, this may also
      // throw; `finally` below still resets the busy state regardless.
      try {
        setToken(previous);
      } catch {
        // ignored — see comment above
      }
      setTokenError(err instanceof UpAuthError ? WRONG_TOKEN_MESSAGE : NETWORK_ERROR_MESSAGE);
    } finally {
      setTokenBusy(false);
    }
  }

  // ---- Sync now ----
  const [syncingNow, setSyncingNow] = useState(false);
  async function handleSyncNow(): Promise<void> {
    if (demo || syncingNow) return;
    setSyncingNow(true);
    try {
      await incrementalSync();
    } finally {
      setSyncingNow(false);
    }
  }

  // ---- Sync depth sheet ----
  const [depthSheetOpen, setDepthSheetOpen] = useState(false);
  function handleSelectDepth(months: SyncDepth): void {
    if (months === syncDepth) {
      setDepthSheetOpen(false);
      return;
    }
    setDepthSheetOpen(false);
    const ok = window.confirm(
      `Changing your sync depth to ${months} months re-downloads your transaction history from Up. Continue?`,
    );
    if (!ok) return;
    setSyncDepth(months);
    showToast('Re-syncing with new depth…');
    void fullResync().catch(() => undefined);
  }

  // ---- Demo mode toggle ----
  const [demoBusy, setDemoBusy] = useState(false);
  async function handleDemoToggle(): Promise<void> {
    if (demoBusy) return;
    setDemoBusy(true);
    try {
      if (!demo) {
        setDemo(true);
        await ensureInitialSync();
      } else if (token) {
        setDemo(false);
        await ensureInitialSync();
      } else {
        setDemo(false);
        await clearAllData();
        navigate('/connect', { replace: true });
      }
    } finally {
      setDemoBusy(false);
    }
  }

  // ---- PIN flow ----
  const [pinStage, setPinStage] = useState<PinStage>({ kind: 'idle' });

  // ---- Data: export / import / clear / sign out ----
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const txCount = useLiveQuery(() => db.transactions.count(), []);
  const budgetCount = useLiveQuery(() => db.budgets.count(), []);
  const snapshotCount = useLiveQuery(() => db.snapshots.count(), []);

  async function handleExport(): Promise<void> {
    const [budgets, snapshots] = await Promise.all([db.budgets.toArray(), db.snapshots.toArray()]);
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      budgets,
      snapshots,
      settings: { syncDepthMonths: syncDepth },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `viceroy-export-${format(new Date(), 'yyyy-MM-dd')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Export downloaded.');
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ExportPayload;
      if (parsed.version !== 1) throw new Error('That file is from an unsupported export version.');
      const budgets = Array.isArray(parsed.budgets) ? parsed.budgets.filter(isBudgetRow) : [];
      const snapshots = Array.isArray(parsed.snapshots) ? parsed.snapshots.filter(isSnapshotRow) : [];
      if (budgets.length === 0 && snapshots.length === 0) {
        throw new Error('No budgets or snapshots found in that file.');
      }
      await db.budgets.bulkPut(budgets);
      await db.snapshots.bulkPut(snapshots);
      const depth = parsed.settings?.syncDepthMonths;
      if (depth === 3 || depth === 6 || depth === 12 || depth === 24) setSyncDepth(depth);
      showToast(`Imported ${budgets.length} budgets, ${snapshots.length} snapshots.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not import that file.');
    }
  }

  async function handleClearCache(): Promise<void> {
    const ok = window.confirm(
      'Clear cached transactions and accounts? Budgets and your sign-in stay — Viceroy re-syncs automatically.',
    );
    if (!ok) return;
    await db.transaction('rw', [db.transactions, db.accounts, db.categories, db.snapshots, db.meta], async () => {
      await db.transactions.clear();
      await db.accounts.clear();
      await db.categories.clear();
      await db.snapshots.clear();
      await db.meta.clear();
    });
    showToast('Cache cleared — resyncing…');
    void ensureInitialSync().catch(() => undefined);
  }

  async function handleSignOut(): Promise<void> {
    const ok = window.confirm(
      "Sign out and erase all local data? This can't be undone — export first if you want a backup.",
    );
    if (!ok) return;
    // Stop any in-flight sync before wiping — otherwise its pending writes
    // (e.g. a bulkPut checkpoint) can land in Dexie right after clearAllData()
    // and resurrect rows for the account we're signing out of.
    await cancelSync();
    await clearAllData();
    clearSession();
    clearPin();
    navigate('/connect', { replace: true });
  }

  return (
    <>
      <div className="pb-24">
        <NavHeader title="Settings" />

        <Section title="Connection">
          <Row icon={StatusIcon} label="Status" sub={statusSub} trailing={<span className={`text-[15px] font-medium ${statusColorClass}`}>{statusLabel}</span>} />
          <Row icon={KeyRound} label="Change token" onClick={openTokenSheet} />
          <Row
            icon={RefreshCw}
            label="Sync now"
            disabled={demo || syncingNow || syncStatus === 'syncing'}
            sub={
              demo
                ? 'Not needed in demo mode'
                : lastSyncedAt
                  ? `Last synced ${formatDistanceToNow(new Date(lastSyncedAt), { addSuffix: true })}`
                  : 'Never synced'
            }
            onClick={() => void handleSyncNow()}
            trailing={
              syncingNow || syncStatus === 'syncing' ? (
                <LoaderCircle size={16} className="animate-spin text-muted" aria-hidden />
              ) : undefined
            }
          />
          <Row
            icon={CalendarClock}
            label="Sync depth"
            onClick={() => setDepthSheetOpen(true)}
            trailing={<ValueChevron value={`${syncDepth} mo`} />}
          />
          <Row
            icon={FlaskConical}
            label="Demo mode"
            sub={demo ? 'Using seeded sample data' : 'Explore Viceroy with sample data'}
            trailing={<ToggleSwitch checked={demo} onChange={() => void handleDemoToggle()} disabled={demoBusy} />}
          />
        </Section>

        <Section
          title="Security"
          footer="Viceroy blurs your balances behind a privacy shield whenever you switch apps or the screen locks."
        >
          {!hasPinFlag ? (
            <Row icon={Lock} label="Set a PIN" onClick={() => setPinStage({ kind: 'create', forChange: false })} />
          ) : (
            <>
              <Row
                icon={Lock}
                label="Change PIN"
                onClick={() => setPinStage({ kind: 'verify-before-change' })}
              />
              <Row
                icon={LockKeyholeOpen}
                label="Remove PIN"
                danger
                onClick={() => setPinStage({ kind: 'remove-verify' })}
              />
            </>
          )}
        </Section>

        <Section title="Data">
          <Row
            icon={Download}
            label="Export data"
            sub={
              budgetCount !== undefined && snapshotCount !== undefined
                ? `${budgetCount} budget${budgetCount === 1 ? '' : 's'} · ${snapshotCount} snapshot${snapshotCount === 1 ? '' : 's'}`
                : undefined
            }
            onClick={() => void handleExport()}
          />
          <Row icon={Upload} label="Import data" onClick={() => fileInputRef.current?.click()} />
          <Row
            icon={Eraser}
            label="Clear cached transactions"
            sub={txCount !== undefined ? `${txCount.toLocaleString('en-AU')} transactions cached` : undefined}
            onClick={() => void handleClearCache()}
          />
          <Row icon={LogOut} label="Sign out" danger onClick={() => void handleSignOut()} />
        </Section>

        <Section title="About" footer={DISCLAIMER}>
          <Row icon={Info} label="Version" trailing={<span className="tabular text-[15px] text-muted">{APP_VERSION}</span>} />
          <Row icon={ExternalLink} label="View source on GitHub" href="https://github.com/" />
        </Section>
      </div>

      {/* ---- Change token sheet ---- */}
      <Sheet
        open={tokenSheetOpen}
        onClose={() => {
          if (!tokenBusy) setTokenSheetOpen(false);
        }}
        title="Change token"
      >
        <form onSubmit={(e) => void handleSaveToken(e)} className="flex flex-col gap-3 pt-1">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
              Personal access token
            </span>
            <div className="flex items-center gap-2 rounded-2xl border border-hairline bg-surface-2 px-4 py-3.5 focus-within:border-accent">
              <input
                type={tokenShow ? 'text' : 'password'}
                inputMode="text"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="up:yeah:..."
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                className="tabular min-w-0 flex-1 bg-transparent text-[17px] text-ink placeholder:text-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setTokenShow((v) => !v)}
                aria-label={tokenShow ? 'Hide token' : 'Show token'}
                className="pressable -mr-1 flex h-8 w-8 flex-none items-center justify-center rounded-full text-muted"
              >
                {tokenShow ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
              </button>
            </div>
          </label>
          {tokenError ? (
            <p role="alert" className="text-[13px] leading-5 text-danger">
              {tokenError}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={!tokenDraft.trim() || tokenBusy}
            className="pressable mt-2 flex h-[52px] items-center justify-center gap-2 rounded-2xl bg-accent text-[17px] font-semibold text-bg disabled:opacity-40"
          >
            {tokenBusy ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : null}
            {tokenBusy ? 'Validating…' : 'Save token'}
          </button>
        </form>
      </Sheet>

      {/* ---- Sync depth sheet ---- */}
      <Sheet open={depthSheetOpen} onClose={() => setDepthSheetOpen(false)} title="Sync depth">
        <div className="flex flex-col gap-0.5 pt-1">
          {SYNC_DEPTH_OPTIONS.map((months) => (
            <button
              key={months}
              type="button"
              onClick={() => handleSelectDepth(months)}
              className="pressable flex items-center justify-between rounded-xl px-3 py-3 text-left"
            >
              <span className="text-[17px] text-ink">{months} months</span>
              {months === syncDepth ? <Check size={18} className="text-accent" aria-hidden /> : null}
            </button>
          ))}
        </div>
        <p className="px-3 pb-2 pt-1 text-[13px] leading-5 text-muted">
          Viceroy keeps this many months of transaction history on your device.
        </p>
      </Sheet>

      {/* ---- PIN set / change / remove flow ---- */}
      {pinStage.kind !== 'idle' ? (
        <>
          {pinStage.kind === 'verify-before-change' ? (
            <PinPad
              title="Enter current PIN"
              subtitle="Confirm it's you before changing your PIN."
              onComplete={async (pin) => {
                const ok = await verifyPin(pin);
                if (ok) setPinStage({ kind: 'create', forChange: true });
                return ok;
              }}
            />
          ) : pinStage.kind === 'create' ? (
            <PinPad
              title={pinStage.forChange ? 'Enter a new PIN' : 'Create a PIN'}
              subtitle="Choose 6 digits."
              onComplete={(pin) => {
                setPinStage({ kind: 'confirm', forChange: pinStage.forChange, firstPin: pin });
                return true;
              }}
            />
          ) : pinStage.kind === 'confirm' ? (
            <PinPad
              title="Confirm your PIN"
              subtitle="Enter it again to confirm."
              onComplete={async (pin) => {
                if (pin !== pinStage.firstPin) {
                  const forChange = pinStage.forChange;
                  window.setTimeout(() => setPinStage({ kind: 'create', forChange }), 450);
                  return false;
                }
                await setPin(pin);
                setPinStage({ kind: 'idle' });
                showToast(pinStage.forChange ? 'PIN changed.' : 'PIN set.');
                return true;
              }}
            />
          ) : (
            <PinPad
              title="Enter PIN to remove"
              onComplete={async (pin) => {
                const ok = await verifyPin(pin);
                if (ok) {
                  clearPin();
                  setPinStage({ kind: 'idle' });
                  showToast('PIN removed.');
                }
                return ok;
              }}
            />
          )}
          <button
            type="button"
            onClick={() => setPinStage({ kind: 'idle' })}
            style={{ top: 'calc(env(safe-area-inset-top) + 12px)' }}
            className="pressable fixed right-4 z-[91] rounded-full bg-surface-2 px-3 py-2 text-[15px] font-medium text-accent"
          >
            Cancel
          </button>
        </>
      ) : null}

      {/* ---- toast ---- */}
      {toast ? (
        <div
          className="pointer-events-none fixed inset-x-0 z-40 flex justify-center px-6"
          style={{ bottom: 'calc(64px + env(safe-area-inset-bottom))' }}
        >
          <div className="chrome rounded-full bg-surface-2 px-4 py-2 text-[13px] text-ink shadow-lg">{toast}</div>
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={(e) => void handleImportFile(e)}
      />
    </>
  );
}
