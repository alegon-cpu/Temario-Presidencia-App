const { contextBridge, ipcRenderer } = require('electron');
const call = async (ch, ...a) => { const r = await ipcRenderer.invoke(ch, ...a); if (!r.ok) throw new Error(r.error); return r.v; };
const on = ch => cb => ipcRenderer.on(ch, (e, d) => cb(d));
contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  version: () => call('app:version'),
  quit: () => call('app:quit'),
  fromArchive: () => call('app:fromArchive'),
  // Actualizaciones
  updateCheck: () => call('update:check'),
  updatePrepare: u => call('update:prepare', u),
  updateInstall: u => call('update:install', u),
  updatePage: () => call('update:page'),
  onUpdateProgress: on('update:progress'),
  // Ventanas, menús y sistema
  appMenu: (x, y) => call('menu:app', { x, y }),
  zoom: f => call('win:zoom', f),
  fullscreen: () => call('win:fullscreen'),
  sysGet: () => call('sys:get'),
  sysSet: o => call('sys:set', o),
  notify: o => call('sys:notify', o),
  status: o => call('sys:status', o),
  onNav: on('nav'), onMenu: on('menu'), onCtx: on('ctx'), onLibOpen: on('lib:open'), onFlush: on('app:flush'),
  // Libreta
  openLib: top => call('lib:open', top),
  libTop: top => call('lib:top', top),
  // Datos en la carpeta de Documentos
  dataLoad: () => call('data:load'),
  dataSave: t => call('data:save', t),
  dataSaveSync: t => ipcRenderer.sendSync('data:saveSync', t),
  libSave: t => call('lib:save', t),
  libSaveSync: t => ipcRenderer.sendSync('lib:saveSync', t),
  dataReveal: () => call('data:reveal'),
  dataChoose: () => call('data:choose'),
  // Archivos
  exportDoc: (fmt, doc) => call('export:doc', fmt, doc),
  exportHtml: o => call('export:html', o),
  showFile: f => call('file:show', f),
  backupSave: json => call('backup:save', json),
  backupOpen: () => call('backup:open'),
  // Cuenta y progreso en GitHub
  cloudStatus: () => call('cloud:status'),
  cloudSetUser: n => call('cloud:setUser', n),
  cloudSetOpts: o => call('cloud:setOpts', o),
  cloudLink: o => call('cloud:link', o),
  cloudUnlock: pw => call('cloud:unlock', pw),
  cloudLock: () => call('cloud:lock'),
  cloudUnlink: () => call('cloud:unlink'),
  cloudUpload: json => call('cloud:upload', json),
  cloudDownload: n => call('cloud:download', n),
  cloudList: () => call('cloud:list'),
  cloudTokenPage: () => call('cloud:tokenPage'),
  testExport: (fmt, doc) => call('test:export', fmt, doc),
  testExportHtml: o => call('test:exportHtml', o)
});
