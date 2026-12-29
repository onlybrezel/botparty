# syntax=docker/dockerfile:1
# Game server of the robot football at /arena.

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base
RUN npm install -g pnpm@11.29.1
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/tsconfig/      packages/tsconfig/
COPY packages/eslint-config/ packages/eslint-config/
COPY packages/shared/package.json packages/shared/package.json
COPY apps/arena/package.json      apps/arena/package.json

FROM base AS builder
RUN --mount=type=cache,id=pnpm-store-arena,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir=/pnpm/store
COPY packages/shared/ packages/shared/
COPY apps/arena/      apps/arena/
RUN pnpm --filter @botparty/shared --filter @botparty/arena build

FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm-store-arena,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --store-dir=/pnpm/store

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runner
WORKDIR /app
LABEL botparty.image=true
ENV NODE_ENV=production
ENV ARENA_HOST=0.0.0.0
COPY --from=prod-deps /app/ ./
COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/apps/arena/dist      apps/arena/dist
USER node
EXPOSE 4177
CMD ["node", "apps/arena/dist/main.js"]
