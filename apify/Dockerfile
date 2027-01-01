# For every tool without a browser. Apify builds from the top of the repository
# and passes the tool's folder as ACTOR_PATH_IN_DOCKER_CONTEXT.
FROM node:22-slim AS build
ARG ACTOR_PATH_IN_DOCKER_CONTEXT
WORKDIR /repo/apify
COPY apify/package.json apify/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY apify ./
COPY apps/api/src /repo/apps/api/src
RUN node scripts/build.mjs "$(basename "$ACTOR_PATH_IN_DOCKER_CONTEXT")" && mv "dist/$(basename "$ACTOR_PATH_IN_DOCKER_CONTEXT")" /tool

FROM apify/actor-node:22-slim
COPY --from=build --chown=myuser:myuser /tool/package.json /tool/package-lock.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && rm -rf ~/.npm
COPY --from=build --chown=myuser:myuser /tool/*.js ./
CMD ["node", "main.js"]
