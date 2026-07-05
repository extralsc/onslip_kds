# syntax=docker/dockerfile:1.7
# @kds/api — standalone Fastify + Socket.IO service. Build context is the REPO
# ROOT (the pnpm workspace):
#   docker build -f apps/api/Dockerfile -t kds-api .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm" PATH="/pnpm:$PATH"
RUN corepack enable
WORKDIR /repo

# ── Build: install the @kds/api subset, build core, generate Prisma, compile.
FROM base AS build
# Manifests first so install is cached until a dependency actually changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter "@kds/api..."
# Sources.
COPY packages/core packages/core
COPY apps/api apps/api
# data/ powers fixture mode / db:seed:demo when no Onslip key is set.
COPY data data
RUN pnpm --filter @kds/core build \
 && pnpm --filter @kds/api exec prisma generate \
 && pnpm --filter @kds/api build

# ── Runtime: the built workspace (Prisma's generated client + CLI stay in place).
FROM base AS runner
ENV NODE_ENV=production
WORKDIR /repo
RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 --ingroup nodejs kds
COPY --from=build --chown=kds:nodejs /repo /repo
USER kds
WORKDIR /repo/apps/api
EXPOSE 8080
# migrate deploy takes its own advisory lock — safe on every start.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/index.js"]
