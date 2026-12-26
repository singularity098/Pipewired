'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, dialog, ipcMain, shell, nativeTheme, Menu, net } = require('electron');

const config = require('./config');
const planner = require('./planner');
const backups = require('./backups');
const system = require('./system');
const spa = require('./spa-json');
const updateCheck = require('./update');
const pkg = require('../../package.json');

app.setName('Pipewired');
nativeTheme.themeSource = 'dark';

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

  // The UI objects to closing while there are unsaved changes. Electron shows nothing by itself then
  // and just keeps the window open, so ask here.
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: 'Close without saving your changes?',
      detail: 'You have changes that have not been applied. They will be lost.',
      buttons: ['Discard and close', 'Keep editing'],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) e.preventDefault(); // i.e. let it close
  });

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
  const text = config.readContent(p);
  if (text === null) throw new Error('File could not be read');
  if (Buffer.isBuffer(text)) throw new Error("This file isn't UTF-8 text, so it can't be shown here.");
  return text;
});
handle('files:validate', (text) => spa.validate(text));
handle('backups:list', () => backups.list());
handle('backups:create', (label) => backups.create(label || 'Manual snapshot', { auto: false }));
handle('backups:delete', (id) => backups.remove(id));
handle('shell:openPath', async (p) => {
  const P = config.paths();
  const abs = path.resolve(p);
  const own = [P.dataDir, ...Object.values(P.apps).map((a) => a.user)];
  if (own.some((a) => abs === a || abs.startsWith(a + path.sep))) fs.mkdirSync(abs, { recursive: true });
  else if (!config.isSystemConfigPath(abs)) throw new Error('Not allowed');
  const err = await shell.openPath(abs);
  if (err) throw new Error(err);
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

// A second start only brings the first one's window to the front.
if (app.requestSingleInstanceLock()) {
  app.whenReady().then(() => {
    startUpdates();
    createWindow();
  });
} else {
  app.quit();
}
app.on('window-all-closed', () => app.quit());
