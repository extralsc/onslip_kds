# BUILD_PLAN — Onslip KDS (Step 1 of the MVP staircase)

> Shared state for the autonomous build loop. Each iteration: read this file,
> pick the **next unchecked `[ ]` task**, implement it as one small verified
> increment, run typecheck/tests, check it off, commit. Keep the repo green.
>
> **COMMIT RULE (user):** commit as the user — plain messages, **no
> `Co-Authored-By` trailer**, no Claude attribution. Use the repo's own git
> identity.

Source of truth: [`PROJECT.md`](./PROJECT.md). Reference implementation (Swedish,
do NOT ship): [`reference/`](./reference/) — `kitchen-engine.js` (canonical
engine, **keep its liveness guard**), `kitchen-real.js` (→ regression test),
`kitchen-rush.js` (OLD **buggy** engine copy: missing the liveness guard — use
its *scenario* only, as a 0-livelock test), `hamnmagasinet-config.json` (pilot
config). Real journal data: [`data/`](./data/) (2 registers, 2026-07-03 Friday).

## Hard rules (from PROJECT.md "Icke-förhandlingsbart")
1. An order/ticket must **never** disappear — fail-safe before elegance, every layer.
2. **Liveness before perfect sync** (never lift an item whose start time has arrived).
3. Screens are **stateless**; server owns truth; Postgres survives a crash.
4. Runs **without internet** — local network is enough.
5. Only **configured keywords** are commands; all other freetext = comment.
6. The engine knows nothing domain-specific — **all of it comes from config**.
7. **Everything in English.** No Swedish identifiers, comments, or UI strings.

## Stack (confirmed with user)
Turborepo + pnpm workspaces · TypeScript · **packages/core** pure engine (test-first)
· **apps/api** Fastify + Socket.IO + Prisma/Postgres · **apps/screens** Next.js kiosk
(station + pass) · ingest = **poll the Onslip REST API** (`@onslip/onslip-360-node-api`,
Hawk auth; perms `show-orders`, `show-products`, `show-product-groups`,
`show-locations`, `use-event-streams`). Journal files = fixtures/regression only.

## Domain vocabulary (Swedish reference → English shipped)
| reference (SV) | shipped (EN) | | reference (SV) | shipped (EN) |
|---|---|---|---|---|
| bong | `Order` (ticket) | | tillagningSek | `prepSeconds` |
| order_item / rätt | `OrderItem` | | hållerVarm | `holdWarmSeconds` |
| station | `Station` | | kanBatchas | `canBatch` |
| passet / expeditör | pass / expo | | mottagen | `receivedAt` |
| måltid | `mealTime` | | planeradStart | `plannedStart` |
| batch | `Batch` | | faktiskStart | `actualStart` |
| bordsvakt | table watch | | faktiskKlar | `actualReady` |
| bord | `tableNumber` | | komplettKl | `completedAt` |
| varugrupp | `productGroup` | | kapacitet | `capacity` |
| kategorier | `categories` | | produktUndantag | `productOverrides` |
| omappad | `unmapped` | | fallbackStation | `fallbackStation` |
| utrop (event) | `Callout` | | rusningsläge | `rushMode` |
| förbeställning | `preorder` | | kommentar | `comment` |

**Status machine** (per item): `WAITING → CALLED → STARTED → READY → SERVED`
(+ `HELD` for HOLD, + `VOIDED`). Engine methods: `ingestOrder`, `markStarted`,
`markReady`, `markServed`, `tick`, `replan`, `batchItems`/`formBatch`,
`applyStationCapacity`, `resyncTableAfterCapacity`, `announce`.

**Rush-mode note:** Step 1 is the *dumb* KDS — announce every item to its station
immediately on arrival (no backward planning). The full backward-scheduling
engine is ported + fully tested in `packages/core` now, but the API wires it in
"dumb" mode for Step 1; Steps 2+ switch on planning.

## Regression targets (kitchen-real.js on Friday data)
All tickets complete · avg wait ≈ **9:30** · max wait ≈ **21 min** · **0 livelocks**
(assert with tolerance bands, not exact equality).

---

## Checklist

