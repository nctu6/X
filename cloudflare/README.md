# xfeed on Cloudflare Workers

Production port of the Rust `xfeed` service. The Worker serves [https://x.0x6.ai/](https://x.0x6.ai/) from D1 and R2. The original Rust crate in the repository root is unchanged.

On-demand tab-open fetching is preserved: opening a tab in a new `Asia/Taipei` slot triggers at most one X API fetch per account. Concurrent visitors share that fetch through a Durable Object lock (`AccountLock`, one object per account). A failed fetch does not consume the slot.

## Bindings

| Binding | Resource |
| --- | --- |
| `DB` | D1 database `xfeed` |
| `MEDIA` | R2 bucket `xfeed-media` |
| `ACCOUNT_LOCK` | Durable Object `AccountLock` |
| `X_BEARER_TOKEN` | Worker secret (never stored in config) |
| `API_BASE` | `https://api.x.com` |

`wrangler.toml` attaches the custom domain `x.0x6.ai`. Replace the placeholder D1 `database_id` after you create the database.

## Configure tabs from `config.yml`

Site tabs, footer, and refresh slots live in `src/site.json`. Generate that file from the real Rust config (the bearer token is omitted):

```bash
cd cloudflare
npm install
node scripts/sync-config.mjs ../config.yml
```

If `config.yml` is missing, start from `../config.example.yml`.

## First deploy

```bash
cd cloudflare
npx wrangler d1 create xfeed
npx wrangler r2 bucket create xfeed-media
# put the returned database_id into wrangler.toml
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put X_BEARER_TOKEN
npx wrangler deploy
```

Local development:

```bash
cp .dev.vars.example .dev.vars   # then edit the token
npx wrangler d1 migrations apply DB --local
npx wrangler dev
```

## Historical data

```bash
node scripts/migrate.mjs --data ../data --sql /tmp/xfeed-migrate.sql
npx wrangler d1 execute DB --remote --file /tmp/xfeed-migrate.sql
node scripts/migrate.mjs --data ../data --sql /tmp/xfeed-migrate.sql --upload-r2
```

The script reads `data/*.jsonl`, `*.state.json`, `pageviews.json`, and uploads `data/media/{account}/{file}` to R2.

## Endpoints

Same paths as the Rust service: `/`, `/tab/<id>`, `/api/<id>` (and `.json`), `/media/<account>/<file>`, `/health`, `/popularity.json`.

`/popularity.json` follows the 0x6.ai popularity spec v1. Page views increment D1 in `waitUntil`. The score is the 30 complete `Asia/Taipei` days before today.

Posts store `public_metrics` (`like_count`, `retweet_count`, `reply_count`, `bookmark_count`). Use `hottestRecentPost()` in `src/store.ts` to pick the hottest recent post in a tab.

## Tests

```bash
npm test
npm run typecheck
node --test test/migrate.test.mjs
```

Tests mock the X API and do not need a live token.
