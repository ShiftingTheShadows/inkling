#!/usr/bin/env bash
# Builds Inkling as a single Linux AppImage into desktop/release/.
# Run from anywhere: bash desktop/build-appimage.sh
set -euo pipefail

cd "$(dirname "$0")/.."

command -v node >/dev/null || { echo "node is required (20 or newer)" >&2; exit 1; }
echo "== node $(node -v), npm $(npm -v)"

echo "== installing the web build tooling"
npm install --no-audit --no-fund

echo "== installing Electron + electron-builder (first run downloads ~120 MB)"
(cd desktop && npm install --no-audit --no-fund)

echo "== assembling desktop/web (production build + api/ + vendored React and fonts)"
(cd desktop && node prepare.mjs)

echo "== packaging"
(cd desktop && npx electron-builder --linux AppImage --publish never)

echo
ls -lh desktop/release/*.AppImage
cat <<'DONE'

Run it with:
  chmod +x desktop/release/Inkling-*.AppImage
  ./desktop/release/Inkling-*.AppImage

If it prints "error loading libfuse.so.2" and no window opens, either install
FUSE 2 (sudo apt install libfuse2t64, or libfuse2 on older releases) or run it
without FUSE:
  ./desktop/release/Inkling-*.AppImage --appimage-extract-and-run

Logs (including renderer errors) go to ~/.config/Inkling/inkling.log.
DONE