### Phase 0 — Monorepo scaffold
- [x] `.gitignore` (node_modules, dist, .next, .turbo, .env*, example/, *.zip, Zone.Identifier)
- [x] Root `package.json` (private, pnpm, turbo devdep, scripts: dev/build/test/typecheck/lint)
- [x] `pnpm-workspace.yaml` (packages/*, apps/*)
- [x] `turbo.json` (build/test/typecheck/dev pipelines)
- [x] `tsconfig.base.json` (strict, NodeNext) + `.nvmrc`
- [x] `docker-compose.yml` (postgres:16 for local dev)
- [x] Root `README.md` (what/how-to-run)
- [x] Baseline commit + branch `build/step-1-dumb-kds`

### Phase 1 — packages/core (@kds/core) — pure engine, TEST-FIRST
- [x] Package skeleton: `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/index.ts`
- [x] Domain types: `Dish`, `Station`, `Order`, `OrderItem`, `ItemStatus`, `Callout`, `EngineOptions` (Zod contracts applied at the config/Onslip boundaries below)
- [x] Config schema (English) + `resolveDish()` 3-layer lookup (productOverrides → categories[productGroup] → unmapped fallback) — `config/schema.ts` + `config/resolve.ts`, 9 tests
- [x] `config/hamnmagasinet.en.json` — English translation of the pilot config (+ added `unmapped` fail-safe block) + validator test (3 tests)
- [x] **Engine port** from `kitchen-engine.js` → `src/engine.ts` (verbatim semantics, English names, liveness guard kept)
- [x] Engine unit tests: meal-time-per-table, backward-plan, batching (deadline + gap guards), capacity queue, liveness (rush scenario → 0 livelocks), batch call-out with table split (`engine.test.ts`, `engine.liveness.test.ts`) — 6 passing
- [x] Onslip journal adapter `src/onslip/journal.ts`: dedupe double-print (name+items+created≤15s), drop bar (`kitchen-printer-3`), preserve voids, extract table/group/created — 5 tests
- [x] **Regression test** `src/onslip/journal.regression.test.ts`: real Friday `data/` through engine → 59/59 complete, 201 dishes, avg∈[540,600]s (ref 568), max∈[1200,1360]s (ref 1279), 0 livelocks. **Port proven faithful.**
- [x] Onslip REST mapping `src/onslip/order.ts`: `orderToKitchenTicket` (live order → ticket, table from name/`table:` tag, top-level items) + `ticketToNewOrder` (config resolver → domain order, void/bar dropped, unmapped reported) + `resolvedToDish`; engine `upsertDish` for dynamic catalog — 7 tests. **Phase 1 COMPLETE (32 tests).**

### Phase 2 — apps/api (@kds/api) — Fastify + Socket.IO + Prisma/Postgres
- [x] Package skeleton + `tsconfig` + env loader (Zod `env.ts`, `hasOnslipCredentials` → fixture mode) + `.env.example`
- [x] Prisma schema per PROJECT.md datamodel (RestaurantTable/Order/OrderItem/Dish/Station/Batch/EventLog append-only/Config versioned; ItemStatus+OrderStatus+DishSource enums) + `init` migration applied on Postgres **:5433** (host :5432 was taken)
- [x] DB client + repositories (`db/client.ts` Prisma singleton; `db/repositories.ts`: config versions, station/dish upsert, createOrder, listActiveOrders, item status patches, `listStationItems`, append-only event log) — split unit vs `*.integration.test.ts` (needs `pnpm db:up`); 3 integration tests pass on Postgres :5433
- [x] Config service (`config/config-service.ts`): loads active config, seeds pilot as v1 if empty, `reload()` picks up newer versions + notifies `onReload` subscribers, syncs station catalog. `@kds/core` now exports `pilotConfig`/`pilotConfigRaw` (build copies JSON to dist). 2 integration tests.
- [x] Fastify server + `/health` + graceful shutdown (SIGINT/SIGTERM) + error/404 handlers (`server.ts` via `buildServer`; boot in `index.ts`) — 4 tests (`inject`)
- [x] Ingestion service (`services/ingestion-service.ts`, Step-1 dumb mode): `ticketToNewOrder` → dedupe on order id → upsert catalog + persist order/items (`unmapped` flag) → set each item CALLED + event-log → broadcast station state + pass event. `Broadcaster` interface (`realtime/broadcaster.ts`) + `views.ts` (`itemView`/`stationView`). 4 integration tests.
- [x] Onslip poller (`services/poller.ts` + `services/order-source.ts` + `onslip/client.ts`): `@onslip/onslip-360-node-api` client (env Hawk key), `OnslipOrderSource` polls `listOrders` (active/shipped) → tickets; `FixtureOrderSource` replays `data/`; `createOrderSource` picks live vs fixture; `Poller` ticks on interval, feeds ingestion, dedupes, skips overlaps. 2 unit + fixture pipeline integration (real journal, >40 ingested, dedupes on re-tick).
- [x] Socket.IO (`realtime/socket.ts`): `SocketBroadcaster` (per-station rooms `station:<id>` + `pass` room), `attachRealtime` joins a room by handshake query + sends a snapshot on connect (`station:state`/`pass:state`), pushes fresh state on change. `passView` added. Wired into `index.ts` boot (config load → realtime → poller). 2 socket.io integration tests + verified full boot (`KDS API up`, poller ingested 59). (`item:status`/`table:complete` emitted by the status endpoints next.)
- [x] REST endpoints (`http/routes.ts` + `services/status-service.ts`): `POST /orders`, `POST /items/:id/start`|`/ready`, `POST /tables/:table/served`, `GET /stations/:id/state`, `GET /pass/state`. Ready→last item completes the table (`table:complete`); Served drops it off the pass. Zod body validation (400) + `HttpError` (404). 7 route integration tests.
- [x] Append to `event_log` on every transition (append-only) — `ORDER_INGESTED`/`CALLED`/`STARTED`/`READY`/`TABLE_COMPLETE`/`TABLE_SERVED` written in ingestion + status services.
- [x] Route + ingestion tests (vitest + light integration) — 19 integration tests across repos/config/ingestion/poller/socket.io/routes.

### Phase 3 — apps/screens (@kds/screens) — Next.js kiosk
- [x] Next.js app (App Router) + Socket.IO client lib + env + `.env.example` — `@kds/screens` (Next 15 + React 19 + Tailwind), `lib/` (env, types mirroring API views, `api.ts` fetch helpers, `socket.ts` connect helpers), landing page + minimal live station/pass pages. `next build` passes (5 routes). Rich UI in the next two tasks.
- [x] Station screen (`components/station-screen.tsx`): **IN PROGRESS** (live timer + progress bar + big READY btn) / **FIRE NOW** (highlighted, big START btn, comments in yellow) / **UPCOMING** (dimmed placeholder — filled in Step 2). Ping on new call-out (`ping.ts`), yellow `UNMAPPED` flag, large touch targets, 3 semantic colors (fire/go/warn). API `ItemView` gained `prepSeconds`. `next build` passes. (Batch rows w/ table split come with Step 4 batching.)
- [x] Pass view (`components/pass-view.tsx`): active tables sorted by wait (complete-first), per-item status chips, per-station load (bottleneck indicator), per-table **Served** button (prominent SERVE for complete tables), live wait timers. `next build` passes. (Table-watch alarms = Step 3; HELD/Fire = Step 4.)
- [x] Stateless reconnect: both screens GET current state on mount + the server pushes a fresh snapshot on every socket connect; socket.io auto-reconnects → screen re-syncs. No client-owned truth.

### Phase 4 — glue / run / verify
- [x] Seed script (`prisma/seed.ts` + `db:seed`/`db:seed:demo`): seeds pilot config + stations; `--demo` replays `data/` as a demo feed. Verified: config v1 (5 stations) + 59 orders / 201 items ingested (6 drinks-only skipped) — matches the regression counts.
- [x] `docker-compose.prod.yml` (postgres + api + screens + caddy, LAN/no-internet) + `apps/api/Dockerfile` (verified builds) + `apps/screens/Dockerfile` (Next standalone) + `deploy/Caddyfile` (single-origin: API/socket.io → api, else → screens) + `.dockerignore`. Screens `output: 'standalone'` + `outputFileTracingRoot`; socket client uses same-origin relative URL behind Caddy.
- [x] End-to-end smoke (`e2e.integration.test.ts`): one order through the whole loop over the real HTTP API + live WebSocket — POST /orders → station `CALLED` push → Start → Ready → `table:complete` + station cleared → Served → off the pass + DB `SERVED`. Passes.
- [x] README run instructions (dev + prod) — full `README.md`: layout, what Step 1 does, dev run (db:up → deploy → seed:demo → dev), fixture vs live, prod compose, scripts table, tests.
- [x] CI workflow (`.github/workflows/ci.yml`): Postgres service → install → prisma generate → build → typecheck → migrate deploy → unit tests → integration tests. Verified the sequence locally via the turbo pipeline (build/typecheck/test all green).

---

## Iteration log (append newest at bottom; keep terse)
- _init_: plan written; reference files copied to `reference/`; loop scheduled (job 55c21819, every 1m).
- _it1_: Phase 0 scaffold (turbo/pnpm/tsconfig/docker/README) committed on main + branch. Phase 1: ported engine → `@kds/core` `src/engine.ts` (keeps liveness guard), domain `types.ts`, `testkit.ts` sim; 6 tests pass (backward-plan, cross-table batch, non-batch, 2× liveness), typecheck clean. Next: config schema + `resolveDish` (3-layer), then Onslip journal adapter + regression.
- _it2_: config layer done — `config/schema.ts` (Zod), `config/resolve.ts` (3-layer `resolveDish` + `kitchenStations`/`engineTuningFromConfig`), English pilot `config/hamnmagasinet.en.json` (added `unmapped` fail-safe: fallback `grill`, 8min). 18 tests pass. Added `tsconfig.typecheck.json` so typecheck also covers test files. Next: Onslip journal adapter (`src/onslip/journal.ts`) + kitchen-real regression.
- _it3_: Onslip journal adapter (`src/onslip/journal.ts` dedupe/bar-filter/void) + **regression** against real `data/` reproducing kitchen-real.js (its coarse regex classifier + catalog) — matches reference exactly (59/59 complete, avg 09:28, max 21:19, 0 livelocks). **Phase 1 all but `onslip/order.ts` (REST mapping) done.** 25 tests pass. Next: `onslip/order.ts` (live order-ticket → domain Order) then Phase 2 (apps/api).
- _it4_: `src/onslip/order.ts` — `orderToKitchenTicket` (live Onslip order → ticket) + `ticketToNewOrder` (config-resolver production path: void/bar dropped, unmapped reported, qty expanded) + `resolvedToDish`; added engine `upsertDish`/`hasDish` for dynamic catalog. **Phase 1 COMPLETE — 32 tests pass, `@kds/core` builds to dist.** Next: Phase 2 `apps/api` skeleton (Fastify + env loader + Prisma schema per PROJECT.md datamodel).
- _it5_: Phase 2 start — `apps/api` skeleton (Fastify 5 + `@fastify/cors` + tsx). Zod `env.ts` (fixture mode when no Onslip creds), `buildServer` with `/health` + error/404 handlers, `index.ts` boot with graceful shutdown, `.env.example`. 4 tests (`inject`), typecheck clean. Next: Prisma schema for the PROJECT.md datamodel + initial migration.
- _it6_: Prisma schema (full datamodel, English) + `init` migration applied. **Postgres moved to host port 5433** in docker-compose (a local Postgres already held 5432 → auth failures). Fixed 2 security-review findings from it5: error handler no longer leaks internal messages on 5xx; `CORS_ORIGINS` default is `http://localhost:3000` (not `*`). 4 tests pass. Next: DB client + repositories (orders/items/event_log/config).
- _it7_: DB layer — `db/client.ts` (Prisma singleton) + `db/repositories.ts` (config versions, catalog upserts, createOrder w/ items, listActiveOrders/getOrder/setOrderCompleted, getItem/setItemStatus/listStationItems, append-only event log). Split vitest: default `test` is DB-free, `test:integration` (`*.integration.test.ts`) hits real Postgres. Unit 4 + integration 3 pass, typecheck clean. Next: config service (load latest config version, seed from `hamnmagasinet.en.json`, live-reload hook).
- _it8_: `ConfigService` (seed pilot v1, `reload()` + `onReload` live-reload, station-catalog sync). Made `@kds/core` export `pilotConfig`/`pilotConfigRaw`; core `build` now copies JSON assets to dist via `scripts/copy-json.mjs`. api unit 4 + integration 5 pass, core 32 pass, typecheck clean. Next: ingestion service (Step-1 dumb mode: normalize order → persist never-drop → route to station → announce immediately).
- _it9_: `IngestionService` (dumb mode: normalize → dedupe → persist → CALLED + event log → broadcast). `Broadcaster` interface (Recording/Null impls) decouples realtime; `views.ts` (`itemView`/`stationView`). api unit 4 + integration 9 pass, typecheck clean. Next: Onslip poller (`@onslip/onslip-360-node-api` client, poll orders on interval, feed ingestion; fixture mode replaying `data/` when no key).
- _it10_: Onslip poller — `onslip/client.ts` (SDK Hawk client), `order-source.ts` (`OnslipOrderSource` via `listOrders`, `FixtureOrderSource` replays `data/`, `createOrderSource` live/fixture factory), `poller.ts` (`Poller` interval ticks + overlap guard). Added `@onslip/onslip-360-node-api` dep + `FIXTURE_DATA_DIR` env. **Fixture pipeline integration proves the whole dumb-KDS ingest against the real journal.** api unit 6 + integration 10 pass. Next: Socket.IO realtime (per-station rooms + pass, snapshot on connect).
- _it11_: Socket.IO — `realtime/socket.ts` (`SocketBroadcaster` + `attachRealtime`: per-station/pass rooms, snapshot on connect via handshake query). `passView` + `corsOrigin` helper. **Wired the whole backend in `index.ts`** (config→realtime→ingestion→poller). Verified real boot: `KDS API up — ingest mode: fixture`, `/health` ok, poller ingested **59** orders from the journal. api unit 6 + integration 12 pass. Next: REST endpoints (start/ready/served + station/pass state), emitting `item:status`/`table:complete`.
- _it12_: REST endpoints — `StatusService` (Start/Ready/Served transitions: persist + event log + broadcast; Ready→table complete) + `http/routes.ts` (`/orders`, `/items/:id/start|ready`, `/tables/:table/served`, `/stations/:id/state`, `/pass/state`) with Zod validation + `HttpError`. Wired into `index.ts`. **Phase 2 (backend) COMPLETE.** api unit 6 + integration 19 pass, typecheck clean. Next: Phase 3 — `apps/screens` Next.js kiosk (station display + pass view).
- _it13_: Phase 3 start — scaffolded `@kds/screens` (Next 15 App Router + React 19 + Tailwind). `lib/` env/types/api/socket, landing page, minimal live station + pass pages (connect + snapshot + live push). `next build` passes (5 routes), gitignored `next-env.d.ts`. Next: full station screen UI (IN PROGRESS / FIRE NOW / UPCOMING, Start/Ready buttons, unmapped flag, ping).
- _it14_: Full station screen — `station-screen.tsx` (IN PROGRESS timer+progress+READY, FIRE NOW highlighted+START+yellow comments, UPCOMING dimmed placeholder), `ping.ts` (WebAudio beep on new call-out), `time.ts` helpers, yellow UNMAPPED flag, big touch targets, 3 colors. Added `prepSeconds` to API `ItemView` (api 6+19 tests still green). `next build` passes. Next: pass view (`/pass`) — active tables sorted by wait, status chips, per-table Served btn.
- _it15_: Pass view — `pass-view.tsx` (tables sorted complete-first then by wait, per-item status chips, per-station load/bottleneck chips, live wait timers, per-table Served/SERVE button). Stateless reconnect confirmed (GET on mount + snapshot on every socket connect + auto-reconnect). **Phase 3 (screens) COMPLETE.** `next build` passes; 57 api/core tests green. Next: Phase 4 — seed script, prod compose, end-to-end smoke, README, CI.
- _it16_: Phase 4 start — `prisma/seed.ts` (+ `db:seed`/`db:seed:demo` + prisma.seed hook). Seeds pilot config/stations; `--demo` replays the journal. Verified against Postgres: config v1 + 59 orders / 201 items (6 drinks-only skipped) — matches regression. Next: production `docker-compose` (backend + postgres + caddy).
- _it17_: Production deploy — `docker-compose.prod.yml` (postgres+api+screens+caddy), `apps/api/Dockerfile` (**image builds green**), `apps/screens/Dockerfile` (Next standalone), `deploy/Caddyfile` (single-origin routing), `.dockerignore`. Screens → standalone output + monorepo tracing + same-origin relative socket URL. Compose validates. Next: end-to-end smoke (boot stack, replay tickets, drive Start→Ready→Served).
- _it18_: End-to-end smoke — `e2e.integration.test.ts` drives one order through the whole loop over the real HTTP API + live Socket.IO (ingest→CALLED push→Start→Ready→table:complete+station cleared→Served→gone from pass + DB SERVED). Fixed a socket race (assert final state via HTTP). **58 tests green** (32 core, 6 api unit, 20 api integration). Next: README run instructions, then CI.
- _it19_: README (dev + prod run instructions, scripts, tests) + `.github/workflows/ci.yml` (Postgres service → install → generate → build → typecheck → migrate → unit → integration). Verified the turbo pipeline locally (build/typecheck/test green). **ALL CHECKLIST TASKS COMPLETE — Step 1 done. Loop stopped.**
