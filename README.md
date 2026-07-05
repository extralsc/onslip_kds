# Onslip KDS

A **Kitchen Display System with automatic dirigering** for restaurants running on
[Onslip 360](https://developer.onslip360.com/). It reads orders from the POS,
routes each dish to the right station screen, and (from Step 2 on) works out
_when_ each dish should start so a table's whole order is ready at once — batching
across tables, respecting station capacity, and alarming when something is about
to go wrong.

The scheduling engine is a **pure function** (`state + event → new state +
call-outs`). All domain knowledge lives in **config** — the engine knows nothing
about pizza. Screens are **stateless** kiosk views; the server owns the truth;
Postgres survives a crash; it runs on the restaurant's **local network without
internet**.

See [`PROJECT.md`](./PROJECT.md) for the full spec and [`BUILD_PLAN.md`](./BUILD_PLAN.md)
for the build state and the MVP staircase.

## Layout

```
onslip-kds/            pnpm workspace · Turborepo · TypeScript
├─ packages/
│  └─ core     @kds/core     pure engine (scheduling/batching/capacity + liveness
│                            guard), config resolver, Onslip journal/order adapters
├─ apps/
│  ├─ api      @kds/api      Fastify + Socket.IO + Prisma/Postgres; polls the
│  │                         Onslip REST API, owns all state, pushes to screens
│  └─ screens  @kds/screens  Next.js kiosk: station displays + the pass view
├─ deploy/                   Caddyfile (single-origin reverse proxy)
├─ reference/                Swedish reference implementation (do NOT ship)
└─ data/                     real journal exports (fixtures + regression)
```

## What Step 1 does

The "dumb KDS": ingest orders (poll the Onslip REST API, or replay the journal in
**fixture mode**), route each dish to its station via the 3-layer config
(product override → POS group → unmapped fail-safe), and announce it immediately.
Station screens show **FIRE NOW** / **IN PROGRESS** with Start/Ready buttons; the
pass view shows every table with a Served button. Everything flows over WebSocket;
every transition is written to an append-only event log.

## Run locally (dev)

Prerequisites: **Node ≥ 20**, **pnpm 10** (`corepack enable`), **Docker** (for Postgres).

```bash
pnpm install

# 1. Postgres on :5433 (5432 is often taken locally)
pnpm db:up

# 2. Env + schema + config
cp apps/api/.env.example apps/api/.env
cp apps/screens/.env.example apps/screens/.env.local
pnpm --filter @kds/api db:deploy      # apply migrations
pnpm --filter @kds/api db:seed:demo   # seed config + replay the journal as demo data

# 3. Run api (:8080) + screens (:3000)
pnpm dev
```

Open **http://localhost:3000**, pick a station (or the pass). With no Onslip key
set, the API runs in **fixture mode** and replays `data/` on a timer, so the
screens light up immediately.

**Go live:** put your Onslip Hawk key in `apps/api/.env`
(`ONSLIP_REALM` / `ONSLIP_KEY_ID` / `ONSLIP_KEY_SECRET`) and restart — the poller
switches from fixture to the live REST API.

## Run in production (restaurant LAN)

One command on the local mini-PC brings up Postgres + API + screens + Caddy.
Internet is never required.

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

The pads open **http://\<server-ip\>/** and pick a screen. Caddy serves the
screens and proxies the API + WebSocket on the same origin (no CORS). Set Onslip
credentials in a `.env` next to the compose file to go live.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run api + screens (and the core watcher) in parallel |
| `pnpm build` / `pnpm typecheck` / `pnpm test` | Build / type-check / unit-test every package (Turborepo) |
| `pnpm db:up` / `pnpm db:down` | Start / stop the dev Postgres (:5433) |
| `pnpm --filter @kds/api db:deploy` | Apply Prisma migrations |
| `pnpm --filter @kds/api db:seed` / `db:seed:demo` | Seed config (+ replay the journal) |
| `pnpm --filter @kds/api test:integration` | Integration tests (needs `pnpm db:up`) |
| `pnpm --filter @kds/api db:studio` | Open Prisma Studio |

## Tests

- **Unit / DB-free** (`pnpm test`): the engine (incl. the **kitchen-real
  regression** — all tickets complete, avg ≈9:30, max ≈21 min, 0 livelocks), the
  config resolver, and the Onslip adapters.
- **Integration** (`pnpm db:up` then `pnpm --filter @kds/api test:integration`):
  repositories, config service, ingestion, the fixture pipeline over the real
  journal, Socket.IO, the REST routes, and the full HTTP + WebSocket **end-to-end**
  flow.
