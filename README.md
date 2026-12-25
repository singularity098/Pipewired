<p align="center">
  <img src="branding/logo.svg" alt="Pipewired – audio routing, made simple" width="560">
</p>

# Pipewired

A friendly, dark-themed app for configuring **PipeWire** and **WirePlumber** — made for people who
just want to change their sample rate or buffer size without learning how PipeWire's config files work.

- **Simple:** pick a sample rate, drag the buffer-size slider (latency in ms is shown live), press
  **Review & apply**. Pipewired writes the config and restarts PipeWire for you.
- **Shows every change first:** an itemized list (`Buffer size: 1024 → 256 samples`, which file,
  edited in place or new) plus the exact line diff, before anything is written.
- **Never mangles your files:** edits are format-preserving — comments, alignment and everything else
  in a file stay byte-for-byte the same. If you already set a value in your own file, Pipewired edits
  it there; if a value is only commented out (`#default.clock.rate = 48000`), it's uncommented in place.
  Otherwise Pipewired uses its own drop-in (`pipewire.conf.d/99-pipewired.conf`). System files under
  `/usr/share` and `/etc` are never touched. The one exception to staying inside
  `~/.config/pipewire` and `~/.config/wireplumber` is the HDMI keep-alive tweak, which adds its own
  `pipewired-*` unit files under `~/.config/systemd/user`.
- **Backups and rollback:** every apply snapshots `~/.config/pipewire` and `~/.config/wireplumber`
  first. Restore any snapshot from the Backups page (or hit **Undo** right after applying) —
  restores are reviewed the same way.
- **Tweaks & fixes:** one-click fixes for popping when sound starts (no device suspend), crackling
  (ALSA headroom), HDMI/DisplayPort receivers and TVs cutting off the first sound (keep-alive
  service), and Bluetooth headset behaviour (WirePlumber 0.5+).
- **Config file editor:** browse all PipeWire/WirePlumber config files, view system files, and edit
  your own with syntax highlighting and live syntax checking.

## Install

No GitHub account needed: take the files from the
[latest release](https://github.com/singularity098/pipewired/releases/latest), or from the
[development build](https://github.com/singularity098/pipewired/releases/tag/dev) (the newest code,
less tested). About (click the version in the sidebar) shows the version and build. Once a day
Pipewired looks whether there's a newer build and shows a notice that opens its release page; turn
that off, include development builds or check at once with Check Now in About. It never downloads or installs anything, and sends
nothing about you.

Two downloads are a single file you just `chmod +x` and run:

- **`Pipewired-<ver>-linux-any`** (zip, ≈350 KB) — holds one file, `pipewired`, which needs
  nothing next to it and uses your system's Electron. `chmod +x pipewired` (zips drop the
  executable bit) and run `./pipewired`; `./pipewired --install` adds it to your application menu
  (`--uninstall` removes it again). It unpacks the app into `~/.cache/pipewired` on first start.
  Release pages carry the same file as `Pipewired-<ver>-linux-any.run`.
- **The AppImage** — Electron built in, so nothing else to install (but a much bigger download).

All other packages use your system's **Electron** instead of bundling one, so the download is tiny
(≈100 KB of app plus packaging). Install Electron with your package manager (`pacman -S electron`,
`apk add electron`, or `npm install -g electron` where your distro doesn't package it).

Release files are named `<App>-<version>-<platform>-<architecture>.<ext>`:

| File | For |
|---|---|
| `Pipewired-<ver>-linux-any` (zip → `pipewired`) / `.run` | Any distro, single file, uses the system's Electron (`--install` adds a menu entry) |
| `Pipewired-<ver>-linux-any.pkg.tar.zst` | Arch, Manjaro, EndeavourOS (`sudo pacman -U …`) |
| `Pipewired-<ver>-linux-any.deb` | Debian, Ubuntu, Mint (`sudo apt install ./…`) |
| `Pipewired-<ver>-linux-any.rpm` | Fedora, openSUSE (`sudo dnf install ./…`) |
| `Pipewired-<ver>-linux-x86_64.AppImage` / `-aarch64.AppImage` | Any distro, single file, Electron included |

The app is architecture-independent (`any`); only the AppImage (native runtime + bundled Electron)
is architecture-specific.

Outside the AppImage, the program is started with `pipewired`. It finds Electron via `$PIPEWIRED_ELECTRON`, `electron` on
your `PATH`, versioned binaries such as `electron33`, or common install locations.

## Development

```sh
npm install      # dev Electron + asar packer
npm start        # run the app
npm test         # unit tests
npm run dist     # build packages into dist/ (needs dpkg-deb, rpmbuild, zstd, mksquashfs, unzip, curl)
```

`npm run dist -- deb appimage` builds only the listed formats. Missing tools skip their format.

## Where things live

| What | Where |
|---|---|
| Your PipeWire config | `~/.config/pipewire/` |
| Your WirePlumber config | `~/.config/wireplumber/` |
| Pipewired's settings drop-ins | `…/pipewire.conf.d/99-pipewired.conf`, `…/wireplumber.conf.d/99-pipewired.conf` |
| Tweak files | `~/.config/wireplumber/wireplumber.conf.d/90-pipewired-*.conf` |
| HDMI keep-alive service | `~/.config/systemd/user/pipewired-hdmi-keepalive.service`, started via `…/systemd/user/pipewire.service.d/pipewired-hdmi-keepalive.conf` |
| Backups | `~/.local/share/pipewired/backups/` |

## License

[MIT](LICENSE).

<p align="center">
  <sub>Pipewired is free software by</sub><br><br>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/lunar-magma/lunar-magma-dark.svg">
    <img src="docs/lunar-magma/lunar-magma-light.svg" alt="Lunar Magma" width="200">
  </picture>
</p>
