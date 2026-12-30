# Image of the game, used by compose.yaml. Start: database setup (scripts/docker-setup.ts), then
# `next start`.

# Extra CA certificates (docker/certs/README.md); without any the bundle is empty and changes nothing.
FROM --platform=$BUILDPLATFORM node:24-slim AS certs
COPY docker/certs/ /certs/
RUN find /certs -name '*.pem' -exec sh -c 'for f; do cat "$f"; echo; done' _ {} + > /dugout-ca.pem

FROM node:24-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=certs /dugout-ca.pem /usr/local/share/dugout-ca.pem
ENV NODE_EXTRA_CA_CERTS=/usr/local/share/dugout-ca.pem

# The built game is the same on every platform, so an image for another one is built without emulation.
FROM --platform=$BUILDPLATFORM node:24-slim AS build-base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=certs /dugout-ca.pem /usr/local/share/dugout-ca.pem
ENV NODE_EXTRA_CA_CERTS=/usr/local/share/dugout-ca.pem

FROM build-base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM build-base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# There is no database and no .env at build time.
RUN SKIP_ENV_VALIDATION=1 npm run build

FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM base AS runner
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next-build ./.next-build
COPY --from=build /app/public ./public
COPY --from=build /app/messages ./messages
# The Data screen runs the import from source (tsx), so sources, scripts and data are needed.
COPY --from=build /app/src ./src
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/data ./data
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/package.json /app/next.config.js /app/tsconfig.json /app/LICENSE ./
# Downloaded API files; a new volume takes over this owner.
RUN mkdir .data && chown node:node .data
USER node
EXPOSE 3000
# exec: next replaces the shell and gets the stop signal.
CMD ["sh","-c","node --import tsx scripts/docker-setup.ts && exec node node_modules/next/dist/bin/next start"]
