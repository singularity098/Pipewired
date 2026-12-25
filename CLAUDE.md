# CLAUDE.md

## Git workflow
- **Commit and push directly to `main`.** Don't create feature branches or open pull requests unless the owner asks for one.
- Claude Code setups (the web version especially) may create their own working branch for the session. Even then, don't use that branch: commit on `main` and push `main`
  (`git push origin HEAD:main`). Don't push the session branch.
- This is a solo project: branches and PRs add very little here and create unwanted overhead.

## Project overview
Pipewired is a dark-themed Electron GUI for configuring PipeWire and WirePlumber, aimed at
users who barely know how PipeWire works. Electron is **not bundled**: packages depend on the
system's Electron, so the shipped app is a tiny `app.asar` plus a launcher script.

- `src/main/` — Electron main process (CommonJS, Node only, no runtime npm dependencies)
  - `spa-json.js` — format-preserving parser/editor for PipeWire's SPA-JSON config syntax.
    Edits must never reformat or drop comments in the rest of a file.
  - `config.js` — locates config files (system + user, main + `*.conf.d` drop-ins) and
    resolves effective values in PipeWire's override order.
  - `settings.js` — the user-facing settings and tweaks catalogue.
  - `planner.js` — turns requested changes into an itemized plan of file writes; nothing is
    written without a plan the user reviewed.
  - `backups.js` — snapshots of `~/.config/pipewire` and `~/.config/wireplumber`; every apply
    snapshots first, restores go through the same plan/apply path.
  - `system.js` — talks to `pw-metadata`, `pw-dump`, `systemctl --user`.
- `src/renderer/` — UI, vanilla ES modules + CSS, no build step.
- `build/package.js` — produces release packages into `dist/`. The AppImage alone bundles Electron
  (version from package-lock.json); everything else uses the system Electron.
  - The `.run` (`Pipewired-<ver>-linux-any.run`) is the owner's preferred single-file build, same
    design as Fretbored's: `build/run-header.sh` + `build/pipewired.sh` with `app.asar` appended.
    The header handles `--install`/`--uninstall` (menu entry + icon in `~/.local/share`), unpacks the
    payload once to `~/.cache/pipewired/pipewired-<ver>-<hash>.asar` (`tail -c +offset`; the offset is
    zero-padded so filling it in doesn't move the payload) and sets `PIPEWIRED_APP`; pipewired.sh then
    finds Electron. The script must end in `exit` before the payload. No sidecar files.
    CI uploads it like Fretbored: a zipped artifact `Pipewired-<ver>-linux-any` containing just
    `pipewired`; releases keep the `.run` name. The old tar.gz (launcher + `resources/app.asar`
    sidecar, install.sh) was removed at the owner's request — don't bring back a sidecar layout.

## Rules
- Only ever write inside the user's config dirs (`$XDG_CONFIG_HOME/pipewire`,
  `$XDG_CONFIG_HOME/wireplumber`) and Pipewired's data dir. System files are read-only.
  - One exception, approved by the owner: tweaks may write systemd user units, but only files named
    `pipewired-*` directly in `$XDG_CONFIG_HOME/systemd/user` or in its `pipewire.service.d/`
    (`config.isManagedSystemdPath`). Used by the HDMI keep-alive tweak (a `pw-cat` silent stream
    pulled in by a `Wants=` drop-in on pipewire.service, so no `systemctl enable` is needed).
    These files go through the same plan/apply path and are included in backups.
    The file editor still only edits PipeWire/WirePlumber config.
- Package filenames must follow `<App>-<version>-<platform>-<architecture>.<ext>`, e.g.
  `Pipewired-0.1.0-linux-any.run`, `Pipewired-0.1.0-linux-x86_64.AppImage`. This applies to
  every archive and package type (zip, tar.gz, deb, rpm, pkg.tar.zst, AppImage, apk, ...).
  Arch-independent packages use `any`.
- The executable is the lowercase app name: `pipewired`.
- Keep compatibility with older system Electron versions (no APIs newer than Electron ~25).

## Commands
- `npm test` — unit tests (node:test).
- `npm start` — run with the dev Electron from devDependencies.
- `npm run dist` — build all packages into `dist/` (needs `mksquashfs` + `unzip` + `curl` (AppImage downloads Electron), `rpmbuild`, `zstd`,
  `dpkg-deb` for the respective formats; missing tools skip that format with a warning).

## Versions, builds and updates

(owner, 2026-12-23) The version is in `package.json`, the build is the `release.yml` run number
(never rename the file: that restarts the count), the channel release, dev or local (`APP_BUILD` /
`APP_CHANNEL`, written into the packaged `package.json` by `build/package.js`; `npm start` is a
local build). CI publishes a passing main to the rolling `dev` pre-release and a `v<version>` tag as
a release (`.github/scripts/publish-release.sh`). `src/main/update.js` has the version line and the
daily update check (off by default in local builds; choices in `update.json` in the data dir): it
only notifies and links, never downloads or installs. Keep Actions artifact names (Yoink follows
them). Never create a version tag or release without asking.

(owner, 2026-12-25) Everything about the update check (on/off, Releases/Dev builds, Check Now
with its answer, Get it) is in the About dialog, not in the settings, in every one of the owner's
desktop apps. Check Now checks at once, whatever the daily limit and the on/off say.

## Lunar Magma, About and the license

- Lunar Magma is the name the owner publishes this software under (owner, 2026-12-21). The About dialog (`src/renderer/about.js`, opened by clicking the version at the bottom of the sidebar) shows its logo; the README uses `docs/lunar-magma/`.
- Pipewired is MIT; packages ship `LICENSE`.
