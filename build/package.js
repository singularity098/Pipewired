#!/usr/bin/env node
'use strict';
/*
 * Builds release packages into dist/.
 *
 * The app itself is an app.asar (~100 KB) run by the system's Electron, so every package is
 * architecture-independent ("any") except the AppImage, whose runtime is a native binary.
 *
 * File names always follow <App>-<version>-<platform>-<architecture>.<ext>, e.g.
 *   Pipewired-0.1.0-linux-any.tar.gz
 *   Pipewired-0.1.0-linux-x86_64.AppImage
 *
 * Usage: node build/package.js [format ...]
 *   formats: tar.gz zip deb rpm pacman appimage   (default: all)
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const APP = pkg.productName; // Pipewired
const BIN = APP.toLowerCase(); // pipewired
const VERSION = pkg.version;
const PLATFORM = 'linux';
const DIST = path.join(ROOT, 'dist');
const WORK = path.join(DIST, '.work');
const CACHE = path.join(__dirname, '.cache');
const SUMMARY = 'Friendly configurator for PipeWire and WirePlumber';
const DESCRIPTION =
  'Pipewired makes PipeWire easy: change the sample rate or buffer size, apply common fixes\n' +
  'for pops and crackles, and edit config files safely. Every change is shown before it is\n' +
  'applied, and a backup is taken first so it can be rolled back.';
const MAINTAINER = 'Pipewired contributors <pipewired@users.noreply.github.com>';

const ALL_FORMATS = ['tar.gz', 'zip', 'deb', 'rpm', 'pacman', 'appimage'];
const APPIMAGE_ARCHES = ['x86_64', 'aarch64'];

/** <App>-<version>-<platform>-<arch>.<ext> */
function artifactName(arch, ext) {
  return `${APP}-${VERSION}-${PLATFORM}-${arch}.${ext}`;
}

function log(...a) {
  console.log('  ', ...a);
}
function have(cmd) {
  return spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
}
function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], ...opts });
}
function rm(p) {
  fs.rmSync(p, { recursive: true, force: true });
}
function mkdirp(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}
function copy(src, dst, mode) {
  mkdirp(path.dirname(dst));
  fs.copyFileSync(src, dst);
  if (mode) fs.chmodSync(dst, mode);
}
function dirSize(p) {
  const st = fs.lstatSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((n, e) => n + dirSize(path.join(p, e)), 0);
}

/* ---------- app.asar ---------- */

