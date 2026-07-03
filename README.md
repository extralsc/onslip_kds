# Onslip KDS

A **Kitchen Display System with automatic dirigering** for restaurants running on
[Onslip 360](https://developer.onslip360.com/). It reads orders from the POS,
routes each dish to the right station screen, and (from Step 2 on) works out
_when_ each dish should start so a table's whole order is ready at once — batching
across tables, respecting station capacity, and alarming when something is about
to go wrong.

The engine is a **pure function** (`state + event → new state + call-outs`). All
domain knowledge lives in **config** — the engine knows nothing about pizza.
Screens are **stateless** kiosk views; the server owns the truth; Postgres
survives a crash; it runs on the restaurant's **local network without internet**.

See [`PROJECT.md`](./PROJECT.md) for the full spec and [`BUILD_PLAN.md`](./BUILD_PLAN.md)
for the current build state.

## Layout

```
onslip-kds/            pnpm workspace · Turborepo · TypeScript
├─ packages/
│  └─ core     @kds/core     pure engine (scheduling/batching/capacity),
│                            config resolver, Onslip journal/order adapters
├─ apps/
│  ├─ api      @kds/api      Fastify + Socket.IO + Prisma/Postgres; polls the
│  │                         Onslip REST API, owns all state, pushes to screens
│  └─ screens  @kds/screens  Next.js kiosk: station displays + the pass view
├─ reference/                Swedish reference implementation (do NOT ship)
└─ data/                     real journal exports (fixtures + regression)
```

## Run locally

```bash
pnpm install
pnpm db:up                 # Postgres on :5432
# (per-app .env setup + migrations documented in apps/api once built)
pnpm dev                   # api + screens
```

## MVP staircase

1. **Dumb KDS** (this step): ingest orders, route to the right station screen,
   Start/Ready buttons, pass view, Postgres, WebSockets.
2. Backward planning · 3. Replanning + table watch · 4. Batching + capacity +
   HOLD/FIRE + preorders · 5. Learning times + statistics.
