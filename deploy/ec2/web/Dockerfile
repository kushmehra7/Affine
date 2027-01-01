# syntax=docker/dockerfile:1.7
#
# Our web build plus Caddy, in one image.
#
# It contains only the web app (packages/frontend/apps/web and what it bundles,
# MIT licensed). It does not build or contain packages/backend or
# packages/common/native, which are under AFFiNE's Enterprise licence.
#
# Build from the repo root, on a machine with about 16 GB of memory, not on the
# production instance (see docs/DEPLOY-EC2.md):
#
#   docker buildx build -f deploy/ec2/web/Dockerfile \
#     --platform linux/amd64 \
#     --build-arg GIT_SHA="$(git rev-parse HEAD)" \
#     -t affine-web:"$(git rev-parse --short HEAD)" --load .

# The output is plain files, so build on the builder's own CPU type.
FROM --platform=$BUILDPLATFORM node:22.23.4-bookworm@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS build
WORKDIR /src

# Same switches as upstream's CI (.github/actions/setup-node).
ENV HUSKY=0 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    SENTRYCLI_SKIP_DOWNLOAD=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0

COPY . .

RUN corepack enable
RUN --mount=type=cache,target=/yarn-global \
    YARN_GLOBAL_FOLDER=/yarn-global yarn install --immutable --inline-builds

# BUILD_TYPE=stable  same channel as the official release (canary turns on experiments)
# PUBLIC_PATH=/      load assets from our own domain; without it index.html points
#                    at AFFiNE's CDN, which does not have our files
# GITHUB_SHA         the bundler reads the commit from here, because .git is not
#                    in the build context (tools/cli/src/rspack-shared/html-plugin.ts)
ARG GIT_SHA
RUN test -n "$GIT_SHA" || { echo "Pass --build-arg GIT_SHA=\$(git rev-parse HEAD)" >&2; exit 1; }
RUN BUILD_TYPE=stable PUBLIC_PATH=/ GITHUB_SHA="$GIT_SHA" yarn affine @affine/web build

# selfhost.html is the page for self-hosted servers. index.html is the page for
# AFFiNE Cloud and must not be served. Source maps would publish our source.
RUN set -eu; \
    cd packages/frontend/apps/web/dist; \
    grep -q 'env:isSelfHosted' selfhost.html; \
    if grep -q 'affineassets.com' selfhost.html; then echo "selfhost.html points at AFFiNE's CDN" >&2; exit 1; fi; \
    rm -f index.html; \
    find . -name '*.map' -delete

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY --from=build /src/packages/frontend/apps/web/dist /srv/web
COPY LICENSE LICENSE-MIT /usr/share/licenses/affine-web/
# The Caddyfile is mounted by compose.yml, so routing changes need no rebuild.
