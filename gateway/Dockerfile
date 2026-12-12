FROM node:20-bookworm-slim

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.26.0 --activate

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY shared/package.json shared/package.json
COPY gateway/package.json gateway/package.json

RUN pnpm install --frozen-lockfile --prod --filter gateway...

COPY shared/ shared/
COPY gateway/ gateway/

ENV NODE_ENV=production
EXPOSE 8080

CMD ["pnpm", "--filter", "gateway", "start"]
