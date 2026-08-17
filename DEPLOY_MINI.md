# Deploying Viceroy on the Mac mini — end-to-end runbook

This is a **self-contained** runbook for setting Viceroy up on the always-on Mac mini
(`engineer-mac-mini`) so it can be installed on an iPhone as a home-screen PWA over HTTPS. It is
written so another Claude Code instance (or a human) can execute it top-to-bottom with no other
context.

**What we're building:** Viceroy is a pure static PWA (React + Vite, no backend). We build it to
`dist/`, serve that on `127.0.0.1:8787` via a tiny zero-dependency Node server (`deploy/serve.mjs`)
kept alive by a LaunchAgent, and expose it over HTTPS on the tailnet with **Tailscale Serve**.

**There are no secrets in this repo.** The Up Personal Access Token is entered at runtime on the
phone and stored only on-device; the host only ever serves static HTML/JS/CSS.

**Final URL (what you'll open on the iPhone):**
`https://engineer-mac-mini.tail9ef337.ts.net/`

> Run every command below **on the Mac mini**, not on another machine. `$HOME`, `$UID`, and
> `tailscale` must be the mini's own.

---

## 0. Prerequisites (on the mini)

```bash
node -v          # need >= 18 (Vite 5). If missing:  brew install node
git --version    # any recent git
tailscale status # the mini must already be logged into the tail9ef337.ts.net tailnet
```

- If `node` is missing: `brew install node` (Homebrew is at `/opt/homebrew/bin/brew`).
- If `tailscale status` errors or the machine isn't listed, open the Tailscale app and sign in to
  the **same tailnet** first.

## 1. Clone the repo

```bash
cd ~
git clone <REPO_URL> viceroy      # REPO_URL is printed when you push; e.g. https://github.com/<user>/viceroy.git
cd ~/viceroy
```

- If the repo is **public**, no auth is needed.
- If it's **private**, authenticate first (`gh auth login`, or embed a token in the clone URL).
- If `~/viceroy` already exists from a previous run: `cd ~/viceroy && git pull`.

## 2. Build

`dist/` is **gitignored**, so it is not in the clone — you must build it.

```bash
npm ci            # installs deps incl. build toolchain (tsc + vite)
npm run build     # outputs to ./dist  (this is what serve.mjs serves)
ls dist/index.html   # sanity check: this file must exist
```

`deploy/serve.mjs` serves `../dist` relative to itself, i.e. `~/viceroy/dist`. It has **zero npm
dependencies** (Node built-ins only), listens on `127.0.0.1:8787`, and does SPA fallback to
`index.html`.

## 3. Install the auto-start LaunchAgent

This keeps `serve.mjs` running and restarts it on boot / crash. The plist template runs
`/bin/zsh -lc "exec node <HOME>/viceroy/deploy/serve.mjs"` (a **login** shell, so Homebrew's `node`
is on PATH).

```bash
mkdir -p ~/Library/LaunchAgents
sed "s|__HOME__|$HOME|" deploy/com.viceroy.serve.plist > ~/Library/LaunchAgents/com.viceroy.serve.plist

# (re)load cleanly — bootout first in case it's already loaded from a previous run
launchctl bootout   gui/$UID/com.viceroy.serve 2>/dev/null || true
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.viceroy.serve.plist
launchctl kickstart -k gui/$UID/com.viceroy.serve

# verify it's serving locally
curl -sS -o /dev/null -w "local 8787 -> %{http_code}\n" http://127.0.0.1:8787/    # expect 200
```

If not 200:
- `launchctl print gui/$UID/com.viceroy.serve` → check `state` and `last exit code`.
- Run it by hand to see the error: `/bin/zsh -lc 'node ~/viceroy/deploy/serve.mjs'`
- Confirm `~/viceroy/dist/index.html` exists (did step 2 build?).
- Confirm a login shell finds node: `/bin/zsh -lc 'which node'`.

## 4. Expose over HTTPS on the tailnet (Tailscale Serve)

```bash
tailscale serve --bg 8787      # proxies https://engineer-mac-mini.tail9ef337.ts.net/ -> 127.0.0.1:8787
tailscale serve status         # shows the mapping + the public tailnet URL
```

Then verify HTTPS end-to-end (from the mini itself is fine):

```bash
curl -sS -o /dev/null -w "https -> %{http_code}\n" https://engineer-mac-mini.tail9ef337.ts.net/   # expect 200
```

**If `tailscale serve` errors, work through these in order:**

1. **Syntax differs by version.** Run `tailscale serve --help`. Newer builds may want:
   `tailscale serve --bg --https=443 http://127.0.0.1:8787`  — older ones: `tailscale serve 8787`.
2. **Certs/HTTPS not enabled.** If it complains about HTTPS or certificates, open the tailnet admin
   console → **DNS** (https://login.tailscale.com/admin/dns), enable **MagicDNS** and
   **HTTPS Certificates**, then retry. The first HTTPS request may take a few seconds while the
   Let's Encrypt cert is issued.
3. **App Store Tailscale limitation.** The Mac **App Store** build blocks some CLI subcommands
   (`tailscale ssh` is blocked outright, and `serve` can be too). If `serve` is unavailable, install
   the **standalone** Tailscale from https://pkgs.tailscale.com (or `brew install --cask tailscale`),
   sign into the same tailnet, and retry `tailscale serve`.
4. **Last resort (no Serve at all):** issue a cert with
   `tailscale cert engineer-mac-mini.tail9ef337.ts.net` and terminate TLS directly in a small
   `node:https` variant of `serve.mjs` bound to `:443`. Prefer Serve — only do this if 1–3 fail.

## 5. Make it survive reboots

- The **LaunchAgent** (`RunAtLoad` + `KeepAlive`) restarts `serve.mjs` on login and if it crashes.
- **`tailscale serve --bg`** persists its config in tailscaled and is restored at boot, as long as
  the Tailscale app is **running and logged in** at startup — make sure Tailscale is set to launch
  at login on the mini.
- A user LaunchAgent (`gui/$UID`) only runs while **that user is logged in**. For an always-on
  headless mini, enable **automatic login** for this user (System Settings → Users & Groups →
  Automatically log in as …) so the agent is always up. (Converting to a root LaunchDaemon won't
  help here, because `tailscale serve` is tied to the logged-in GUI tailscaled session.)

## 6. Install on the iPhone

1. Install the **Tailscale** app on the iPhone, sign into the **same tailnet** (`tail9ef337.ts.net`),
   and turn the VPN on.
2. Open **Safari** (must be Safari — not Chrome/Firefox — for a real PWA install) and go to:
   `https://engineer-mac-mini.tail9ef337.ts.net/`
3. Tap **Share → Add to Home Screen → Add**.
4. Launch **Viceroy** from the home-screen icon. Tap **Try demo mode** to explore with fake data,
   or paste a real **Up Personal Access Token** to sync real data — get one in the **Up app →
   Data sharing → Personal Access Token → Generate** (looks like `up:yeah:…`).

Because the installed PWA precaches its shell and calls Up's API **directly** from the phone, it
keeps working even when the mini is briefly offline — the mini only needs to be reachable for the
**first install** and for future app updates.

## 7. Updating to a new version later

```bash
cd ~/viceroy && git pull && npm ci && npm run build
launchctl kickstart -k gui/$UID/com.viceroy.serve   # optional; serve.mjs reads dist/ fresh on each request anyway
```

On the phone, fully close and reopen the PWA; the service worker will pick up the new build.

---

## Quick troubleshooting index

| Symptom | Fix |
|---|---|
| `local 8787 -> 000/500` | serve.mjs not running → step 3 debug (check `dist/index.html`, node on login PATH) |
| `https -> 502` or refused | Serve mapping missing/broken → re-run step 4, `tailscale serve status` |
| `tailscale serve` command errors | step 4 fallbacks (syntax → certs → standalone build) |
| iPhone can't load the URL | Tailscale VPN off on phone, or phone on a different tailnet/account; confirm the iPhone shows in `tailscale status` on the mini |
| No "Add to Home Screen" option | Not in Safari, or page didn't load over HTTPS |
| App shows stale data offline | Expected — PWA serves cached shell; pull-to-refresh / reopen online to resync |
