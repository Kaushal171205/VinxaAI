FROM node:20-bookworm

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.26.0 --activate

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY shared/package.json shared/package.json
COPY bot-service/package.json bot-service/package.json

RUN pnpm install --frozen-lockfile --prod --filter bot-service...

COPY shared/ shared/
COPY bot-service/ bot-service/

RUN ./bot-service/node_modules/.bin/playwright-core install chromium --with-deps

ENV NODE_ENV=production
ENV BOT_HEADLESS=true
ENV BOT_PROFILES_DIR=/data/bot-profiles
EXPOSE 8090

CMD ["pnpm", "--filter", "bot-service", "start"]
