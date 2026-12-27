#!/bin/bash
# Packages CARTA with Electron for Linux, as an AppImage for each architecture. Needs Docker.
# Usage: ./pack.sh <version> [x86_64] [aarch64]
#
# The backend, its libraries and the frontend come from the CARTA AppImage of that version, which this script downloads
# from the CARTA release. To package another build, such as one from CARTA-AppImage-creator, first put it at
# downloads/<version>/carta-<architecture>.AppImage.
#
# UPDATE_URL=<address> makes an app that looks for updates there, not in the CARTA releases. Use it only to test updates.
set -euo pipefail
cd "$(dirname "$0")"

VERSION="${1:?Usage: ./pack.sh <version> [x86_64] [aarch64]}"
shift
ARCHS=("$@")
[ $# -gt 0 ] || ARCHS=(x86_64 aarch64)
IMAGE=carta-linux-electron

DIST="dist/$VERSION"
mkdir -p "downloads/$VERSION" "$DIST"
for arch in "${ARCHS[@]}"; do
    if [ ! -f "downloads/$VERSION/carta-$arch.AppImage" ]; then
        curl -fL "https://github.com/CARTAvis/carta/releases/download/v$VERSION/carta.AppImage.$arch.tgz" | tar xz -C "downloads/$VERSION"
    fi
done

docker build -q -t "$IMAGE" . >/dev/null
# The volume keeps the downloaded Electron and electron-builder tools
docker run --rm -e UPDATE_URL="${UPDATE_URL:-}" -v "$PWD/..":/src:ro -v "$PWD/$DIST":/dist -v "$IMAGE-cache":/root/.cache \
    "$IMAGE" /src/Linux_electron/pack_in_docker.sh "$VERSION" "${ARCHS[@]}"
ls -lh "$DIST"
