import { useCallback, useEffect, useRef, useState } from 'react';
import { Delete } from 'lucide-react';

/**
 * Full-screen PIN entry panel.
 *
 * Collects `length` digits (default 6), filling a row of dots, then calls
 * `onComplete(pin)`. A falsy result plays an iOS-style shake on the dots and
 * clears the entry; a truthy result clears silently (the caller typically
 * unmounts the pad or advances to a confirm step by changing `title`).
 *
 * Renders as `fixed inset-0 z-[90]` so it fully covers the app wherever it is
 * mounted (main.tsx lock gate, Settings set/change flows). PrivacyShield sits
 * above it at z-[100].
 */
interface PinPadProps {
  title: string;
  subtitle?: string;
  /** number of digits to collect; default 6 */
  length?: number;
  onComplete: (pin: string) => Promise<boolean> | boolean;
}

const SHAKE_CSS = `
@keyframes viceroy-pin-shake {
  0%, 100% { transform: translateX(0); }
  15% { transform: translateX(-12px); }
  30% { transform: translateX(10px); }
  45% { transform: translateX(-8px); }
  60% { transform: translateX(6px); }
  75% { transform: translateX(-3px); }
}
.pinpad-shake { animation: viceroy-pin-shake 0.4s cubic-bezier(0.36, 0.07, 0.19, 0.97); }
`;

const DIGITS_1_TO_9 = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

// Module-level stack of currently-mounted PinPad instances, in mount order.
// PinPads are never intentionally stacked, but the app can end up with two
// mounted at once — e.g. Settings' "Confirm your PIN" pad stays mounted
// (only visually covered) when PrivacyShield backgrounds the app and
// main.tsx's lock-gate PinPad mounts on top. Both pads render `fixed inset-0
// z-[90]`, so the most-recently-mounted one is the one the user actually
// sees (later DOM siblings paint on top at equal z-index). Every instance
// keeps its own `keydown` listener (so no cleanup ordering matters) but only
// acts on it while it is the topmost (last) entry in this stack.
const pinPadInstanceStack: symbol[] = [];

export default function PinPad({ title, subtitle, length = 6, onComplete }: PinPadProps): JSX.Element {
  /** how many dots are filled (mirrors digitsRef for render) */
  const [shown, setShown] = useState(0);
  const [shake, setShake] = useState(false);

  // Source of truth lives in refs so rapid taps and the keyboard listener can
  // never race a stale render closure.
  const digitsRef = useRef('');
  const busyRef = useRef(false); // true while awaiting onComplete / shaking
  const timeoutsRef = useRef<number[]>([]);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  // Stable per-instance identity for the topmost-instance check below.
  const [instanceId] = useState(() => Symbol('pinpad-instance'));

  // Register/unregister in the module-level mount-order stack so the
  // hardware-keyboard listener below can tell whether it's topmost.
  useEffect(() => {
    pinPadInstanceStack.push(instanceId);
    return () => {
      const idx = pinPadInstanceStack.indexOf(instanceId);
      if (idx !== -1) pinPadInstanceStack.splice(idx, 1);
    };
  }, [instanceId]);

  // Clear any pending timers on unmount.
  useEffect(
    () => () => {
      timeoutsRef.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );

  const later = useCallback((fn: () => void, ms: number) => {
    timeoutsRef.current.push(window.setTimeout(fn, ms));
  }, []);

  const reset = useCallback(() => {
    digitsRef.current = '';
    setShown(0);
    busyRef.current = false;
  }, []);

  const submit = useCallback(
    (pin: string) => {
      // Short beat so the final dot paints before we verify/clear.
      later(() => {
        void (async () => {
          let ok = false;
          try {
            ok = await onCompleteRef.current(pin);
          } catch {
            ok = false;
          }
          if (ok) {
            reset();
          } else {
            setShake(true);
            navigator.vibrate?.(180);
            later(() => {
              setShake(false);
              reset();
            }, 420);
          }
        })();
      }, 140);
    },
    [later, reset],
  );

  const pressDigit = useCallback(
    (d: string) => {
      if (busyRef.current || digitsRef.current.length >= length) return;
      const next = digitsRef.current + d;
      digitsRef.current = next;
      setShown(next.length);
      if (next.length === length) {
        busyRef.current = true;
        submit(next);
      }
    },
    [length, submit],
  );

  const backspace = useCallback(() => {
    if (busyRef.current || digitsRef.current.length === 0) return;
    digitsRef.current = digitsRef.current.slice(0, -1);
    setShown(digitsRef.current.length);
  }, []);

  // Hardware keyboard support (desktop / iPad keyboards). Only the topmost
  // mounted PinPad instance (see pinPadInstanceStack above) acts on keydown —
  // a covered instance otherwise silently consumes digits meant for the pad
  // the user can actually see.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pinPadInstanceStack[pinPadInstanceStack.length - 1] !== instanceId) return;
      if (/^[0-9]$/.test(e.key)) {
        pressDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspace();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pressDigit, backspace, instanceId]);

  const keyClass =
    'pressable mx-auto flex h-[72px] w-[72px] select-none items-center justify-center rounded-full';

  return (
    <div className="chrome safe-top safe-bottom fixed inset-0 z-[90] flex select-none flex-col bg-bg">
      <style>{SHAKE_CSS}</style>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8">
        <h1 className="text-center text-[22px] font-bold leading-7 text-ink">{title}</h1>
        {subtitle ? (
          <p className="mt-2 max-w-[280px] text-center text-[15px] leading-5 text-muted">{subtitle}</p>
        ) : null}

        <div
          className={`mt-10 flex gap-5 ${shake ? 'pinpad-shake' : ''}`}
          aria-label={`${shown} of ${length} digits entered`}
        >
          {Array.from({ length }, (_, i) => (
            <span
              key={i}
              className={`h-3 w-3 rounded-full border-[1.5px] transition-colors duration-150 ${
                i < shown
                  ? shake
                    ? 'border-danger bg-danger'
                    : 'border-ink bg-ink'
                  : 'border-muted bg-transparent'
              }`}
            />
          ))}
        </div>
      </div>

      <div className="mx-auto w-full max-w-[300px] shrink-0 pb-8">
        <div className="grid grid-cols-3 gap-x-7 gap-y-4">
          {DIGITS_1_TO_9.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => pressDigit(d)}
              className={`${keyClass} bg-surface text-[28px] font-normal leading-none text-ink`}
            >
              {d}
            </button>
          ))}
          <div aria-hidden="true" />
          <button
            type="button"
            onClick={() => pressDigit('0')}
            className={`${keyClass} bg-surface text-[28px] font-normal leading-none text-ink`}
          >
            0
          </button>
          <button
            type="button"
            onClick={backspace}
            aria-label="Delete last digit"
            className={`${keyClass} text-muted active:text-ink`}
          >
            <Delete size={26} strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  );
}
