# Multi-stage build for loxbot. Plain Dockerfile syntax (no BuildKit-only
# features), so it builds the same under `docker build`, `podman build`, and
# `podman-compose ... --build`.

# ---- Builder: install deps (compiling the native better-sqlite3 module) and
#      compile TypeScript to dist/ ----
FROM node:20-bookworm-slim AS builder

# Toolchain required to compile better-sqlite3's native binding.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install all deps (incl. dev) against the lockfile; this compiles better-sqlite3.
# --loglevel=error silences npm's deprecation notices. The only one left is
# prebuild-install (a transitive dep of better-sqlite3, which has no newer
# release that drops it); it's install-time only and harmless.
COPY package.json package-lock.json ./
RUN npm ci --loglevel=error

# Compile TypeScript (src/ -> dist/, including dist/deploy-commands.js).
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Drop dev dependencies for the runtime image. The compiled native module in
# better-sqlite3 (a production dep) is retained.
RUN npm prune --omit=dev --loglevel=error

# ---- Runtime: slim image with only the compiled app + production deps ----
FROM node:20-bookworm-slim AS runtime

ENV NODE_ENV=production \
    DATABASE_PATH=/app/data/world.db

WORKDIR /app

# Copy production node_modules (incl. the already-compiled better-sqlite3),
# compiled output, and package.json. Same base image as the builder => the
# native module's ABI matches.
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./

# Persistent data dir, owned by the image's built-in non-root `node` user.
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

VOLUME ["/app/data"]

# Run the bot. (Slash-command registration is a separate one-shot:
#   node dist/deploy-commands.js  — see readme.txt.)
CMD ["node", "dist/index.js"]
