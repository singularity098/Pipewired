#!/bin/sh
# Install Pipewired from the portable archive.
#
#   ./install.sh               install for the current user (~/.local)
#   sudo ./install.sh --system install for everyone (/usr/local)
#   ./install.sh --uninstall   remove it again (add --system for a system install)
set -e

here=$(dirname "$(readlink -f "$0")")
prefix="$HOME/.local"
action=install
for a in "$@"; do
    case "$a" in
        --system) prefix=/usr/local ;;
        --uninstall) action=uninstall ;;
        -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
        *) echo "unknown option: $a" >&2; exit 1 ;;
    esac
done

bin="$prefix/bin/pipewired"
lib="$prefix/lib/pipewired"
desktop="$prefix/share/applications/pipewired.desktop"
icon="$prefix/share/icons/hicolor/256x256/apps/pipewired.png"

if [ "$action" = uninstall ]; then
    rm -rf "$bin" "$lib" "$desktop" "$icon"
    echo "Pipewired removed from $prefix"
    exit 0
fi

install -Dm755 "$here/pipewired" "$bin"
install -Dm644 "$here/resources/app.asar" "$lib/app.asar"
install -Dm644 "$here/pipewired.desktop" "$desktop"
install -Dm644 "$here/pipewired.png" "$icon"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$(dirname "$desktop")" 2>/dev/null || true

echo "Pipewired installed to $prefix. Run it with: pipewired"
case ":$PATH:" in *":$prefix/bin:"*) ;; *) echo "Note: $prefix/bin is not on your PATH." ;; esac
if ! command -v electron >/dev/null 2>&1 && ! ls /usr/bin/electron[0-9]* >/dev/null 2>&1; then
    echo "Note: Electron was not found. Install it (e.g. 'sudo pacman -S electron' or 'sudo npm i -g electron')."
fi
