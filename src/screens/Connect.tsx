import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { useSession } from '../lib/settings';
import { up, UpAuthError } from '../lib/upClient';
import { ensureInitialSync } from '../lib/sync';

// Exact copy from plan §8.
const WRONG_TOKEN_MESSAGE = "That token didn't work — check it in the Up app under Data sharing.";
const NETWORK_ERROR_MESSAGE = 'Could not reach Up. Check your connection and try again.';
const PRIVACY_NOTE = "Your token and data stay on this device. Viceroy talks only to Up's API.";

/**
 * Chromeless connect screen — no NavHeader, no TabBar (rendered outside the
 * authed layout). Owns its own full-height frame and safe-area padding.
 */
export default function Connect(): JSX.Element {
  const navigate = useNavigate();
  const setToken = useSession((s) => s.setToken);
  const setDemo = useSession((s) => s.setDemo);
  const notice = useSession((s) => s.notice);
  const setNotice = useSession((s) => s.setNotice);

  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Contract #2: sync.ts may leave a one-shot notice (e.g. token revoked)
  // for this screen to surface, since SyncBanner unmounts once the user is
  // redirected here. Show it once, then clear it — memory-only, not persisted.
  useEffect(() => {
    if (notice) {
      setError(notice);
      setNotice(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleConnect(e: FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed || connecting) return;
    setError(null);
    setConnecting(true);
    try {
      // Persist first — upClient reads the token from settings, not from a param.
      setToken(trimmed);
      await up.ping();
      // Fire and forget: Home renders sync progress via SyncBanner.
      void ensureInitialSync().catch(() => undefined);
      navigate('/', { replace: true });
    } catch (err) {
      // Best-effort cleanup — if storage is the thing failing, this may also
      // throw; the UI state reset below must happen regardless.
      try {
        setToken(null);
      } catch {
        // ignored — see comment above
      }
      setError(err instanceof UpAuthError ? WRONG_TOKEN_MESSAGE : NETWORK_ERROR_MESSAGE);
      setConnecting(false);
    }
  }

  function handleDemo(): void {
    setDemo(true);
    void ensureInitialSync().catch(() => undefined);
    navigate('/', { replace: true });
  }

  return (
    <div className="safe-top safe-bottom flex h-dvh flex-col overflow-y-auto bg-bg px-6">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
        <div className="flex flex-col items-center">
          <ViceroyMark />
          <h1 className="mt-4 text-[34px] font-bold leading-[41px] tracking-[-0.4px] text-ink">
            Viceroy
          </h1>
          <p className="mt-1.5 text-[15px] leading-5 text-muted">Your Up money, Monarch-style.</p>
        </div>

        <form onSubmit={(e) => void handleConnect(e)} className="mt-10 flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
              Personal access token
            </span>
            <div className="flex items-center gap-2 rounded-2xl border border-hairline bg-surface px-4 py-3.5 focus-within:border-accent">
              <input
                type={showToken ? 'text' : 'password'}
                inputMode="text"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="up:yeah:..."
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                className="tabular min-w-0 flex-1 bg-transparent text-[17px] text-ink placeholder:text-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? 'Hide token' : 'Show token'}
                className="pressable -mr-1 flex h-8 w-8 flex-none items-center justify-center rounded-full text-muted"
              >
                {showToken ? (
                  <EyeOff size={18} strokeWidth={2} aria-hidden />
                ) : (
                  <Eye size={18} strokeWidth={2} aria-hidden />
                )}
              </button>
            </div>
          </label>

          {error ? (
            <p role="alert" className="text-[13px] leading-5 text-danger">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={!tokenInput.trim() || connecting}
            className="pressable mt-2 flex h-[52px] items-center justify-center gap-2 rounded-2xl bg-accent text-[17px] font-semibold text-bg disabled:opacity-40"
          >
            {connecting ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : null}
            {connecting ? 'Connecting…' : 'Connect'}
          </button>
        </form>

        <div className="my-6 flex items-center gap-3" aria-hidden="true">
          <div className="h-px flex-1 bg-hairline" />
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted">or</span>
          <div className="h-px flex-1 bg-hairline" />
        </div>

        <button
          type="button"
          onClick={handleDemo}
          className="pressable flex h-[52px] items-center justify-center rounded-2xl bg-surface-2 text-[17px] font-semibold text-ink"
        >
          Try demo mode
        </button>
      </div>

      <footer className="mx-auto w-full max-w-sm pb-6 text-center">
        <p className="text-[13px] leading-5 text-muted">{PRIVACY_NOTE}</p>
        <a
          href="https://api.up.com.au"
          target="_blank"
          rel="noreferrer"
          className="pressable mt-2 inline-block rounded-lg px-2 py-1 text-[13px] font-medium text-accent"
        >
          Get a token at api.up.com.au ↗
        </a>
      </footer>
    </div>
  );
}

/** Geometric viceroy mark — echoes the app icon (two upward-swept coral wings). */
function ViceroyMark(): JSX.Element {
  return (
    <div className="grid h-16 w-16 place-items-center rounded-2xl bg-surface" aria-hidden="true">
      <svg width="32" height="26" viewBox="0 0 32 26" fill="none">
        <path
          d="M16 6.5C13.5 2 5 0.5 2 6C-0.5 10.5 3 16.5 10 15C13 14.3 15 11.5 16 9C17 11.5 19 14.3 22 15C29 16.5 32.5 10.5 30 6C27 0.5 18.5 2 16 6.5Z"
          fill="var(--accent)"
        />
      </svg>
    </div>
  );
}
