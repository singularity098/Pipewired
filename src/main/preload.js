'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Handlers reply { value } or { error } so the UI gets clean error messages.
const call = (channel) => async (...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r && r.error) throw new Error(r.error);
  return r ? r.value : undefined;
};

contextBridge.exposeInMainWorld('pipewired', {
  getState: call('state:get'),
  getStatus: call('system:status'),
  restart: call('system:restart'),
  planChanges: call('plan:changes'),
  planFileEdit: call('plan:fileEdit'),
  planFileDelete: call('plan:fileDelete'),
  planRestore: call('plan:restore'),
  applyPlan: call('plan:apply'),
  listFiles: call('files:list'),
  readFile: call('files:read'),
  validate: call('files:validate'),
  listBackups: call('backups:list'),
  createBackup: call('backups:create'),
  deleteBackup: call('backups:delete'),
  openPath: call('shell:openPath'),
  appInfo: call('app:info'),
  update: call('update:shown'),
  updateSet: call('update:set'),
  updateCheck: call('update:check'),
  updateDismiss: call('update:dismiss'),
  updateOpen: call('update:open'),
  onUpdate: (cb) => ipcRenderer.on('update:changed', (_e, shown) => cb(shown)),
});
