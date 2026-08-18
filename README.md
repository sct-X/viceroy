# Viceroy

*The viceroy is the butterfly that mimics the monarch.*

Viceroy is a [Monarch Money](https://www.monarchmoney.com/)-style personal finance dashboard for
[Up Bank](https://up.com.au) customers — net worth, cash flow, budgets, category insights,
recurring-payment detection, and a beautiful transaction feed, installed as a home-screen app on
your iPhone.

**This is an unofficial, personal-use project.** It is not affiliated with, endorsed by, or
supported by Up (Regional Australia Bank) or Monarch Money. It talks to Up's public Developer API
under Up's [Acceptable Use Policy](https://developer.up.com.au/#acceptable-use-policy) (personal
use of your own data). Use it at your own risk — see [Disclaimer](#disclaimer).

## What it is

- A **pure static web app** (React + TypeScript + Vite). There is no backend and no server
  component — Viceroy runs entirely in your browser/PWA and talks directly to
  `https://api.up.com.au` over HTTPS.
- Your **Up Personal Access Token** and all synced financial data are stored only on your device
  (`localStorage` for the token/settings, IndexedDB for accounts/transactions/budgets). The static
  host that serves the app's HTML/JS/CSS never sees your token or your data — see
  [Privacy model](#privacy-model).
- Ships with a **demo mode** (a deterministic, fake dataset) so you can try every screen without
  ever entering a real token.

## Quick start

```bash
git clone <this-repo-url> viceroy
cd viceroy
npm ci
npm run icons   # generates public/icons/*.png (only needed once, already committed)
npm run dev     # http://localhost:5173
```

Open the dev URL, click **Try demo mode** on the Connect screen, and click around — no token
needed. To use it with your real Up account, see the next section, then deploy (§ [Deploying](#deploying-choose-one))
so you get a real HTTPS origin to install as a PWA on your phone.

## Getting an Up Personal Access Token

Viceroy needs a Personal Access Token to read your accounts and transactions. You generate this
yourself, inside the Up app — Viceroy never asks Up for it on your behalf, and it is never stored
anywhere but your own device.

1. Open the **Up app** on your phone.
2. Swipe right (or tap your profile) to open the side menu.
3. Tap **Data sharing**.
4. Tap **Personal Access Token** → **Generate**. (You can also generate/manage tokens at
   <https://api.up.com.au> in a browser, signed in with your Up account.)
5. Copy the token (it looks like `up:yeah:xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`).
6. Paste it into Viceroy's **Connect** screen and tap **Connect**. Viceroy validates it against
   Up's `/util/ping` endpoint before storing it.

You can revoke or regenerate the token at any time from the same **Data sharing** screen in the Up
app — doing so immediately invalidates Viceroy's access. Only one personal token can be active at
a time; generating a new one revokes the previous one.

## Demo mode

Demo mode seeds a deterministic, fully local fake dataset — a spending account, two savers,
~9 months of realistic Sydney-style transactions (salary, rent, groceries, subscriptions, a couple
of foreign-currency purchases, some pending "HELD" transactions) — so every screen (Home,
Accounts, Activity, Budgets, Insights, Recurring) has real numbers to show. No network requests
are made in demo mode; edits (categorising a transaction, adding a tag) only write to your local
IndexedDB and show a "Demo — not saved to Up" toast instead of calling the Up API. Toggle it on
from the Connect screen ("Try demo mode") or from **Settings → Connection → Demo mode**.

## Ask tab (Hermes)

The **Ask** tab is an optional AI chat for questions about your Up data ("how much did I spend
this month?", "what subscriptions am I paying for?"). It requires Viceroy to be served by
`deploy/serve.mjs` on a machine that also runs the local Hermes agent: the server exposes a
same-origin `POST /api/hermes` bridge that runs the agent in one-shot mode, grounded in the local
Up ledger (`~/Hermes/bin/upq.sh`, read-only). On any other host (GitHub Pages, Vercel,
`npm run dev`) the tab detects that the bridge is missing and shows an explainer instead. Chat
history lives only in your device's `localStorage`; questions and answers travel only between your
device and your own server over the tailnet.

## Privacy model

- **Token:** entered at runtime on the Connect screen, stored only in your device's
  `localStorage`. It is never written into the repository, the build output, or any hosting
  config, and it is never sent anywhere except in the `Authorization` header of requests to
  `https://api.up.com.au`.
- **Data:** accounts, transactions, categories and daily net-worth snapshots are cached in your
  device's IndexedDB (via Dexie) purely so the app is fast and works offline. Budgets you create
  are local-only — Up has no budgeting API, so they never leave your device either.
- **The static host is irrelevant to privacy.** Whether you serve Viceroy from GitHub Pages, a
  Mac mini, or Vercel, that host only ever serves the app shell (HTML/JS/CSS/icons). It has no
  backend, no database, and no way to see your token or your financial data — all of that traffic
  goes directly from your browser to Up's API.
- **Strict CSP:** the built app ships a Content-Security-Policy (`default-src 'self'`, `connect-src`
  limited to `'self'` and `https://api.up.com.au`, no third-party scripts, no analytics) so even a
  compromised dependency can't quietly exfiltrate your token to some other origin.
- **Optional PIN + privacy shield:** set a 6-digit PIN in **Settings → Security** to lock the app
  when backgrounded; Viceroy also covers the screen with its wordmark whenever it loses visibility
  (app switcher, tab switch) so your balances never end up in an iOS app-switcher screenshot.
- **You control revocation.** Since the token lives only on your device, revoking it in the Up app
  (Data sharing → Personal Access Token) immediately cuts Viceroy off — there's no separate "Viceroy
  account" to delete anywhere else.
- **Export/import:** Settings → Data lets you export budgets, snapshots and sync settings as a JSON
  file (deliberately excluding your token and PIN) as a backup, since installed-PWA storage can in
  rare cases be evicted by iOS.

## Deploying (choose one)

The build output in `dist/` is a plain static site with zero secrets in it, so where you host it
is purely a matter of convenience — pick whichever is easiest for you. All three serve the exact
same artifact.

### A. GitHub Pages (recommended — free, zero maintenance, auto-HTTPS)

The workflow is already in the repo at `.github/workflows/deploy.yml`.

1. Push this repository to GitHub.
2. In the repo, go to **Settings → Pages → Source** and select **GitHub Actions**.
3. Push to `main` (or run the workflow manually from the Actions tab). It builds with `npm ci &&
   npm run build` and deploys `dist/`.
4. Your app is live at `https://<your-username>.github.io/<repo-name>/`. Because Viceroy uses hash
   routing (`createHashRouter`) and `base: './'`, it works correctly from that sub-path with no
   extra configuration or 404 fallback needed.

### B. Mac mini + Tailscale (self-hosted)

Uses the tiny static file server at `deploy/serve.mjs` plus the LaunchAgent template at
`deploy/com.viceroy.serve.plist`, both already in the repo. Run on the Mac mini:

```bash
cd ~/viceroy && npm ci && npm run build
sed "s|__HOME__|$HOME|" deploy/com.viceroy.serve.plist > ~/Library/LaunchAgents/com.viceroy.serve.plist
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.viceroy.serve.plist
tailscale serve --bg 8787
tailscale serve status
```

This starts `serve.mjs` on `127.0.0.1:8787` as a LaunchAgent (so it survives reboots/logouts) and
uses `tailscale serve` to expose it over HTTPS on your tailnet. Sign into the same Tailscale
account/tailnet on your iPhone and open the HTTPS URL `tailscale serve status` prints.

### C. Vercel

```bash
npm i -g vercel
vercel login       # one-time
vercel deploy --prod
```

No `vercel.json` is needed — it's a static Vite build with no server routes to configure.

### iPhone install (any of the above)

1. Open the deployed **HTTPS** URL in **Safari** on your iPhone (Safari specifically — not
   Chrome/Firefox — for "Add to Home Screen" to install a real standalone PWA).
2. Tap the **Share** icon → **Add to Home Screen** → **Add**.
3. Launch Viceroy from the home-screen icon it created. It opens full-screen (no Safari chrome),
   handles the notch/home-indicator safe areas, and keeps working offline (showing your last-synced
   data) thanks to its service worker.

## Troubleshooting

- **"That token didn't work" on Connect.** Double-check you copied the whole token including the
  `up:yeah:` prefix, with no leading/trailing whitespace. Regenerate a fresh one from Data sharing
  in the Up app if in doubt — generating a new token invalidates the old one.
- **Signed out unexpectedly / "Your Up token was revoked or expired."** This means Up's API
  returned a 401 — almost always because the token was revoked or regenerated (only one can be
  active). Cached data isn't wiped; just reconnect with a fresh token from **Connect** or
  **Settings → Connection → Change token**.
- **Sync seems stuck / slow on first connect.** A large transaction history can take a while on
  the initial backfill — Up rate-limits at 429 with `X-RateLimit-Remaining`, and Viceroy backs off
  automatically (0.5s, 1s, 2s, 4s, 8s) and resumes; the sync banner shows page-by-page progress.
  It's safe to leave the app open; upserts are idempotent, so nothing is lost if you close and
  reopen mid-sync.
- **A CORS error in the console when calling `api.up.com.au`.** As of this writing Up's API sends
  fully open CORS headers (`access-control-allow-origin: *`) on every `/api/v1/...` path, so direct
  browser → API calls work with no proxy. If Up ever tightens this in the future, the escape hatch
  is a small (~30 line) same-origin pass-through proxy that forwards `Authorization` and JSON
  bodies to `https://api.up.com.au/api/v1/*` — that's deliberately out of scope for this static-only
  v1, but it's a small, standard fix if it's ever needed. Also double check the URL actually
  includes `/api/v1` — a malformed path without it can *look* like a CORS failure.
- **Installed app shows stale data with no network.** That's expected and by design — the service
  worker precaches the app shell and reads come from the local IndexedDB cache, so Viceroy opens
  and shows your last-synced state offline. Pull-to-refresh (or reopening online) will resync. Note
  the service worker explicitly never caches responses from `api.up.com.au` itself (`NetworkOnly`),
  so you always see live data when you do have a connection.
- **Forgot my PIN.** There's no recovery flow (the PIN is stored only as a salted SHA-256 hash on
  your device — Viceroy can't tell you what it is). Use **Settings → Data → Sign out** from the
  browser (or clear the site's data in Safari settings) to reset the app, then reconnect your Up
  token. Your Up account itself is never at risk — the PIN only gates this local app.
- **Lost my browser storage (iOS storage eviction, new device, etc.).** Transactions and accounts
  always re-sync from Up. Budgets and net-worth snapshots are local-only, so back them up
  periodically via **Settings → Data → Export**, and use **Import** to restore them.

## Disclaimer

Viceroy is an independent, unofficial, personal-use hobby project. It is **not affiliated with,
endorsed by, or supported by Up** (Regional Australia Bank / Up Bank) **or Monarch Money**. It
uses Up's public Developer API strictly for personal use of your own account data, per Up's
Acceptable Use Policy. It is provided as-is, with no warranty of any kind — review the code before
trusting it with your financial data, and use it at your own risk.
