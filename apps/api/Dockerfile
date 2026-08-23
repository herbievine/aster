# Multi-stage build for the Hono/Drizzle API (@aster/api), built from the
# REPO ROOT context.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@8.15.6 --activate
# better-sqlite3 ships prebuilt binaries; keep the toolchain in case it has to
# compile from source for this platform (arm64).
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

FROM base AS build
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @aster/api build
# Self-contained prod deploy (flattened node_modules, prod deps only) at /app.
RUN pnpm --filter @aster/api deploy --prod /app

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
COPY --from=build /app .
# `pnpm deploy` omits the gitignored build output, and at boot src/db/index.ts
# applies the drizzle migrations from ./drizzle, which tsc does not copy either.
# Both are therefore copied explicitly.
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/drizzle ./drizzle
EXPOSE 3000
CMD ["node", "dist/index.js"]
