import { useEffect, useRef, useState } from 'react';
import { Eraser, SendHorizontal, Sparkles, WifiOff } from 'lucide-react';
import NavHeader from '../components/NavHeader';
import EmptyState from '../components/EmptyState';
import {
  askHermes,
  clearAskHistory,
  hermesHealthy,
  loadAskHistory,
  saveAskHistory,
  type AskMessage,
} from '../lib/hermes';

const SUGGESTIONS = [
  'How much did I spend this month?',
  'What subscriptions am I paying for?',
  'Top merchants over the last 30 days?',
  'Anything unusual in my spending lately?',
];

/** Height of the fixed TabBar the sticky input must clear. */
const TAB_BAR_CLEARANCE = 'calc(49px + env(safe-area-inset-bottom))';

type Availability = 'checking' | 'ok' | 'down';

function Bubble({ message }: { message: AskMessage }): JSX.Element {
  const isUser = message.role === 'user';
  return (
    <div
      className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[15px] leading-5 ${
        isUser
          ? 'ml-auto rounded-br-md bg-accent font-medium text-bg'
          : message.error
            ? 'mr-auto rounded-bl-md bg-surface text-warn'
            : 'mr-auto rounded-bl-md bg-surface text-ink'
      }`}
    >
      {message.text}
    </div>
  );
}

export default function Ask(): JSX.Element {
  const [availability, setAvailability] = useState<Availability>('checking');
  const [messages, setMessages] = useState<AskMessage[]>(() => loadAskHistory());
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const checkHealth = () => {
    setAvailability('checking');
    void hermesHealthy().then((ok) => setAvailability(ok ? 'ok' : 'down'));
  };
  useEffect(checkHealth, []);

  useEffect(() => {
    saveAskHistory(messages);
  }, [messages]);

  // Keep the newest message in view (also while the thinking bubble shows).
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, pending]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || pending) return;
    setDraft('');
    const asked: AskMessage = { role: 'user', text: question, at: new Date().toISOString() };
    const thread = [...messages, asked];
    setMessages(thread);
    setPending(true);
    try {
      const reply = await askHermes(question, messages);
      setMessages([...thread, { role: 'hermes', text: reply, at: new Date().toISOString() }]);
    } catch (e) {
      setMessages([
        ...thread,
        {
          role: 'hermes',
          text: e instanceof Error ? e.message : 'Something went wrong — try again.',
          at: new Date().toISOString(),
          error: true,
        },
      ]);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <NavHeader
        title="Ask"
        subtitle="Hermes · answers from your Up ledger"
        trailing={
          messages.length > 0 ? (
            <button
              type="button"
              aria-label="Clear conversation"
              onClick={() => {
                clearAskHistory();
                setMessages([]);
              }}
              className="pressable flex h-10 w-10 items-center justify-center rounded-full text-muted"
            >
              <Eraser size={20} aria-hidden />
            </button>
          ) : null
        }
      />

      {availability === 'down' ? (
        <EmptyState
          icon={WifiOff}
          title="Hermes isn't reachable"
          body="The Ask tab talks to the Hermes agent on the Mac mini. Make sure Tailscale is on and you opened Viceroy from its Tailscale URL."
          action={{ label: 'Try again', onClick: checkHealth }}
        />
      ) : availability === 'checking' && messages.length === 0 ? (
        <div className="px-4">
          <div className="skeleton h-24 rounded-card" />
        </div>
      ) : (
        <>
          <div className="flex flex-1 flex-col gap-2 px-4 pb-4 pt-2">
            {messages.length === 0 ? (
              <>
                <EmptyState
                  icon={Sparkles}
                  title="Ask about your money"
                  body="Hermes answers from the Up ledger on the mini — balances, spending, subscriptions, anomalies."
                />
                <div className="flex flex-col items-stretch gap-2 px-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void send(s)}
                      className="pressable chrome rounded-card bg-surface px-4 py-3 text-left text-[15px] text-accent"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              messages.map((m, i) => <Bubble key={`${m.at}-${i}`} message={m} />)
            )}
            {pending ? (
              <div className="mr-auto max-w-[85%] rounded-2xl rounded-bl-md bg-surface px-3.5 py-2.5">
                <span className="animate-pulse text-[15px] text-muted">Hermes is thinking…</span>
              </div>
            ) : null}
            <div ref={endRef} aria-hidden />
          </div>

          <div
            className="chrome blur-chrome sticky z-30 border-t border-hairline px-3 py-2"
            style={{ bottom: TAB_BAR_CLEARANCE }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send(draft);
              }}
              className="flex items-center gap-2"
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask about your money…"
                enterKeyHint="send"
                autoCapitalize="sentences"
                autoComplete="off"
                className="h-10 min-w-0 flex-1 rounded-full bg-surface-2 px-4 text-[15px] text-ink outline-none placeholder:text-muted"
              />
              <button
                type="submit"
                disabled={!draft.trim() || pending}
                aria-label="Send"
                className="pressable grid h-10 w-10 flex-none place-items-center rounded-full bg-accent text-bg disabled:opacity-40"
              >
                <SendHorizontal size={18} aria-hidden />
              </button>
            </form>
          </div>
          {/* Spacer so the stuck input's natural resting spot sits above the TabBar. */}
          <div aria-hidden style={{ height: TAB_BAR_CLEARANCE }} />
        </>
      )}
    </div>
  );
}
