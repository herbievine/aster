# Multi-stage build for the Vite PWA (@aster/web), served as static files by
# nginx. Built from the REPO ROOT context. VITE_* values are baked in at BUILD
# time, so changing the API URL/token requires a rebuild.
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@8.15.6 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile
ARG VITE_API_URL
ARG VITE_API_TOKEN
ENV VITE_API_URL=$VITE_API_URL VITE_API_TOKEN=$VITE_API_TOKEN
RUN pnpm --filter @aster/web build

FROM nginx:alpine AS runner
# SPA fallback plus the cache policy that lets a deploy actually land — see the
# comments in nginx.conf.
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
