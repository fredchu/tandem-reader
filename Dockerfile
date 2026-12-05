FROM node:22-slim AS build
# better-sqlite3 沒有現成的 Linux 版時要現場編譯
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_OPTIONS=--max-old-space-size=384 NODE_ENV=production HOST=0.0.0.0 PORT=8890 TANDEM_DATA=/data TZ=Asia/Taipei
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY package.json ./
USER node
EXPOSE 8890
CMD ["node", "dist-server/main.js"]
