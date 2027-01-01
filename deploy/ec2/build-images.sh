#!/usr/bin/env bash
# Makes our two images for the server and saves them as one file. Nothing is
# emulated, so a PC with an Intel or AMD CPU can make the ARM images too.
#
# First build the web app, where the repo's packages are installed:
#   BUILD_TYPE=stable PUBLIC_PATH=/ yarn affine @affine/web build
# (Git Bash on Windows turns that / into a folder: add MSYS_NO_PATHCONV=1 in front.)
# Then, where Docker runs (Linux or WSL):
#   ./deploy/ec2/build-images.sh arm64      # t4g, m7g, ...
#   ./deploy/ec2/build-images.sh amd64      # t3, m7i, ...
set -euo pipefail

ARCH="${1:-}"
[[ "$ARCH" == arm64 || "$ARCH" == amd64 ]] || { echo "Usage: $0 arm64|amd64" >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DIST="$ROOT/packages/frontend/apps/web/dist"
OUT="${2:-$PWD/affine-images-$ARCH.tar.gz}"

[[ -f "$DIST/selfhost.html" ]] || { echo "Build the web app first (see the top of this script)." >&2; exit 1; }
grep -q 'env:isSelfHosted' "$DIST/selfhost.html" || { echo "selfhost.html is not the page for self-hosted servers." >&2; exit 1; }
if grep -q 'affineassets.com' "$DIST/selfhost.html"; then
  echo "selfhost.html points at AFFiNE's CDN. Build with PUBLIC_PATH=/ set." >&2
  exit 1
fi

if ! grep -q '"publicPath": *"/"' "$DIST/assets-manifest.json"; then
  echo "Built with a wrong PUBLIC_PATH. In Git Bash, put MSYS_NO_PATHCONV=1 in front of the build command." >&2
  exit 1
fi

# The version is the commit the web app was built from, which its manifest records.
TAG="$(grep -oE '"gitHash": *"[0-9a-f]+' "$DIST/assets-manifest.json" | grep -oE '[0-9a-f]+$' | cut -c1-10 || true)"
[[ -n "$TAG" ]] || TAG=local

STAGE="$(mktemp -d)"
trap 'rm -r -- "$STAGE"' EXIT
mkdir "$STAGE/web"
# index.html is the page for AFFiNE Cloud. Source maps would publish our source.
tar -C "$DIST" --exclude=./index.html --exclude='*.map' --exclude=.gitignore -cf - . | tar -C "$STAGE/web" -xf -
chmod -R u=rwX,go=rX "$STAGE/web"
cp "$ROOT/LICENSE" "$ROOT/LICENSE-MIT" "$STAGE/"

docker buildx build --platform "linux/$ARCH" --provenance=false --load \
  -f "$ROOT/deploy/ec2/web/Dockerfile.prebuilt" -t "affine-web:$TAG-$ARCH" "$STAGE"
docker buildx build --platform "linux/$ARCH" --provenance=false --load \
  -t "team-service:$TAG-$ARCH" "$ROOT/team-service"

docker save "affine-web:$TAG-$ARCH" "team-service:$TAG-$ARCH" | gzip > "$OUT"
echo
echo "Saved $OUT. On the server: gunzip -c $(basename "$OUT") | sudo docker load"
echo "Then in .env:"
echo "  WEB_IMAGE=affine-web:$TAG-$ARCH"
echo "  TEAM_SERVICE_IMAGE=team-service:$TAG-$ARCH"
