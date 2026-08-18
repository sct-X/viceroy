// Ask-tab bridge to the Hermes agent on the machine that serves Viceroy.
// The endpoint is provided by deploy/serve.mjs (same-origin `/api/hermes`), so
// it only exists when Viceroy is served from the Mac mini — on any other host
// (GitHub Pages, `vite dev`) the health probe fails and the Ask tab explains
// itself instead. Requests are same-origin, so the strict CSP needs no changes.

export interface AskMessage {
  role: 'user' | 'hermes';
  text: string;
  /** ISO timestamp — display/debugging only. */
  at: string;
  /** True when `text` is a bridge/agent error, not a real answer. */
  error?: boolean;
}

const KEY = 'viceroy.ask.history';
const MAX_STORED = 50;
/** Server kills the agent at 170s; give the fetch a little headroom. */
const ASK_TIMEOUT_MS = 180_000;
/** How many prior messages travel along as conversation context. */
const CONTEXT_MESSAGES = 8;

export function loadAskHistory(): AskMessage[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as AskMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveAskHistory(messages: AskMessage[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(messages.slice(-MAX_STORED)));
  } catch {
    /* storage full/unavailable — chat still works, just unpersisted */
  }
}

export function clearAskHistory(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** True when the serving host offers the Hermes bridge. */
export async function hermesHealthy(): Promise<boolean> {
  try {
    const res = await fetch('api/hermes/health', { cache: 'no-store' });
    if (!res.ok) return false;
    const data: unknown = await res.json();
    return typeof data === 'object' && data !== null && (data as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}

/** Ask Hermes one question; resolves to the reply text or throws with a user-facing message. */
export async function askHermes(message: string, history: AskMessage[]): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ASK_TIMEOUT_MS);
  try {
    const res = await fetch('api/hermes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message,
        history: history
          .filter((m) => !m.error)
          .slice(-CONTEXT_MESSAGES)
          .map(({ role, text }) => ({ role, text })),
      }),
      signal: ctrl.signal,
    });
    const data: { reply?: unknown; error?: unknown } | null = await res.json().catch(() => null);
    if (!res.ok || typeof data?.reply !== 'string') {
      const detail = typeof data?.error === 'string' ? data.error : `Hermes bridge error (HTTP ${res.status}).`;
      throw new Error(detail);
    }
    return data.reply;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('Hermes took too long to answer — try a narrower question.');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
