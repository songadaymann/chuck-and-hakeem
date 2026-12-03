# Runbook: deploying and rolling back

Every deploy needs Jonathan's explicit go-ahead first. The request says that **everyone is disconnected for a few
seconds** (`code_update_strategy: immediate` drops every socket on deploy) and reconnects on their own.

## Deploy

1. Build from the right commit. R0 is the commit that `https://mann.cool/leave/version.json` reports live (match its
   `build` timestamp, UTC, against the merge time on `main`), plus F1 only.
2. Check it locally: `npm run test:unit`, `npx wrangler deploy --dry-run` (the bindings list shows `DESK` and `LOCALS`).
3. Save what is in the rooms. Up to `saveEverySec` of in-room digging is unsaved until a flush:

   ```sh
   curl -sS -X POST -H "authorization: Bearer $ADMIN_KEY" -d '{"flush":true}' https://mann.cool/leave/api/admin
   ```

   (`$ADMIN_KEY` from your own shell; never paste it into notes or commits.)
4. Wait 3 seconds.
5. Deploy: `npm run deploy` (builds, then `wrangler deploy`).
6. Check: `curl -sS https://mann.cool/leave/api/status | jq -e '((.v // 1) >= 2 and (.piles|type=="array")) or (.giants|length==2)'`
   prints `true`; the game page loads and a dig moves the pile; `version.json` shows the new build.

## Durable Object migrations

- `v1`: World, Room, Players.
- `v2` (R0): Desk, Locals, both empty. Cloudflare cannot roll a Worker back across an applied migration.
- R0 also adds, on each Players shard the first time it wakes: a `founder` column (`NOT NULL DEFAULT 0`), a `meta`
  table, and a one-time snapshot `founder=1 WHERE dug>0` guarded by `meta('founders')`. It never changes `dug` or the
  other totals. Only totals dug under pre-R0 code count, because the snapshot runs in the constructor before any save.

## Rollback

- **After R0, the rollback target is the R0 build** (the live commit plus F1), never anything older: older builds do
  not know the v2 classes, and the R0 build is the one whose founder snapshot is already applied.
- Roll back by redeploying that commit (same flush, wait, deploy steps above), or `npx wrangler rollback` to the R0
  version id if it is still in the version list.
- A World bookmark (from R1 on) allows a hard World restore within Cloudflare's 30-day window. A restore does not touch
  Players shards.

## Local server

- `npm run serve` builds and runs `wrangler dev` on `${DEV_PORT:-8795}`, keeping state in `.wrangler/v2`.
- `.dev.vars`: `[ -f .dev.vars ] || cp .dev.vars.example .dev.vars`, then set a local `ADMIN_KEY`.
- Tools follow `DEV_PORT`: `node tools/pacetest.mjs [bots] [secs] [port] [.dev.vars path]`, `node tools/loadtest.mjs`,
  `DEV_PORT=8795 node tools/livecheck.mjs` (without `DEV_PORT` it reads the live server).
- The old deadlines (2026-12-01, 2026-11-18) are past, so a local v1 world drops digs until you set future ones:
  `POST /api/admin {"deadline":["<now+7d ISO>","<now+7d ISO>"]}`.
