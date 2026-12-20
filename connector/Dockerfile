FROM node:24-bookworm-slim AS deps
WORKDIR /opt/channel/pilot
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@11.25.0
COPY pilot/package.json pilot/pnpm-lock.yaml pilot/pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /opt/channel
COPY --from=deps /opt/channel/pilot/ ./pilot/
COPY daemon.cjs queue.cjs cloud-auth.cjs operations.cjs book.cjs ./
COPY pilot/socket.cjs ./pilot/socket.cjs
ENV NODE_ENV=production
USER 1000:1000
CMD ["node","daemon.cjs"]
