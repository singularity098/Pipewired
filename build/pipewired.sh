#!/bin/sh
# Pipewired launcher: runs the app with the system's Electron.
#
# Electron is searched in this order:
#   $PIPEWIRED_ELECTRON, `electron` on PATH, versioned `electronNN` on PATH (newest first),
#   then common install locations.
set -e

self=$(readlink -f "$0" 2>/dev/null || echo "$0")
here=$(dirname "$self")

app=""
for c in \
    "${PIPEWIRED_APP:-}" \
    "$here/resources/app.asar" \
    "${APPDIR:+$APPDIR/usr/lib/pipewired/app.asar}" \
    "$here/../lib/pipewired/app.asar" \
    "$here/../share/pipewired/app.asar" \
    /usr/lib/pipewired/app.asar \
    /usr/local/lib/pipewired/app.asar; do
    if [ -n "$c" ] && [ -e "$c" ]; then app="$c"; break; fi
done

if [ -z "$app" ]; then
    cat >&2 <<EOF
pipewired: could not find app.asar next to $self

This file is only the launcher; the app itself is resources/app.asar from the same archive.
Either keep the extracted folder together and run ./pipewired from it, or run ./install.sh
from it to install Pipewired properly. For a single self-contained file, use the AppImage.
EOF
    exit 1
fi

find_electron() {
    if [ -n "${PIPEWIRED_ELECTRON:-}" ]; then echo "$PIPEWIRED_ELECTRON"; return 0; fi
    if command -v electron >/dev/null 2>&1; then command -v electron; return 0; fi
    # Versioned packages (e.g. Arch's electron33). Pick the newest.
    newest=$(
        IFS=:
        for d in $PATH; do
            for e in "$d"/electron[0-9]*; do [ -x "$e" ] && basename "$e"; done
        done 2>/dev/null | sort -V -r | head -n 1
    )
    if [ -n "$newest" ]; then command -v "$newest"; return 0; fi
    for e in /usr/lib/electron/electron /usr/lib64/electron/electron /opt/electron/electron \
             /usr/lib/electron[0-9]*/electron /usr/lib/node_modules/electron/dist/electron; do
        if [ -x "$e" ]; then echo "$e"; return 0; fi
    done
    return 1
}

if ! electron=$(find_electron); then
    msg="Pipewired needs Electron, but it isn't installed.

Install it with your package manager, for example:
  Arch:          sudo pacman -S electron
  Alpine:        sudo apk add electron
  Fedora/Ubuntu: sudo npm install -g electron
or point PIPEWIRED_ELECTRON at an Electron binary."
    echo "$msg" >&2
    if [ ! -t 2 ]; then
        if command -v zenity >/dev/null 2>&1; then zenity --error --title=Pipewired --text="$msg" 2>/dev/null || true
        elif command -v kdialog >/dev/null 2>&1; then kdialog --title Pipewired --error "$msg" 2>/dev/null || true
        elif command -v notify-send >/dev/null 2>&1; then notify-send Pipewired "$msg" || true
        fi
    fi
    exit 1
fi

# Native Wayland when available (older Electron ignores the flag).
exec "$electron" --ozone-platform-hint=auto "$app" "$@"
