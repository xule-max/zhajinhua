FROM node:22-alpine AS build
WORKDIR /workspace
RUN corepack enable
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY pnpm-lock.yaml ./
COPY apps/server ./apps/server
COPY packages ./packages
RUN pnpm install --frozen-lockfile
RUN pnpm --filter ./packages/shared --if-present build
RUN pnpm --filter ./apps/server build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY package.json pnpm-workspace.yaml ./
COPY pnpm-lock.yaml ./
COPY apps/server/package.json ./apps/server/package.json
COPY packages ./packages
RUN pnpm install --prod --frozen-lockfile
COPY --from=build /workspace/packages/shared/dist ./packages/shared/dist
COPY --from=build /workspace/apps/server/dist ./apps/server/dist
EXPOSE 3000
CMD ["node", "apps/server/dist/main.js"]
