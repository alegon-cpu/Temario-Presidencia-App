const { contextBridge, ipcRenderer } = require('electron');
const call = async (ch, ...a) => { const r = await ipcRenderer.invoke(ch, ...a); if (!r.ok) throw new Error(r.error); return r.v; };
contextBridge.exposeInMainWorld('api', {
  version: () => call('app:version'),
  fromArchive: () => call('app:fromArchive'),
  updateCheck: () => call('update:check'),
  updatePrepare: u => call('update:prepare', u),
  updateInstall: u => call('update:install', u),
  updatePage: () => call('update:page'),
  openLib: top => call('lib:open', top),
  libTop: top => call('lib:top', top),
  backupSave: json => call('backup:save', json),
  backupOpen: () => call('backup:open'),
  onUpdateProgress: cb => ipcRenderer.on('update:progress', (e, d) => cb(d))
});
