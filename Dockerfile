# Generic production image entrypoint. docker-compose uses the focused
# docker/web.Dockerfile and docker/server.Dockerfile images.
ARG APP=server
FROM node:22-alpine AS build
ARG APP
WORKDIR /workspace
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter ./packages/shared --if-present build && pnpm --filter ./apps/${APP} build

FROM node:22-alpine
ARG APP
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /workspace/apps/${APP}/dist ./dist
CMD ["node", "dist/main.js"]
