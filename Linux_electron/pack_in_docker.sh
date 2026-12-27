#!/bin/bash
# Runs in the container that pack.sh starts
set -euo pipefail

VERSION=$1
shift
SRC=/src/Linux_electron

mkdir /app && cd /app
cp "$SRC"/app/{package.json,package-lock.json,main.js,arguments.js,save-downloads.js,desktop-entry.js,updater.js} .
cp /src/macOS_electron/files/pack/preload.js .
cp /src/CARTA-AppImage-creator/carta.png icon.png

if [ -n "${UPDATE_URL:-}" ]; then
    npm pkg set --json "build.publish={\"provider\":\"generic\",\"url\":\"$UPDATE_URL\"}"
fi
npm ci --no-audit --no-fund &
pids=($!)

FLAGS=()
prepare() {
    local appdir=/tmp/appdir-$1 out=/app/build/$2
    "$SRC/extract_appimage.sh" "$SRC/downloads/$VERSION/carta-$1.AppImage" "$appdir"
    mkdir -p "$out/carta-backend"
    mv "$appdir"/{bin,lib,etc} "$out/carta-backend/"
    cp "$SRC/app/run.sh" "$out/carta-backend/bin/"
    mv "$appdir/share/carta/frontend" "$out/frontend"
    cp /src/macOS_electron/files/pack/config "$out/frontend/config"
    rm -rf "$appdir"
}
for arch in "$@"; do
    case $arch in
        x86_64) name=x64 ;;
        aarch64) name=arm64 ;;
        *) echo "Unknown architecture: $arch" >&2; exit 1 ;;
    esac
    prepare "$arch" "$name" &
    pids+=($!)
    FLAGS+=("--$name")
done
for pid in "${pids[@]}"; do wait "$pid"; done
pids=()

npx electron-builder --linux "${FLAGS[@]}" --publish never -c.extraMetadata.version="$VERSION" -c.directories.output=/tmp/dist
# The app looks for an update in latest-linux*.yml
cp /tmp/dist/*.AppImage /tmp/dist/latest-linux*.yml /dist/

# A download or a copy often drops the executable permission of an AppImage. A .tgz keeps it
cd /tmp/dist
for file in *.AppImage; do
    tar czf "/dist/${file%.AppImage}.tgz" --owner=0 --group=0 --mode=755 "$file" &
    pids+=($!)
done
for pid in "${pids[@]}"; do wait "$pid"; done
