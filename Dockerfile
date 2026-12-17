# Stage 1: Build static web assets on native $BUILDPLATFORM (avoids QEMU arm64 emulation issues with Vite/Rolldown)
FROM --platform=$BUILDPLATFORM node:22-slim AS builder

WORKDIR /app

# Copy only package.json (skip x64-only package-lock.json so optional native bindings resolve for $BUILDPLATFORM)
COPY package.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

COPY . .

ARG APP_VERSION=1.0.0
ENV APP_VERSION=${APP_VERSION}

RUN npm run build

# Stage 2: Lightweight target-arch Node.js 22 runtime (built-in node:sqlite + minimal Express/TSX runtime)
FROM node:22-slim

WORKDIR /app

ARG APP_VERSION=1.0.0
ENV APP_VERSION=${APP_VERSION}
ENV NODE_ENV=production
ENV SQLITE_DB_PATH=/app/data/smd_inventory.db

# Install only minimal runtime dependencies needed by server.ts on target architecture (linux/amd64 & linux/arm64)
RUN mkdir -p /app/data \
  && printf '{"name":"smd-lab-runtime","private":true,"type":"module"}\n' > /app/package.json \
  && npm install --no-audit --no-fund express@^4.21.2 dotenv@^17.2.3 tsx@^4.21.0 \
  && rm -rf /root/.npm

COPY package.json ./package.json
COPY server.ts ./
COPY src/server ./src/server
COPY --from=builder /app/dist ./dist

VOLUME ["/app/data"]
EXPOSE 3000

CMD ["./node_modules/.bin/tsx", "server.ts"]
