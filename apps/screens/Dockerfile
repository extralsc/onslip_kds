# syntax=docker/dockerfile:1.7
# @kds/screens — Next.js kiosk (standalone output). Build context is the REPO ROOT:
#   docker build -f apps/screens/Dockerfile -t kds-screens .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm" PATH="/pnpm:$PATH"
RUN corepack enable
WORKDIR /repo

FROM base AS build
# NEXT_PUBLIC_* is inlined at build time. Empty = same-origin (behind Caddy).
ARG NEXT_PUBLIC_API_URL=""
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/screens/package.json apps/screens/
RUN pnpm install --frozen-lockfile --filter "@kds/screens..."
COPY apps/screens apps/screens
RUN pnpm --filter @kds/screens build

FROM base AS runner
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 --ingroup nodejs nextjs
# Next standalone bundles a minimal server + traced deps (tracing root = repo).
COPY --from=build --chown=nextjs:nodejs /repo/apps/screens/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /repo/apps/screens/.next/static ./apps/screens/.next/static
USER nextjs
EXPOSE 3000
CMD ["node", "apps/screens/server.js"]
