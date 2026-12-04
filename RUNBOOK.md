# Runbook: deploying and rolling back

Every deploy needs Jonathan's explicit go-ahead first. The request says that **everyone is disconnected for a few
seconds** (`code_update_strategy: immediate` drops every socket on deploy) and reconnects on their own.

## Deploy

1. Build from the right commit. For the Keep Digging expansion that is the reviewed tip of `claude/keep-digging` once
   merged to `main` (Waves 0-4). The first expansion deploy goes **on top of R0**: R0 (the live commit plus F1 only)
   must be live first, so the `v2` Durable Object migration (Desk, Locals) and the founder snapshot already ran.
   Write down the version id `npx wrangler deployments list` shows for R0 before deploying: it is the rollback target.
2. Check it locally: `npm run test:unit`, `node tools/simweek.mjs --check`, `node tools/content/check.mjs`,
   `npx wrangler deploy --dry-run` (the bindings list shows `DESK` and `LOCALS`).
3. Save what is in the rooms. Up to `saveEverySec` of in-room digging is unsaved until a flush:

   ```sh
   curl -sS -X POST -H "authorization: Bearer $ADMIN_KEY" -d '{"flush":true}' https://mann.cool/leave/api/admin
   ```

   (`$ADMIN_KEY` from your own shell; never paste it into notes or commits.)
4. Wait 3 seconds.
5. Deploy: `npm run deploy` (`npm run build`, which syncs the assets first and checks `dist` after, then
   `wrangler deploy`). Never `vite build && wrangler deploy` by hand: that skips the asset check.
6. Check: `curl -sS https://mann.cool/leave/api/status | jq -e '((.v // 1) >= 2 and (.piles|type=="array")) or (.giants|length==2)'`
   prints `true`; the game page loads and a dig moves the pile; `version.json` shows the new build.

## Durable Object migrations

- `v1`: World, Room, Players.
- `v2` (R0): Desk, Locals, both empty. Cloudflare cannot roll a Worker back across an applied migration.
- R0 also adds, on each Players shard the first time it wakes: a `founder` column (`NOT NULL DEFAULT 0`), a `meta`
  table, and a one-time snapshot `founder=1 WHERE dug>0` guarded by `meta('founders')`. It never changes `dug` or the
  other totals. Only totals dug under pre-R0 code count, because the snapshot runs in the constructor before any save.

## The expansion's first boot

- The World migrates in place on its first boot of v2 code: one write of new keys, the v1 keys are never touched, and a
  bookmark of the store just before is kept as `bk:pre2` (production only).
- Voice ships dark (`voice.on` false). Turning it on is a separate go-ahead; `{"voice":{"on":false}}` is the kill switch.

## Rollback

- **After R0, the rollback target is the R0 build** (the live commit plus F1), never anything older: older builds do
  not know the v2 classes, and the R0 build is the one whose founder snapshot is already applied.
- Roll back by redeploying that commit (same flush, wait, deploy steps above), or `npx wrangler rollback` to the R0
  version id if it is still in the version list.
- Rolling the expansion back to R0 is safe for the store: R0 reads the v1 keys, which v2 never writes, and R0's
  Players code reads shards that have the v2 tables. What was dug at the new sites stays in the v2 keys, unseen by R0,
  and comes back with a later v2 deploy.
- **Hard World restore** (last resort, production only, within 30 days of the first v2 boot): `POST /api/admin
  {"restore":"pre2"}` rolls the World's own storage back to `bk:pre2` and restarts it. Before it does, it writes the
  highest wire number and register version handed out so far to the Desk (`worldFloor`); if that write fails the
  restore is refused. The next boot migrates again from the restored v1 store and starts wire numbers above that floor,
  so no event pile reuses a number already in players' `pc` rows and `vote:`/`done:` facts. A restore does not touch
  Players shards or Locals. Everything the World learned since the first v2 boot (events, site progress, news) is
  gone; flush first (step 3) so the shards hold every player's total.

## Local server

- `npm run serve` builds and runs `wrangler dev` on `${DEV_PORT:-8795}`, keeping state in `.wrangler/v2`.
- `.dev.vars`: `[ -f .dev.vars ] || cp .dev.vars.example .dev.vars`, then set a local `ADMIN_KEY`.
- Tools follow `DEV_PORT`: `node tools/pacetest.mjs [bots] [secs] [port] [.dev.vars path]`, `node tools/loadtest.mjs`,
  `DEV_PORT=8795 node tools/livecheck.mjs` (without `DEV_PORT` it reads the live server).
- The old deadlines (2026-12-01, 2026-11-18) are past, so a local v1 world drops digs until you set future ones:
  `POST /api/admin {"deadline":["<now+7d ISO>","<now+7d ISO>"]}`.
