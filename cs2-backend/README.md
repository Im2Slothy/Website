# CS2 Higher or Lower

The game lives at `https://im2slothy.com/cs2/`. GitHub Pages serves the landing page, play screen and leaderboard. A Cloudflare Worker at `https://cs2-api.im2slothy.com` handles game sessions and public rankings. Its D1 database stores anonymous identities, immutable price snapshots and verified scores. The existing GitHub Pages workflow deploys the website from `main`.

## Local development

Use Node.js 24. Start the API from this directory and copy the example environment file. Choose a local-only token and use the same value in the sync command.

```sh
cp .dev.vars.example .dev.vars
npx wrangler@4.171.0 d1 migrations apply DB --local
npx wrangler@4.171.0 dev --ip localhost --port 8787
```

From the website root in another terminal, serve the static files and open `http://localhost:8788/cs2/`. Use `localhost` in both terminal commands and in the browser so the cookie is sent to the API.

```sh
npx http-server@14.1.1 . -a localhost -p 8788 -c-1
```

Load the first live snapshot from this directory.

```sh
CS2_API_URL=http://localhost:8787 SYNC_TOKEN=your-local-token node scripts/sync.mjs
node --test test/game.test.mjs
```

## Production deployment

1. Create or select the Cloudflare account that manages `im2slothy.com`. In an authenticated terminal, run the following from this directory to create the database.

   ```sh
   npx wrangler@4.171.0 login
   npx wrangler@4.171.0 d1 create slothy-cs2
   ```

2. Copy the returned database UUID to `database_id` in `wrangler.jsonc`. Confirm that `routes` names `cs2-api.im2slothy.com` and `SITE_ORIGIN` is `https://im2slothy.com`. Cloudflare creates the API's DNS record through the Custom Domain configuration. The existing GitHub Pages DNS records should remain in place.

   ```sh
   npx wrangler@4.171.0 d1 migrations apply DB --remote
   npx wrangler@4.171.0 deploy
   npx wrangler@4.171.0 secret put SYNC_TOKEN
   ```

3. In the Website repository's Actions variables, set `CS2_API_URL` to `https://cs2-api.im2slothy.com`. Set the repository Actions secret `CS2_SYNC_TOKEN` to the same strong random value used for the Worker's `SYNC_TOKEN`. Review and merge the site files and workflow into `main`.
4. Run **Refresh CS2 skin prices** once from the Actions tab on `main`. Check `https://cs2-api.im2slothy.com/status` for `available: true`, a current quote time and the expected skin count. Once Pages finishes deploying, open the public game, play a round, and verify score publication in a second browser.
5. Keep the default scheduled refresh at minutes 7 and 37 or edit the cron in `.github/workflows/cs2-sync.yml`. The optional repository variable `CS2_METADATA_HOURS` controls the metadata cache window and defaults to 24.

| Setting | Location | Purpose |
| --- | --- | --- |
| `SITE_ORIGIN` | Wrangler variable | Exact website origin allowed to access the API with guest credentials |
| `MIN_SKINS` | Wrangler variable | Minimum pool size allowed when ingesting a snapshot |
| `SYNC_TOKEN` | Worker secret or local `.dev.vars` | Authenticates ingestion |
| `CS2_API_URL` | GitHub Actions variable or shell environment | Worker origin used by the sync script |
| `CS2_SYNC_TOKEN` | GitHub Actions secret | Maps to `SYNC_TOKEN` when the scheduled job runs |
| `CS2_METADATA_HOURS` | Optional GitHub Actions variable | Metadata cache window length |
| `METADATA_FILE` | Optional sync process variable | Use the metadata file cached by the workflow |

## Operation

- Skinport's lowest in-stock USD listing is rounded to cents and joined to ByMykel metadata by exact market hash name and variant. The scheduled job publishes up to 480 items with category and price coverage. It rejects low match counts and invalid snapshots before changing the active snapshot. The Worker discards older and duplicate snapshots at publication.
- Prices stay fixed for each run. The site flags quotes at six hours and limits new runs to practice at 24 hours. A daily lineup uses one stored sequence of 30 comparisons and one snapshot, with the first ranked start consuming the guest's attempt for that UTC day.
- The API's host-only, HTTP-only guest cookie keeps scores across browser restarts. Private browsing isolates identities. Only a player who chooses to publish a display name appears on public boards. Rankings store each player's top verified result in the chosen UTC period, with earlier completion winning ties.
- Approximate abuse controls are applied per guest and per IP for new identities. Public prices remain independently searchable. To hide a profile from all leaderboards and block future publication, set `players.moderated` to `1` for that player in D1.
- Snapshot maintenance keeps seven days of session details and snapshots. Personal records and verified leaderboard history survive this cleanup. The service uses the Cloudflare Workers and D1 free tiers and public-repository Actions runners, subject to their quotas. GitHub Actions cron may be delayed and can be disabled for inactive public repositories. Keep an eye on the last successful sync time after go-live.

## Files

- `../cs2/` contains the static pages, responsive styles, browser game, and social preview.
- `src/worker.mjs` and `src/engine.mjs` own the API, validation, selection and scoring.
- `migrations/0001_cs2.sql` creates the persistent D1 schema.
- `scripts/sync.mjs` and `../.github/workflows/cs2-sync.yml` ingest marketplace data.
- `test/game.test.mjs` covers price matching, selection, scoring, timeouts, Daily Challenge, identity, concurrency, stale data and ranking.

Skin metadata comes from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API), which publishes an MIT license. The copy of the upstream license is in `BYMYKEL-LICENSE`. Item renders are served by Valve's Steam CDN. Item art and trademarks belong to Valve and their respective creators. Market quotes come from the [Skinport Items API](https://docs.skinport.com/items).
