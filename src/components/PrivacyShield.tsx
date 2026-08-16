import { useEffect, useState } from 'react';
import { hasPin } from '../lib/pin';
import { useSession } from '../lib/settings';

/**
 * Always-mounted privacy cover.
 *
 * The instant the page is hidden (app switcher, backgrounding, tab switch,
 * `pagehide`) it covers everything with an opaque `bg-bg` layer showing the
 * Viceroy wordmark + butterfly glyph, so iOS's app-switcher snapshot never
 * captures balances. If a PIN is set, hiding also re-locks the session so the
 * PIN gate re-engages on return. The cover is removed when the page becomes
 * visible again (`pageshow` handled too, for bfcache restores).
 *
 * z-[100] — above everything, including the PinPad overlay (z-[90]).
 */
export default function PrivacyShield(): JSX.Element {
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    const cover = () => {
      setCovered(true);
      if (hasPin()) useSession.getState().setLocked(true);
    };
    const uncover = () => setCovered(false);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') cover();
      else uncover();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', cover);
    window.addEventListener('pageshow', uncover);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', cover);
      window.removeEventListener('pageshow', uncover);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className={`chrome fixed inset-0 z-[100] select-none flex-col items-center justify-center bg-bg ${
        covered ? 'flex' : 'hidden'
      }`}
    >
      {/* Butterfly glyph — two upward-swept coral wings forming a subtle V. */}
      <svg width="56" height="36" viewBox="0 0 64 40" fill="none" aria-hidden="true">
        <path d="M32 38 C22 34 9 24 4 5 C16 9 28 22 32 38 Z" fill="var(--accent)" />
        <path d="M32 38 C42 34 55 24 60 5 C48 9 36 22 32 38 Z" fill="var(--accent)" opacity="0.72" />
        <ellipse cx="32" cy="31" rx="2" ry="7" fill="var(--accent)" opacity="0.9" />
      </svg>
      <div className="mt-3 text-[28px] font-bold tracking-[-0.4px] text-ink">Viceroy</div>
    </div>
  );
}
