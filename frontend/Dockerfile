FROM node:26-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base
RUN apk upgrade --no-cache

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS development
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
CMD ["npm", "run", "dev"]

FROM base AS builder
WORKDIR /app
ARG NEXT_PUBLIC_API_URL=""
ARG NEXT_PUBLIC_APP_RELEASE_SHA="development"
ARG NEXT_PUBLIC_APP_RELEASE_VERSION="development"
ARG NEXT_PUBLIC_TIERX_API_URL=${NEXT_PUBLIC_API_URL}
ARG NEXT_PUBLIC_TIERX_RELEASE_SHA=${NEXT_PUBLIC_APP_RELEASE_SHA}
ARG NEXT_PUBLIC_TIERX_BUILD_DESCRIPTION=""
ARG NEXT_PUBLIC_TIERX_RELEASE_VERSION=${NEXT_PUBLIC_APP_RELEASE_VERSION}
ARG NEXT_PUBLIC_TIERX_SOURCE_REPOSITORY=""
ENV NEXT_PUBLIC_TIERX_SOURCE_REPOSITORY=${NEXT_PUBLIC_TIERX_SOURCE_REPOSITORY}
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
ENV NEXT_PUBLIC_APP_RELEASE_SHA=${NEXT_PUBLIC_APP_RELEASE_SHA}
ENV NEXT_PUBLIC_APP_RELEASE_VERSION=${NEXT_PUBLIC_APP_RELEASE_VERSION}
ENV NEXT_PUBLIC_TIERX_API_URL=${NEXT_PUBLIC_TIERX_API_URL}
ENV NEXT_PUBLIC_TIERX_RELEASE_SHA=${NEXT_PUBLIC_TIERX_RELEASE_SHA}
ENV NEXT_PUBLIC_TIERX_RELEASE_VERSION=${NEXT_PUBLIC_TIERX_RELEASE_VERSION}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS runner
# The standalone server needs Node, not npm or its bundled build dependencies.
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates libstdc++
COPY --from=base /usr/local/bin/node /usr/local/bin/node
RUN node --version
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
CMD ["node", "server.js"]
