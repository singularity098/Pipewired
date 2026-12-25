'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, shell, nativeTheme, Menu, net } = require('electron');

const config = require('./config');
const planner = require('./planner');
const backups = require('./backups');
const system = require('./system');
const spa = require('./spa-json');
const updateCheck = require('./update');
const pkg = require('../../package.json');

app.setName('Pipewired');
nativeTheme.themeSource = 'dark';

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let updates = null;
const own = updateCheck.ownBuild(pkg);

// The choices and last answers live in update.json in Pipewired's own data folder.
function startUpdates() {
  const file = path.join(config.paths().dataDir, 'update.json');
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch (e) {
    /* none yet */
  }
  updates = updateCheck.create({
    state,
    own,
    version: pkg.version,
    fetch: (url, options) => net.fetch(url, options),
    save: () => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(state));
      } catch (e) {
        /* the choices then last this run only */
      }
    },
    changed: () => win && !win.isDestroyed() && win.webContents.send('update:changed', updates.shown()),
  });
  updates.check();
  setInterval(() => updates.check(), 60 * 60 * 1000);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 880,
    minHeight: 600,
    title: 'Pipewired',
    backgroundColor: '#0d0f14',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Never navigate away or open new windows from the UI.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { value: await fn(...args) };
    } catch (err) {
      return { error: err && err.message ? err.message : String(err) };
    }
  });
}

handle('app:info', () => ({
  version: pkg.version,
  versionLine: updateCheck.versionLine(pkg.version, own),
  electron: process.versions.electron,
  paths: config.paths(),
}));
handle('update:shown', () => updates.shown());
handle('update:set', (key, on) => { updates.set(key, on); });
handle('update:check', () => { updates.checkNow(); });
handle('update:dismiss', () => updates.dismiss());
handle('update:open', () => shell.openExternal(updates.page()));
handle('state:get', () => planner.getState());
handle('system:status', () => system.status());
handle('system:restart', () => system.restart());
handle('plan:changes', (changes) => planner.planChanges(changes));
handle('plan:fileEdit', (p, text) => planner.planFileEdit(p, text));
handle('plan:fileDelete', (p) => planner.planFileDelete(p));
handle('plan:restore', (id) => planner.planRestore(id));
handle('plan:apply', (token) => planner.applyPlan(token));
handle('files:list', () => config.listAllFiles());
handle('files:read', (p) => {
  if (!config.isKnownConfigPath(p)) throw new Error('Not a PipeWire config file');
  const text = config.readText(p);
  if (text === null) throw new Error('File could not be read');
  return text;
});
handle('files:validate', (text) => spa.validate(text));
handle('backups:list', () => backups.list());
handle('backups:create', (label) => backups.create(label || 'Manual snapshot', { auto: false }));
handle('backups:delete', (id) => backups.remove(id));
handle('shell:openPath', async (p) => {
  const P = config.paths();
  const allowed = [P.dataDir, ...Object.values(P.apps).map((a) => a.user)];
  if (!allowed.some((a) => path.resolve(p) === a || path.resolve(p).startsWith(a + path.sep))) {
    throw new Error('Not allowed');
  }
  require('fs').mkdirSync(p, { recursive: true });
  const err = await shell.openPath(p);
  if (err) throw new Error(err);
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  startUpdates();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