async function buildAsar() {
  const stage = path.join(WORK, 'app');
  rm(stage);
  mkdirp(stage);
  const slim = {
    name: pkg.name,
    productName: pkg.productName,
    version: pkg.version,
    description: pkg.description,
    main: pkg.main,
    license: pkg.license,
    homepage: pkg.homepage,
  };
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(slim, null, 2));
  fs.cpSync(path.join(ROOT, 'src'), path.join(stage, 'src'), { recursive: true });
  const asar = await import('@electron/asar');
  const out = path.join(WORK, 'app.asar');
  await asar.createPackage(stage, out);
  log(`app.asar ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
  return out;
}

/** Lay out the standard FHS tree (usr/bin, usr/lib/<bin>, usr/share/...) under `root`. */
function installTree(root, asar) {
  copy(path.join(__dirname, 'pipewired.sh'), path.join(root, 'usr/bin', BIN), 0o755);
  copy(asar, path.join(root, 'usr/lib', BIN, 'app.asar'), 0o644);
  copy(path.join(__dirname, 'pipewired.desktop'), path.join(root, 'usr/share/applications', `${BIN}.desktop`), 0o644);
  copy(path.join(ROOT, 'src/renderer/assets/icon.svg'), path.join(root, 'usr/share/icons/hicolor/scalable/apps', `${BIN}.svg`), 0o644);
  for (const f of fs.readdirSync(path.join(__dirname, 'icons'))) {
    const size = f.replace('.png', '');
    copy(path.join(__dirname, 'icons', f), path.join(root, `usr/share/icons/hicolor/${size}/apps`, `${BIN}.png`), 0o644);
  }
  copy(path.join(ROOT, 'README.md'), path.join(root, 'usr/share/doc', BIN, 'README.md'), 0o644);
}

/* ---------- portable archives ---------- */

function portableDir(asar) {
  const name = `${APP}-${VERSION}-${PLATFORM}-any`;
  const dir = path.join(WORK, 'portable', name);
  rm(path.dirname(dir));
  mkdirp(dir);
  copy(path.join(__dirname, 'pipewired.sh'), path.join(dir, BIN), 0o755);
  copy(asar, path.join(dir, 'resources', 'app.asar'), 0o644);
  copy(path.join(__dirname, 'pipewired.desktop'), path.join(dir, `${BIN}.desktop`), 0o644);
  copy(path.join(__dirname, 'icons', '256x256.png'), path.join(dir, `${BIN}.png`), 0o644);
  copy(path.join(__dirname, 'install.sh'), path.join(dir, 'install.sh'), 0o755);
  copy(path.join(ROOT, 'README.md'), path.join(dir, 'README.md'), 0o644);
  return { dir, name };
}

function buildTarGz(asar) {
  const { dir, name } = portableDir(asar);
  const out = path.join(DIST, artifactName('any', 'tar.gz'));
  run('tar', ['--owner=0', '--group=0', '--numeric-owner', '-czf', out, '-C', path.dirname(dir), name]);
  return out;
}

function buildZip(asar) {
  if (!have('zip')) return skip('zip', 'zip');
  const { dir, name } = portableDir(asar);
  const out = path.join(DIST, artifactName('any', 'zip'));
  rm(out);
  run('zip', ['-qr9X', out, name], { cwd: path.dirname(dir) });
  return out;
}

/* ---------- distro packages ---------- */

function buildDeb(asar) {
  if (!have('dpkg-deb')) return skip('deb', 'dpkg-deb');
  const root = path.join(WORK, 'deb');
  rm(root);
  installTree(root, asar);
  const kb = Math.ceil(dirSize(root) / 1024);
  mkdirp(path.join(root, 'DEBIAN'));
  fs.writeFileSync(
    path.join(root, 'DEBIAN', 'control'),
    [
      `Package: ${BIN}`,
      `Version: ${VERSION}`,
      'Section: sound',
      'Priority: optional',
      'Architecture: all',
      'Depends: pipewire',
      'Recommends: electron, wireplumber',
      `Installed-Size: ${kb}`,
      `Maintainer: ${MAINTAINER}`,
      `Homepage: ${pkg.homepage}`,
      `Description: ${SUMMARY}`,
      ...DESCRIPTION.split('\n').map((l) => ` ${l}`),
      '',
    ].join('\n'),
  );
  const out = path.join(DIST, artifactName('any', 'deb'));
  run('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', root, out], { stdio: ['ignore', 'ignore', 'inherit'] });
  return out;
}

function buildRpm(asar) {
  if (!have('rpmbuild')) return skip('rpm', 'rpmbuild');
  const top = path.join(WORK, 'rpm');
  rm(top);
  const tree = path.join(top, 'tree');
  installTree(tree, asar);
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push('/' + path.relative(tree, p));
    }
  };
  walk(tree);
  const spec = `Name: ${BIN}
Version: ${VERSION}
Release: 1
Summary: ${SUMMARY}
License: ${pkg.license}
URL: ${pkg.homepage}
BuildArch: noarch
Requires: pipewire
Recommends: electron
Recommends: wireplumber
AutoReqProv: no

%description
${DESCRIPTION}

%install
mkdir -p %{buildroot}
cp -a ${tree}/. %{buildroot}/

%files
%dir /usr/lib/${BIN}
%dir /usr/share/doc/${BIN}
${files.join('\n')}
`;
  mkdirp(path.join(top, 'SPECS'));
  const specPath = path.join(top, 'SPECS', `${BIN}.spec`);
  fs.writeFileSync(specPath, spec);
  run(
    'rpmbuild',
    ['-bb', '--quiet', '--define', `_topdir ${top}`, '--define', '__os_install_post %{nil}', '--define', '_build_id_links none', specPath],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const built = path.join(top, 'RPMS', 'noarch', `${BIN}-${VERSION}-1.noarch.rpm`);
  const out = path.join(DIST, artifactName('any', 'rpm'));
  fs.renameSync(built, out);
  return out;
}

function buildPacman(asar) {
  if (!have('zstd')) return skip('pacman', 'zstd');
  const root = path.join(WORK, 'pacman');
  rm(root);
  installTree(root, asar);
  const info = [
    `pkgname = ${BIN}`,
    `pkgbase = ${BIN}`,
    `pkgver = ${VERSION}-1`,
    `pkgdesc = ${SUMMARY}`,
    `url = ${pkg.homepage}`,
    `builddate = ${Math.floor(Date.now() / 1000)}`,
    `packager = ${MAINTAINER}`,
    `size = ${dirSize(root)}`,
    'arch = any',
    `license = ${pkg.license}`,
    'depend = electron',
    'depend = pipewire',
    'optdepend = wireplumber: Bluetooth options and fixes',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(root, '.PKGINFO'), info);
  const out = path.join(DIST, artifactName('any', 'pkg.tar.zst'));
  run('tar', ['--owner=0', '--group=0', '--numeric-owner', '--zstd', '-cf', out, '-C', root, '.PKGINFO', 'usr']);
  return out;
}

/* ---------- AppImage ---------- */

function fetchRuntime(arch) {
  const p = path.join(CACHE, `runtime-${arch}`);
  if (fs.existsSync(p) && fs.statSync(p).size > 100000) return p;
  if (!have('curl')) return null;
  mkdirp(CACHE);
  const url = `https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-${arch}`;
  log(`downloading AppImage runtime for ${arch}`);
  const r = spawnSync('curl', ['-fsSL', '--retry', '3', '-o', p, url], { stdio: 'inherit' });
  return r.status === 0 ? p : null;
}

function buildAppImages(asar) {
  if (!have('mksquashfs')) return skip('appimage', 'mksquashfs');
  const outs = [];
  const appdir = path.join(WORK, 'AppDir');
  rm(appdir);
  installTree(appdir, asar);
  copy(path.join(__dirname, 'pipewired.sh'), path.join(appdir, 'AppRun'), 0o755);
  copy(path.join(__dirname, 'pipewired.desktop'), path.join(appdir, `${BIN}.desktop`), 0o644);
  copy(path.join(__dirname, 'icons', '256x256.png'), path.join(appdir, `${BIN}.png`), 0o644);
  fs.symlinkSync(`${BIN}.png`, path.join(appdir, '.DirIcon'));
  const sqfs = path.join(WORK, 'appimage.squashfs');
  rm(sqfs);
  run('mksquashfs', [appdir, sqfs, '-root-owned', '-noappend', '-comp', 'zstd', '-quiet', '-no-progress'], { stdio: ['ignore', 'ignore', 'inherit'] });
  for (const arch of APPIMAGE_ARCHES) {
    const runtime = fetchRuntime(arch);
    if (!runtime) {
      skip(`appimage (${arch})`, 'AppImage runtime download');
      continue;
    }
    const out = path.join(DIST, artifactName(arch, 'AppImage'));
    fs.writeFileSync(out, Buffer.concat([fs.readFileSync(runtime), fs.readFileSync(sqfs)]));
    fs.chmodSync(out, 0o755);
    outs.push(out);
  }
  return outs;
}

/* ---------- main ---------- */

function skip(fmt, tool) {
  console.warn(`   ! skipping ${fmt}: ${tool} not available`);
  return null;
}

async function main() {
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ALL_FORMATS;
  for (const w of wanted) if (!ALL_FORMATS.includes(w)) throw new Error(`Unknown format ${w}. Known: ${ALL_FORMATS.join(', ')}`);
  console.log(`Building ${APP} ${VERSION}`);
  mkdirp(DIST);
  rm(WORK);
  mkdirp(WORK);
  const asar = await buildAsar();
  const builders = { 'tar.gz': buildTarGz, zip: buildZip, deb: buildDeb, rpm: buildRpm, pacman: buildPacman, appimage: buildAppImages };
  const outputs = [];
  for (const f of wanted) {
    const r = builders[f](asar);
    for (const o of [].concat(r || [])) outputs.push(o);
  }
  rm(WORK);

  const sums = outputs.map((o) => `${crypto.createHash('sha256').update(fs.readFileSync(o)).digest('hex')}  ${path.basename(o)}`);
  if (outputs.length) fs.writeFileSync(path.join(DIST, `${APP}-${VERSION}-SHA256SUMS.txt`), sums.join('\n') + '\n');

  console.log('\nArtifacts:');
  for (const o of outputs) console.log(`   ${path.basename(o).padEnd(44)} ${(fs.statSync(o).size / 1024).toFixed(0).padStart(6)} KB`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
