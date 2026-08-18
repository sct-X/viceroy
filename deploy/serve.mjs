import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
const ROOT = new URL('../dist', import.meta.url).pathname;
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css',
  '.png':'image/png', '.svg':'image/svg+xml', '.json':'application/json',
  '.webmanifest':'application/manifest+json', '.woff2':'font/woff2', '.ico':'image/x-icon' };

// ---- Hermes bridge (the app's Ask tab) ------------------------------------
// POST /api/hermes {message, history?} -> {reply}. Spawns the local Hermes
// agent in one-shot mode; it grounds answers in the Up ledger via upq.sh.
// Reachable only from the tailnet (server binds 127.0.0.1; Tailscale Serve
// fronts it), same as the rest of Viceroy.
const HERMES_PY = join(process.env.HOME ?? '', '.hermes/hermes-agent/venv/bin/python');
const HERMES_TIMEOUT_MS = 170_000;
const HERMES_MAX_CONCURRENT = 2;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_CHARS = 4000;
const MAX_HISTORY = 8;
let hermesRunning = 0;

const PREAMBLE = `You are Hermes, answering a question sent from the Ask tab of Viceroy, the Principal's Up Bank dashboard app, on their phone.
Ground every figure in the local Up ledger via ~/Hermes/bin/upq.sh (run it with no args to list commands: balances, summary, categories, merchants, recurring, anomalies, search, summary-json, sql "SELECT ..."). It is read-only. Never guess numbers - if the ledger can't answer, say so plainly.
Style: a phone-sized answer in plain text (no markdown headings or tables). Lead with the answer; keep support to a few short lines. Amounts are AUD.`;

function composePrompt(message, history) {
  const context = history
    .map((m) => `${m.role === 'user' ? 'User' : 'Hermes'}: ${m.text}`)
    .join('\n');
  return `${PREAMBLE}\n${context ? `\nRecent conversation:\n${context}\n` : ''}\nQuestion: ${message}`;
}

function askHermes(prompt) {
  return new Promise((resolve, reject) => {
    execFile(
      HERMES_PY, ['-m', 'hermes_cli.main', '-z', prompt],
      { cwd: process.env.HOME, timeout: HERMES_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr })) : resolve(stdout.trim())),
    );
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(new Error('body too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

async function handleAsk(req, res) {
  let body;
  try { body = JSON.parse((await readBody(req)).toString('utf8')); }
  catch { return sendJson(res, 400, { error: 'Bad request body.' }); }
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > MAX_TEXT_CHARS)
    return sendJson(res, 400, { error: `Message must be 1-${MAX_TEXT_CHARS} characters.` });
  const history = (Array.isArray(body?.history) ? body.history : [])
    .filter((m) => (m?.role === 'user' || m?.role === 'hermes') && typeof m?.text === 'string')
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, text: m.text.slice(0, MAX_TEXT_CHARS) }));
  if (hermesRunning >= HERMES_MAX_CONCURRENT)
    return sendJson(res, 429, { error: 'Hermes is already answering - try again in a moment.' });
  hermesRunning++;
  try {
    const reply = await askHermes(composePrompt(message, history));
    sendJson(res, 200, { reply });
  } catch (e) {
    if (e.killed) return sendJson(res, 504, { error: 'Hermes took too long to answer.' });
    const detail = String(e.stderr ?? '').trim().split('\n').pop()?.slice(0, 300);
    sendJson(res, 502, { error: `Hermes failed: ${detail || e.message}` });
  } finally { hermesRunning--; }
}

createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://x').pathname;
    if (pathname === '/api/hermes/health') return sendJson(res, 200, { ok: true });
    if (pathname === '/api/hermes' && req.method === 'POST') return await handleAsk(req, res);
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found.' });
    let p = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(ROOT, p);
    let body; try { body = await readFile(file); } catch { file = join(ROOT, 'index.html'); body = await readFile(file); }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(500); res.end(); }
}).listen(8787, '127.0.0.1', () => console.log('viceroy on http://127.0.0.1:8787'));
