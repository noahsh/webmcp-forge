FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci && npx playwright install chromium --with-deps

COPY tsconfig.json tsup.config.ts vite.config.ui.ts ./
COPY src ./src
COPY ui ./ui
COPY examples ./examples
COPY bin ./bin

RUN npm run build

RUN bash -c 'node /app/examples/demo-store/server.mjs --port 3456 & \
  SERVER_PID=$!; \
  trap "kill $SERVER_PID 2>/dev/null || true" EXIT; \
  for i in $(seq 1 30); do \
    if node -e "fetch(\"http://127.0.0.1:3456/api/products\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then \
      break; \
    fi; \
    sleep 0.5; \
  done; \
  node /app/dist/cli.js scan http://127.0.0.1:3456 --out /app/agent-pack'

ENV NODE_ENV=production
ENV WEBMCP_MANIFEST=/app/agent-pack/webmcp.json

ENTRYPOINT ["sh", "-c", "exec node /app/dist/cli.js serve \"${WEBMCP_MANIFEST}\" --transport stdio"]
