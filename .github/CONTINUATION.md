# Continue the Im2Slothy website work

Last verified on December 4, 2026. Both games are deployed. Start from the latest `main` in [Im2Slothy/Website](https://github.com/Im2Slothy/Website). The production code is in GitHub, so a new Windows checkout has everything needed to run it.

## Pick up from another device

- **Windows or another computer.** Sign in to the ChatGPT desktop app, switch to Codex, open a checkout of `Im2Slothy/Website`, and start a new Codex chat. Attach this file or point Codex to `.github/CONTINUATION.md`, then give it your next task. GitHub keeps the code and this handoff available independently of the original Mac chat. [ChatGPT Work and Codex](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex)
- **The same chat from a phone.** If the original Mac chat is available through Remote, pair the Mac with the ChatGPT mobile app and select the Mac and this chat in **Remote**. The Mac must remain awake, online, and running Codex. [Codex Remote guide](https://developers.openai.com/blog/mastering-codex-remote-for-engineering)
- **From a browser without the Mac.** If your account has Codex Cloud access, connect the Website repository in a cloud environment and start a new task with this note. [Codex Cloud guide](https://help.openai.com/en/articles/20001545-using-codex-cloud)

### Paste this into a new chat

> Continue work in Im2Slothy/Website. Read .github/CONTINUATION.md and the relevant game README first, then check the latest origin/main. Both games are already live. Start by verifying the current state, then work on the next change I describe. Use the existing GitHub Pages and Cloudflare deployment. Keep the CS2 Eligible Skins tile removed and preserve server-verified scores.

## What is live

| Feature | URL | Release |
| --- | --- | --- |
| Personal website | [im2slothy.com](https://im2slothy.com/) | GitHub Pages deploys from `main` |
| CS2 Higher or Lower | [im2slothy.com/cs2/](https://im2slothy.com/cs2/) | [Merged PR #2](https://github.com/Im2Slothy/Website/pull/2) |
| CS2 API health | [cs2-api.im2slothy.com/status](https://cs2-api.im2slothy.com/status) | Cloudflare Worker `slothy-cs2`, D1 database `slothy-cs2` |
| Pilot Breakwater | [im2slothy.com/pilot.html](https://im2slothy.com/pilot.html) | [Merged PR #1](https://github.com/Im2Slothy/Website/pull/1) |

The verified release includes both merged PRs at commit [2c1003f](https://github.com/Im2Slothy/Website/commit/2c1003feb99028648f10dc65312f4d43838d43c6). The [GitHub Pages deployment](https://github.com/Im2Slothy/Website/actions/runs/47399703758) and a real [CS2 price-refresh run](https://github.com/Im2Slothy/Website/actions/runs/47399859065) succeeded. Ten CS2 tests and six Pilot tests passed. Browser checks exercised the CS2 flow on desktop and mobile and Pilot's flight, targeting, missile hit, camera, and pause controls. A production CS2 smoke test started a ranked session, advanced after a correct guess, confirmed the next skin's price stayed hidden, and loaded the leaderboard.

## Windows development

Prerequisites are Git, Node.js 24 with npm, and a WebGL 2 browser for Pilot. Commands below are for PowerShell. Run them from a folder where you keep your projects.

```powershell
git clone https://github.com/Im2Slothy/Website.git
Set-Location Website
git status -sb
node --version
```

If the repo is already cloned, open that checkout, check for local edits, and update from `origin/main` before branching. From the repo root, run the test suites.

```powershell
node --test cs2-backend/test/game.test.mjs pilot/test/flight.test.mjs
```

In one PowerShell window, serve the static website from the repo root. Pilot runs with this server alone. Use [Pilot locally](http://localhost:8788/pilot.html).

```powershell
npx.cmd http-server@14.1.1 . -a localhost -p 8788 -c-1
```

For CS2, open a second window in the repo root. On a fresh checkout, make a local-only synchronization token. Keep `.dev.vars` out of Git. The local D1 migration uses local storage.

```powershell
Set-Location cs2-backend
if (-not (Test-Path .dev.vars)) {
    $localToken = [Guid]::NewGuid().ToString('N')
    @("SYNC_TOKEN=$localToken", "SITE_ORIGIN=http://localhost:8788") |
        Set-Content -Encoding ascii .dev.vars
}
npx.cmd wrangler@4.171.0 d1 migrations apply DB --local
npx.cmd wrangler@4.171.0 dev --ip localhost --port 8787
```

In a third window, seed the local Worker with a current market snapshot. Use `localhost` consistently so local browser requests use the allowed origin. The local game is at [localhost:8788/cs2/](http://localhost:8788/cs2/).

```powershell
Set-Location cs2-backend
$tokenLine = Get-Content .dev.vars | Where-Object { $_ -like 'SYNC_TOKEN=*' } | Select-Object -First 1
$env:SYNC_TOKEN = ($tokenLine -split '=', 2)[1]
$env:CS2_API_URL = 'http://localhost:8787'
node scripts/sync.mjs
Invoke-RestMethod 'http://localhost:8787/status'
```

The Bash equivalents and details for the games are in [CS2 setup](../cs2-backend/README.md) and [Pilot setup](../pilot/README.md).

## Code map and requirements

### CS2 Higher or Lower

- `cs2/` holds the landing, play, and leaderboard pages. The landing page displays Classic Best and Last Sync. **Keep the Eligible Skins tile removed.** The API may still return a count for monitoring.
- `cs2-backend/src/worker.mjs` owns anonymous player sessions, answer validation, server timers, and leaderboard submission. `cs2-backend/src/engine.mjs` selects and scores comparisons. Keep the unrevealed price on the server.
- `cs2-backend/scripts/sync.mjs` uses the lowest in-stock USD Skinport listing and joins ByMykel metadata by market name and phase. A run keeps an immutable snapshot. The game flags prices older than six hours and limits new runs to practice when prices reach 24 hours.
- Classic, Beat the Clock, Knives & Gloves, and Daily Challenge are live. Daily Challenge shares a frozen 30-comparison sequence and allows one ranked attempt per anonymous identity per UTC day.
- `.github/workflows/cs2-sync.yml` refreshes prices at minutes 7 and 37 each hour and normally caches metadata for 24 hours. A failed sync preserves the previous usable snapshot.

### Pilot Breakwater

- `pilot.html`, `pilot.css`, and `pilot.js` are the entry point. `pilot/flight.mjs` implements the fixed-step flight model. `pilot/hud.mjs`, `pilot/input.mjs`, and `pilot/world.mjs` cover instruments, controls, and rendering.
- Pilot is solo. Patrol has escalating AI waves and Flight Range has unarmed targets. The original ships and cockpit use locally vendored Three.js. There is no separate Pilot backend.
- The requested feel comes from six-axis flight, asymmetric thrusters, boost, coupled braking and decoupled inertia, speed limits, target lead, missile lock, and power management. `C` toggles flight assist, `X` brakes, `T` selects a target, `F` fires a locked missile, and `V` changes camera.

## Production operations

GitHub Pages builds the site from `main`. The Cloudflare Worker, database binding, custom API hostname, and schema migration already exist. Read the committed `cs2-backend/wrangler.jsonc` for the production binding. Normal frontend edits are released through GitHub Pages. Worker changes require a Wrangler deploy, and new database migrations must be applied explicitly.

- Repository Actions variable `CS2_API_URL` already points to the live API origin.
- GitHub Actions secret `CS2_SYNC_TOKEN` and Worker secret `SYNC_TOKEN` already hold the shared ingestion credential. For an intentional rotation, update both systems in coordination. Keep the value out of chat, logs, and version control.
- To check or rerun price sync, use **Refresh CS2 skin prices** under [GitHub Actions](https://github.com/Im2Slothy/Website/actions/workflows/cs2-sync.yml). Verify the public status endpoint and the latest run afterward.
- Sign in to GitHub or Wrangler on the new device when you need deployment access. Local sessions, cookies, initial authorization links, and local tokens are machine-specific. Clone the repo and authenticate independently.

## Cloudflare agent setup status

The production deployment and price refresh are working. The Cloudflare MCP connection is separate from Wrangler. On the Mac, 24 official Cloudflare skills were installed and the Cloudflare MCP server was registered. OAuth approvals reached Codex, but the Mac session could not persist credentials, so MCP authentication was still pending. Follow the [official Cloudflare agent setup](https://developers.cloudflare.com/agent-setup/prompt.md) on the new device if you want MCP access.

On a machine with the Codex CLI installed, check `codex mcp list` first. If the entry is missing, add it. Sign in and select **Minimal** for the initial Cloudflare authorization. Verify the result in the list and reopen Codex if needed to load the connector.

```powershell
codex mcp add cloudflare --url https://mcp.cloudflare.com/mcp
codex mcp login cloudflare
codex mcp list
```
