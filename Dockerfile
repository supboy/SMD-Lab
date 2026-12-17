FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

COPY . .

ARG APP_VERSION=1.0.0
ENV APP_VERSION=${APP_VERSION}

RUN npm run build && mkdir -p /app/data

ENV NODE_ENV=production
ENV SQLITE_DB_PATH=/app/data/smd_inventory.db

VOLUME ["/app/data"]
EXPOSE 3000

CMD ["npx", "tsx", "server.ts"]
