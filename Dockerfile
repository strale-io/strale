# Three stages. `build` compiles (it needs devDependencies: tsc). `deps` holds
# production dependencies only (`npm ci --omit=dev`). `runtime` is what ships:
# production node_modules + compiled output + the sources the running process
# reads. It starts as root on purpose (see the strale-ocr note below).
#
# Node 22 (Node 20 reached end of life on 2026-04-30), pinned by digest so a
# rebuild cannot silently pick up a different base. To bump: pull the new tag,
# read its digest from the registry (`docker buildx imagetools inspect
# node:22-slim`) and replace all three FROM lines together.
ARG NODE_IMAGE=node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e

# ── build: compile TypeScript ────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS build
WORKDIR /app

# Copy package files first for better layer caching
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/sdk-typescript/package.json packages/sdk-typescript/
COPY packages/mcp-server/package.json packages/mcp-server/

# Install all dependencies, devDependencies included (tsc)
RUN npm ci

COPY tsconfig.json ./
COPY apps/api/ apps/api/
COPY packages/sdk-typescript/ packages/sdk-typescript/
COPY packages/mcp-server/ packages/mcp-server/

# Build MCP server first (apps/api imports from it)
RUN npm run build --workspace=packages/mcp-server
RUN npm run build --workspace=apps/api

# ── deps: production dependencies only ───────────────────────────────────────
# Native modules (sharp, @duckdb/node-api, c2pa-node) install their prebuilt
# binaries here; image-boot-smoke proves they still load in the final image.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/sdk-typescript/package.json packages/sdk-typescript/
COPY packages/mcp-server/package.json packages/mcp-server/
RUN npm ci --omit=dev

# ── runtime ──────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runtime

# `unzip` is required by `apps/api/src/jobs/ingest-ee-directors.ts` — that
# job streams the RIK Ariregister CC BY 4.0 open-data ZIP and pipes its
# entry through `unzip -p` rather than carrying a Node ZIP dependency.
# Without it the nightly ingest would fail at job start and the EE
# tier-2 cache would never refresh. `apt-get clean` keeps the slim image
# slim.
#
# `tesseract-ocr` with its language packs and `poppler-utils` (pdfinfo,
# pdftoppm, pdfunite) serve `document-ocr`
# (apps/api/src/capabilities/lib/ocr/engine.ts), which runs them as child
# processes. The language list must match SUPPORTED_LANGUAGES there;
# image-boot-smoke runs scripts/ci/ocr-probe.mjs against this image and fails
# if a binary or pack is missing, or if the children run as root. `prlimit`
# and `nice` (util-linux, coreutils) are already in the base image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends unzip ca-certificates \
      poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-swe \
      tesseract-ocr-dan tesseract-ocr-nor tesseract-ocr-fin tesseract-ocr-deu \
      tesseract-ocr-fra tesseract-ocr-spa tesseract-ocr-ita tesseract-ocr-nld \
 && rm -rf /var/lib/apt/lists/* \
 && tesseract --version && tesseract --list-langs && pdftoppm -v

# The API still starts as root, on purpose. document-ocr's child processes (poppler,
# tesseract) are dropped to the unprivileged `strale-ocr` user by engine.ts
# (CHILD_USER), and a process can only switch user while it is root. If the API
# ran unprivileged, a parser exploit in a child could read the API's environment
# (/proc/<pid>/environ: payment keys, database URL). A non-root API waits for a
# proper OCR sandbox (setcap on node, or a separate OCR service).
RUN useradd --system --no-create-home --shell /usr/sbin/nologin strale-ocr \
 && mkdir -p /var/lib/strale

WORKDIR /app

# Production node_modules (root and any workspace-level), plus the package
# manifests and workspace symlinks that npm ci --omit=dev wrote.
COPY --from=deps /app/ ./

# Source the running process reads: tsconfig, apps/api (src is read at runtime
# by jobs/invariant-checker.ts and the OCR probe fixtures; scripts are kept as
# before), the workspace packages, and the manifests that register capabilities.
COPY tsconfig.json ./
COPY apps/api/ apps/api/
COPY packages/sdk-typescript/ packages/sdk-typescript/
COPY packages/mcp-server/ packages/mcp-server/

# Manifests are the source of truth for capability registration (see
# apps/api/src/capabilities/auto-register.ts). They must be present at
# runtime — without them, no capabilities register and the API boots
# with an empty catalog.
COPY manifests/ manifests/

# Compiled output from the build stage.
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/packages/mcp-server/dist packages/mcp-server/dist

ENV HOME=/var/lib/strale

# places-search's DuckDB worker reads Overture's GeoParquet through the httpfs
# extension. Installing it here puts it under /var/lib/strale/.duckdb in the
# image (it used to be /root/.duckdb), so a new container does not have to
# download it from extensions.duckdb.org on its first search. If the download
# fails the build carries on: the worker's own INSTALL httpfs fetches it at
# runtime instead (HOME is writable by the API user).
RUN node -e "import('@duckdb/node-api').then(async ({ DuckDBInstance }) => { const db = await DuckDBInstance.create(':memory:'); await (await db.connect()).run('INSTALL httpfs'); console.log('duckdb httpfs installed'); })" \
 || echo "duckdb httpfs pre-install failed; the worker installs it at runtime"

# Expose port
EXPOSE 3000

# Start the server
CMD ["node", "apps/api/dist/index.js"]
