#!/bin/sh
# AppImage entry point: runs Pipewired with the Electron bundled inside the AppImage.
set -e

here=$(dirname "$(readlink -f "$0")")
appdir=${APPDIR:-$here}
electron="$appdir/usr/lib/pipewired/electron/pipewired"

# Electron's setuid sandbox helper can't work from a read-only, non-setuid AppImage mount,
# and unprivileged user namespaces are disabled on several distros, so turn the Chromium
# sandbox off. The app only ever loads its own local files.
# Native Wayland when available.
exec "$electron" --no-sandbox --ozone-platform-hint=auto "$@"
