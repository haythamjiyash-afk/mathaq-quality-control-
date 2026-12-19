# Dormant production Dockerfile for permanent PostgreSQL (Neon) hosting.
# Build & run ONLY after explicit cutover approval.
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json bun.lock* ./
RUN npm install --legacy-peer-deps

COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY shared ./shared
COPY src ./src
COPY server ./server
COPY server.ts ./server.ts

ENV VITE_BASE_PATH=/
RUN npm run lint && npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV NODE_OPTIONS=--max-old-space-size=384

COPY package.json ./
RUN npm install --omit=dev --legacy-peer-deps && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/server ./server

# Ensure non-root execution
RUN chown -R node:node /app
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-3000}/health || exit 1

# Starts the PostgreSQL production entrypoint (leaves server.ts / SQLite untouched)
CMD ["./node_modules/.bin/tsx", "server/pgProdServer.ts"]
