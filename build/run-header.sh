#!/bin/sh
# Pipewired @VERSION@ for Linux: one self-contained file, run by the Electron installed on this
# computer (Arch: `sudo pacman -S electron`). https://github.com/singularity098/pipewired
#
#   ./pipewired               start the app (other options go to Electron)
#   ./pipewired --install     add Pipewired to the application menu (in ~/.local/share)
#   ./pipewired --uninstall   remove the menu entry, icon and unpacked cache again
# (Release downloads are named Pipewired-<version>-linux-any.run; any name works.)
#
# The app (an Electron .asar archive) is appended to this script; it is unpacked once into
# ~/.cache/pipewired and run from there. Built by build/package.js from build/run-header.sh
# followed by build/pipewired.sh (which finds Electron and starts the app).
set -e

version=@VERSION@
id=@ID@
offset=@OFFSET@
self=$(readlink -f "$0")
cache="${XDG_CACHE_HOME:-$HOME/.cache}/pipewired"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
desktop_file="$data/applications/pipewired.desktop"
icon_file="$data/icons/hicolor/256x256/apps/pipewired.png"

case "${1:-}" in
  --install)
    mkdir -p "$(dirname "$desktop_file")" "$(dirname "$icon_file")"
    base64 -d > "$icon_file" <<'ICON'
@ICON@
ICON
    cat > "$desktop_file" <<EOF
@DESKTOP@
EOF
    command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$data/applications" || true
    command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t "$data/icons/hicolor" || true
    echo "Added Pipewired to the application menu ($desktop_file)."
    echo "It runs $self — run --install again if you move that file."
    exit 0
    ;;
  --uninstall)
    rm -f "$desktop_file" "$icon_file"
    rm -rf "$cache"
    echo "Removed the menu entry, icon and $cache. Your PipeWire config and backups are untouched."
    exit 0
    ;;
esac

app="$cache/pipewired-$version-$id.asar"
if [ ! -f "$app" ]; then
  mkdir -p "$cache"
  rm -f "$cache"/pipewired-*.asar # older versions
  if ! tail -c +"$offset" "$self" > "$app.part.$$"; then
    rm -f "$app.part.$$"
    echo "pipewired: could not unpack the app into $cache" >&2
    exit 1
  fi
  mv -f "$app.part.$$" "$app"
fi
PIPEWIRED_APP=$app

# ---- build/pipewired.sh follows ----
