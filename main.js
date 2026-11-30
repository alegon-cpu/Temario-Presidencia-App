const { app, BrowserWindow, ipcMain, shell, Menu, nativeTheme, net, dialog, Tray, Notification, globalShortcut, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
// Se carga antes del modo instalador (que desactiva leer dentro del .asar)
const U = require('./updater-lib');
const AdmZip = require('adm-zip');

const VERSION = app.getVersion(); // sale de package.json: solo hay que cambiarla allí
const EXE_NAME = U.APP_NAME + '.exe';
const WORK_NAME = 'temario-presidencia-update';
const WIN = process.platform === 'win32';
let win = null, libWin = null, splash = null, tray = null, quitting = false;
app.setAppUserModelId('io.github.alegon-cpu.temario-presidencia');

// ---------- Modo instalador ----------
// Para actualizar, la app vieja abre la versión NUEVA (ya descomprimida en Temp) con --tp-install.
// Esa copia no abre ventanas: espera a que la vieja se cierre, copia sus archivos encima y vuelve a abrir el programa.
const ARG = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const INSTALLER = !!ARG('tp-install');
if (INSTALLER) {
  process.noAsar = true;
  app.disableHardwareAcceleration();
  try { app.setPath('userData', path.join(app.getPath('temp'), 'temario-presidencia-instalador')); } catch (e) {}
  runInstaller().catch(() => app.exit(1));
} else if (!app.requestSingleInstanceLock()) { app.exit(0); }

async function runInstaller() {
  const dst = ARG('tp-install'), src = ARG('tp-src') || path.dirname(process.execPath);
  const pid = parseInt(ARG('tp-pid') || '0', 10), log = ARG('tp-log'), relaunch = process.argv.includes('--tp-relaunch');
  const L = m => { if (log) try { fs.appendFileSync(log, new Date().toTimeString().slice(0, 8) + ' ' + m + '\r\n'); } catch (e) {} };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const alive = p => { if (!p) return false; try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  L('inicio (instalador ' + VERSION + '): ' + src + ' -> ' + dst);
  // Espera hasta 1 minuto a que la app vieja se cierre; si no, la cierra a la fuerza
  for (let i = 0; i < 120 && alive(pid); i++) await sleep(500);
  if (alive(pid)) { L('la app vieja no se cierra: se cierra a la fuerza'); try { process.kill(pid); } catch (e) {} await sleep(1500); }
  await sleep(800);
  const copyDir = (a, b) => {
    fs.mkdirSync(b, { recursive: true });
    for (const d of fs.readdirSync(a, { withFileTypes: true })) {
      const x = path.join(a, d.name), y = path.join(b, d.name);
      if (d.isDirectory()) copyDir(x, y); else fs.copyFileSync(x, y);
    }
  };
  const ps = cmd => require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 20000, stdio: 'ignore' });
  let ok = false, err = '';
  for (let t = 0; t < 25 && !ok; t++) {
    try { copyDir(src, dst); ok = true; }
    catch (e) {
      err = (e.code || '') + ' ' + e.message; L('reintento ' + (t + 1) + ': ' + err);
      // Algún proceso viejo del programa sigue usando los archivos: se cierra
      if (t === 4 && WIN) {
        try { ps(`Get-Process | Where-Object { $_.Id -ne ${process.pid} -and $_.Path -and $_.Path.StartsWith('${dst.replace(/'/g, "''")}\\', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force`); L('procesos viejos cerrados'); }
        catch (e2) { L('no se pudieron cerrar procesos viejos: ' + e2.message); }
      }
      await sleep(1500);
    }
  }
  L(ok ? 'copiado ok' : 'no se pudo copiar: ' + err);
  // Si se instaló con el instalador, Windows enseña la versión en «Aplicaciones instaladas»: se pone al día
  if (ok && WIN) {
    try { ps(`Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like '${U.APP_NAME}*' } | ForEach-Object { Set-ItemProperty $_.PSPath -Name DisplayVersion -Value '${VERSION}'; Set-ItemProperty $_.PSPath -Name DisplayName -Value '${U.APP_NAME} ${VERSION}' }`); L('versión apuntada en Windows'); }
    catch (e) { L('no se pudo apuntar la versión: ' + e.message); }
  }
  if (relaunch) {
    const exe = path.join(dst, EXE_NAME);
    if (!fs.existsSync(exe)) L('no existe ' + exe);
    // La abre el Explorador: así no depende de que este instalador siga vivo
    try {
      const c = require('child_process').spawn('explorer.exe', [exe], { cwd: dst, detached: true, stdio: 'ignore' });
      c.on('error', e => L('no se pudo abrir: ' + e.message));
      c.on('spawn', () => L('abriendo la app'));
      c.unref();
    } catch (e) { L('no se pudo abrir: ' + e.message); }
    // Plan B: Electron la vuelve a abrir al salir este instalador (si ya está abierta, la segunda copia se cierra sola)
    try { app.relaunch({ execPath: exe, args: [] }); L('plan B preparado'); } catch (e) { L('plan B: ' + e.message); }
    await sleep(4000);
  }
  L('instalador terminado');
  app.exit(0);
}

// ---------- Ajustes del programa (config.json en la carpeta de la app) ----------
let cfg = {};
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
function loadCfg() { try { cfg = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')) || {}; } catch (e) { cfg = {}; } cfg = Object.assign({ closeToTray: true, globalKeys: true, theme: 'system' }, cfg); }
function saveCfg() { try { fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2)); } catch (e) {} }
function boundsVisible(b) {
  const { screen } = require('electron');
  return !!b && screen.getAllDisplays().some(d => { const a = d.workArea; return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 60; });
}
const dark = () => nativeTheme.shouldUseDarkColors;
const bg = () => dark() ? '#141113' : '#ffffff';
const overlay = () => dark() ? { color: '#141113', symbolColor: '#f1ecee', height: 44 } : { color: '#ffffff', symbolColor: '#1c1416', height: 44 };
function paintWindows() {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || w === splash) continue;
    w.setBackgroundColor(bg());
    try { if (w === win) w.setTitleBarOverlay(overlay()); } catch (e) {}
  }
}
nativeTheme.on('updated', paintWindows);

const webPrefs = spell => ({ preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: !!spell });
const ICON = () => path.join(__dirname, 'icon.png');
// Los enlaces externos se abren en el navegador, nunca dentro de la app
function guard(w) {
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url); } });
  w.webContents.on('context-menu', (e, p) => contextMenu(w, p));
  w.webContents.setVisualZoomLevelLimits(1, 1);
}
const send = (ch, d, w = win) => { if (w && !w.isDestroyed()) w.webContents.send(ch, d); };
function showMain(hash) {
  if (!win || win.isDestroyed()) { openMain(); }
  else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  if (hash) send('nav', hash);
}

// ---------- Ventana de bienvenida y ventana principal ----------
const HIDDEN = process.argv.includes('--oculta');
function openSplash() {
  splash = new BrowserWindow({ width: 440, height: 280, frame: false, resizable: false, skipTaskbar: true, show: false, center: true,
    backgroundColor: '#7d1020', icon: ICON(), webPreferences: { sandbox: true, contextIsolation: true } });
  splash.loadFile(path.join(__dirname, 'splash.html'), { query: { v: VERSION } });
  splash.once('ready-to-show', () => { if (splash && !splash.isDestroyed()) splash.show(); });
  splash.on('closed', () => { splash = null; });
}
function openMain(hidden) {
  const b = cfg.bounds;
  win = new BrowserWindow(Object.assign({ width: 1440, height: 900 }, boundsVisible(b) ? b : {}, {
    minWidth: 900, minHeight: 600, title: U.APP_NAME, icon: ICON(), show: false, backgroundColor: bg(),
    titleBarStyle: 'hidden', titleBarOverlay: overlay(), webPreferences: webPrefs(true)
  }));
  guard(win);
  const t0 = Date.now();
  win.once('ready-to-show', () => {
    if (hidden) { if (splash) splash.close(); return; }
    setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      if (cfg.maximized !== false) win.maximize();
      win.show(); win.focus();
      if (splash && !splash.isDestroyed()) splash.close();
    }, Math.max(0, 1100 - (Date.now() - t0)));
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  const keepBounds = () => { if (!win || win.isDestroyed()) return; cfg.maximized = win.isMaximized(); if (!win.isMaximized() && !win.isMinimized()) cfg.bounds = win.getBounds(); saveCfg(); };
  win.on('resized', keepBounds); win.on('moved', keepBounds); win.on('maximize', keepBounds); win.on('unmaximize', keepBounds);
  // Cerrar la ventana la deja en la bandeja (si está activado); para salir del todo, «Salir» en el menú o en la bandeja
  win.on('close', e => {
    send('app:flush');
    if (quitting || !cfg.closeToTray || !tray) return;
    e.preventDefault(); win.hide();
    if (!cfg.trayHintShown) { cfg.trayHintShown = true; saveCfg(); notify('Temario Presidencia sigue abierto', 'Está junto al reloj, en la bandeja. Para cerrarlo del todo: clic derecho en su icono > Salir.'); }
  });
  win.on('closed', () => { win = null; if (libWin && !libWin.isDestroyed()) libWin.close(); });
}
app.on('second-instance', () => showMain());

app.whenReady().then(() => {
  if (INSTALLER) return;
  loadCfg();
  nativeTheme.themeSource = ['light', 'dark'].includes(cfg.theme) ? cfg.theme : 'system';
  try { const lg = path.join(app.getPath('temp'), WORK_NAME, 'update.log'); if (Date.now() - fs.statSync(lg).mtimeMs < 5 * 60 * 1000) fs.appendFileSync(lg, new Date().toTimeString().slice(0, 8) + ' arranca la app ' + VERSION + '\r\n'); } catch (e) {}
  Menu.setApplicationMenu(null);
  if (!HIDDEN) openSplash();
  openMain(HIDDEN);
  makeTray();
  registerKeys();
});
app.on('window-all-closed', () => { quitting = true; app.quit(); setTimeout(() => app.exit(0), 4000); });
app.on('before-quit', () => { quitting = true; });
function quitAll() { quitting = true; send('app:flush'); setTimeout(() => { app.quit(); setTimeout(() => app.exit(0), 4000); }, 250); }

// ---------- Bandeja del sistema ----------
let due = 0;
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Abrir Temario Presidencia', click: () => showMain() },
    { label: due ? `Repaso de hoy (${due})` : 'Repaso de hoy', click: () => showMain('repaso') },
    { label: 'Abrir la libreta', click: () => { showMain(); send('lib:open'); } },
    { label: 'Empezar temporizador', click: () => { showMain(); send('menu', 'pomo'); } },
    { type: 'separator' },
    { label: 'Salir', click: quitAll }
  ]);
}
function makeTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(ICON()).resize({ width: 16, height: 16 }));
    tray.setToolTip(U.APP_NAME);
    tray.setContextMenu(trayMenu());
    tray.on('click', () => { if (win && win.isVisible() && win.isFocused()) win.hide(); else showMain(); });
  } catch (e) { tray = null; }
}
function notify(title, body, hash) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON() });
  n.on('click', () => showMain(hash));
  n.show();
}
// ---------- Atajos globales (funcionan aunque estés en otro programa) ----------
function registerKeys() {
  globalShortcut.unregisterAll();
  if (!cfg.globalKeys) return;
  try {
    globalShortcut.register('CommandOrControl+Alt+T', () => { if (win && win.isVisible() && win.isFocused()) win.hide(); else showMain(); });
    globalShortcut.register('CommandOrControl+Alt+L', () => { showMain(); send('lib:open'); });
  } catch (e) {}
}
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch (e) {} });

// ---------- IPC ----------
const h = (ch, fn) => ipcMain.handle(ch, async (e, ...a) => { try { return { ok: true, v: await fn(...a, e) }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
h('app:version', () => VERSION);
h('app:quit', () => quitAll());
h('sys:get', () => ({ closeToTray: cfg.closeToTray, globalKeys: cfg.globalKeys, theme: cfg.theme, openAtLogin: WIN ? app.getLoginItemSettings().openAtLogin : false, dataDir: dataDir(), platform: process.platform }));
h('sys:set', o => {
  o = o || {};
  if ('closeToTray' in o) cfg.closeToTray = !!o.closeToTray;
  if ('globalKeys' in o) { cfg.globalKeys = !!o.globalKeys; registerKeys(); }
  if ('theme' in o) { cfg.theme = ['light', 'dark'].includes(o.theme) ? o.theme : 'system'; nativeTheme.themeSource = cfg.theme; paintWindows(); }
  if ('openAtLogin' in o && WIN) app.setLoginItemSettings({ openAtLogin: !!o.openAtLogin, args: ['--oculta'] });
  saveCfg(); return true;
});
h('sys:notify', o => notify(String(o.title || U.APP_NAME), String(o.body || ''), o.hash ? String(o.hash) : null));
h('sys:status', o => { due = Math.max(0, parseInt(o && o.due, 10) || 0); if (tray) { tray.setToolTip(U.APP_NAME + (due ? ` · ${due} para repasar hoy` : '')); tray.setContextMenu(trayMenu()); } });
h('win:zoom', (f, e) => { f = Math.min(1.6, Math.max(0.7, +f || 1)); e.sender.setZoomFactor(f); return f; });
h('win:fullscreen', e => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.setFullScreen(!w.isFullScreen()); });

// Menú principal (botón de la barra de título): lo que es del programa se hace aquí; lo demás lo hace la página
h('menu:app', (o, e) => {
  const w = BrowserWindow.fromWebContents(e.sender), go = id => () => send('menu', id, w);
  const z = e.sender.getZoomFactor();
  const theme = t => () => { cfg.theme = t; nativeTheme.themeSource = t; saveCfg(); paintWindows(); send('menu', 'theme', w); };
  Menu.buildFromTemplate([
    { label: 'Nueva pestaña', accelerator: 'Ctrl+T', click: go('newtab') },
    { label: 'Buscar…', accelerator: 'Ctrl+K', click: go('palette') },
    { type: 'separator' },
    { label: 'Exportar apuntes y tarjetas…', accelerator: 'Ctrl+E', click: go('export') },
    { label: 'Imprimir apuntes…', accelerator: 'Ctrl+P', click: go('print') },
    { label: 'Abrir la carpeta de datos', click: () => shell.openPath(dataDir()) },
    { label: 'Guardar copia de seguridad…', click: go('backup') },
    { type: 'separator' },
    { label: 'Ver', submenu: [
      { label: 'Tema claro', type: 'radio', checked: cfg.theme === 'light', click: theme('light') },
      { label: 'Tema oscuro', type: 'radio', checked: cfg.theme === 'dark', click: theme('dark') },
      { label: 'Como Windows', type: 'radio', checked: cfg.theme === 'system', click: theme('system') },
      { type: 'separator' },
      { label: 'Aumentar texto', accelerator: 'Ctrl+=', click: () => e.sender.setZoomFactor(Math.min(1.6, z + 0.1)) },
      { label: 'Reducir texto', accelerator: 'Ctrl+-', click: () => e.sender.setZoomFactor(Math.max(0.7, z - 0.1)) },
      { label: 'Tamaño normal', accelerator: 'Ctrl+0', click: () => e.sender.setZoomFactor(1) },
      { type: 'separator' },
      { label: 'Pantalla completa', accelerator: 'F11', click: () => { if (w) w.setFullScreen(!w.isFullScreen()); } }
    ] },
    { type: 'separator' },
    { label: 'Buscar actualizaciones', click: go('update') },
    { label: 'Ajustes y novedades', click: go('settings') },
    { label: 'Acerca de Temario Presidencia', click: go('about') },
    { type: 'separator' },
    { label: 'Salir', accelerator: 'Ctrl+Q', click: quitAll }
  ]).popup({ window: w, x: Math.round((o && o.x) || 8), y: Math.round((o && o.y) || 44) });
});
// Clic derecho: copiar y pegar, ortografía, y acciones del temario
function contextMenu(w, p) {
  const items = [], ctx = d => () => send('ctx', d, w);
  const local = p.linkURL && p.linkURL.startsWith('file://') && p.linkURL.includes('#');
  if (local && w === win) items.push({ label: 'Abrir en pestaña nueva', click: ctx({ act: 'newtab', hash: p.linkURL.split('#')[1] }) }, { type: 'separator' });
  if (p.isEditable) {
    for (const s of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: s, click: () => w.webContents.replaceMisspelling(s) });
    if (p.misspelledWord) items.push({ label: 'Añadir al diccionario', click: () => w.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    items.push({ label: 'Deshacer', role: 'undo' }, { label: 'Rehacer', role: 'redo' }, { type: 'separator' }, { label: 'Cortar', role: 'cut' }, { label: 'Copiar', role: 'copy' }, { label: 'Pegar', role: 'paste' }, { label: 'Seleccionar todo', role: 'selectAll' });
  } else if (p.selectionText && p.selectionText.trim()) {
    const t = p.selectionText.trim();
    items.push({ label: 'Copiar', role: 'copy' });
    if (w === win) items.push({ label: 'Llevar a la libreta', click: ctx({ act: 'tolib', text: t.slice(0, 5000) }) }, { label: `Buscar «${t.length > 24 ? t.slice(0, 24) + '…' : t}» en el temario`, click: ctx({ act: 'search', text: t.slice(0, 80) }) });
  } else if (w === win && !local) {
    items.push({ label: 'Guardar marcador aquí', click: ctx({ act: 'bookmark' }) }, { label: 'Abrir la libreta', click: ctx({ act: 'lib' }) }, { label: 'Buscar…', click: ctx({ act: 'palette' }) });
  }
  if (items.length) Menu.buildFromTemplate(items).popup({ window: w });
}

// ---------- Carpeta de datos (Documentos\Temario Presidencia) ----------
function dataDir() { return cfg.dataDir || path.join(app.getPath('documents'), U.APP_NAME); }
function writeAtomic(f, txt) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.tmp'; fs.writeFileSync(t, txt); fs.renameSync(t, f); }
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
h('data:load', () => { const d = dataDir(); return { dir: d, datos: readJson(path.join(d, 'datos.json')), libreta: readJson(path.join(d, 'libreta.json')) }; });
// Copia diaria de seguridad (se guardan las 14 últimas)
function dailyCopy(d, txt) {
  try {
    const cd = path.join(d, 'Copias'), f = path.join(cd, 'datos-' + new Date().toISOString().slice(0, 10) + '.json');
    if (fs.existsSync(f)) return;
    writeAtomic(f, txt);
    const old = fs.readdirSync(cd).filter(x => /^datos-\d{4}-\d\d-\d\d\.json$/.test(x)).sort();
    for (const x of old.slice(0, Math.max(0, old.length - 14))) fs.unlinkSync(path.join(cd, x));
  } catch (e) {}
}
function saveDatos(txt) { const d = dataDir(); writeAtomic(path.join(d, 'datos.json'), txt); dailyCopy(d, txt); }
h('data:save', txt => { saveDatos(String(txt)); return true; });
ipcMain.on('data:saveSync', (e, txt) => { try { saveDatos(String(txt)); e.returnValue = true; } catch (err) { e.returnValue = false; } });
// La libreta se guarda entera y, además, cada página como un archivo .md que puedes abrir con cualquier programa
const safeName = s => (String(s || 'Sin título').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Sin título');
function saveLibreta(txt) {
  const d = dataDir(); writeAtomic(path.join(d, 'libreta.json'), txt);
  let lib; try { lib = JSON.parse(txt); } catch (e) { return; }
  const md = path.join(d, 'Libreta'); fs.mkdirSync(md, { recursive: true });
  const want = new Set();
  for (const p of lib.pages || []) {
    let n = safeName(p.title) + '.md', i = 2; while (want.has(n)) n = safeName(p.title) + ` (${i++}).md`;
    want.add(n);
    const body = '# ' + (p.title || 'Sin título') + '\n\n' + (p.tema != null ? `_Tema ${p.tema}_\n\n` : '') + (p.body || '') + '\n';
    const f = path.join(md, n);
    try { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== body) fs.writeFileSync(f, body); } catch (e) {}
  }
  // Se borran solo los .md que hizo la app y ya no son de ninguna página
  const made = path.join(md, '.hechas-por-la-app.json'), before = readJson(made) || [];
  // (solo nombres sueltos .md de esta carpeta: nunca rutas a otras carpetas)
  for (const n of Array.isArray(before) ? before : []) {
    if (typeof n !== 'string' || want.has(n) || n !== path.basename(n) || !/\.md$/i.test(n)) continue;
    try { fs.unlinkSync(path.join(md, n)); } catch (e) {}
  }
  try { fs.writeFileSync(made, JSON.stringify([...want])); } catch (e) {}
}
h('lib:save', txt => { saveLibreta(String(txt)); return true; });
ipcMain.on('lib:saveSync', (e, txt) => { try { saveLibreta(String(txt)); e.returnValue = true; } catch (err) { e.returnValue = false; } });
h('data:reveal', () => shell.openPath(dataDir()));
h('data:choose', async e => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: 'Elige dónde guardar tus datos', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const from = dataDir(), to = path.join(r.filePaths[0], U.APP_NAME);
  if (path.resolve(to) === path.resolve(from)) return to;
  fs.mkdirSync(to, { recursive: true });
  // Se copian los datos a la carpeta nueva (la vieja se deja como estaba, por seguridad)
  if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
  cfg.dataDir = to; saveCfg();
  return to;
});

// ---------- Exportar: PDF, Word, imprimir y CSV ----------
const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function docHtml(doc) {
  const css = `body{font:11.5pt/1.55 'Segoe UI',Calibri,Arial,sans-serif;color:#1c1416;margin:0}h1{font-size:22pt;color:#7d1020;margin:0 0 4pt}h2{font-size:15pt;color:#7d1020;margin:22pt 0 6pt;border-bottom:1.5pt solid #a3172d;padding-bottom:3pt;page-break-after:avoid}h3{font-size:12.5pt;margin:14pt 0 4pt;page-break-after:avoid}p{margin:0 0 7pt;white-space:pre-wrap}.m{color:#6b5f63;font-size:10pt;margin-bottom:18pt}`;
  const body = (doc.sections || []).map(s => `<h2>${escH(s.h)}</h2>` + (s.items || []).map(it => (it.h ? `<h3>${escH(it.h)}</h3>` : '') + (it.p || []).map(x => `<p>${escH(x)}</p>`).join('')).join('')).join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escH(doc.title)}</title><style>${css}</style></head><body><h1>${escH(doc.title)}</h1><p class="m">${escH(doc.sub || '')}</p>${body}</body></html>`;
}
async function printWindow(doc) {
  const f = path.join(app.getPath('temp'), 'temario-presidencia-exportar.html');
  fs.writeFileSync(f, docHtml(doc));
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
  await w.loadFile(f);
  return w;
}
async function saveDialog(e, title, name, ext, label) {
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender) || win, { title, defaultPath: path.join(app.getPath('documents'), name + '.' + ext), filters: [{ name: label, extensions: [ext] }] });
  return r.canceled ? null : r.filePath;
}
async function buildDocx(doc) {
  const D = require('docx');
  const P = (text, o) => new D.Paragraph(Object.assign({ children: [new D.TextRun({ text: String(text || '') })], spacing: { after: 120 } }, o || {}));
  const kids = [P(doc.title, { heading: D.HeadingLevel.TITLE }), P(doc.sub || '', { spacing: { after: 300 } })];
  for (const s of doc.sections || []) {
    kids.push(P(s.h, { heading: D.HeadingLevel.HEADING_1 }));
    for (const it of s.items || []) {
      if (it.h) kids.push(P(it.h, { heading: D.HeadingLevel.HEADING_2 }));
      for (const x of it.p || []) for (const line of String(x).split('\n')) kids.push(P(line));
    }
  }
  const d = new D.Document({ creator: U.APP_NAME, title: String(doc.title || ''), styles: { default: { document: { run: { font: 'Calibri', size: 23 } } } }, sections: [{ children: kids }] });
  return D.Packer.toBuffer(d);
}
async function exportDoc(fmt, doc, e, target) {
  doc = doc || {}; const name = safeName(doc.file || doc.title || 'Apuntes');
  if (fmt === 'csv') {
    const f = target || await saveDialog(e, 'Exportar tarjetas', name, 'csv', 'Tarjetas (CSV)'); if (!f) return null;
    fs.writeFileSync(f, '﻿' + String(doc.csv || '')); return f;
  }
  if (fmt === 'print') { const w = await printWindow(doc); w.webContents.print({}, () => { if (!w.isDestroyed()) w.close(); }); return true; }
  if (fmt === 'pdf') {
    const f = target || await saveDialog(e, 'Exportar a PDF', name, 'pdf', 'PDF'); if (!f) return null;
    const w = await printWindow(doc);
    try { const buf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.8, bottom: 0.8, left: 0.8, right: 0.8 }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="font-size:8pt;width:100%;text-align:center;color:#888"><span class="pageNumber"></span> / <span class="totalPages"></span></div>' }); fs.writeFileSync(f, buf); }
    finally { if (!w.isDestroyed()) w.close(); }
    return f;
  }
  if (fmt === 'docx') {
    const f = target || await saveDialog(e, 'Exportar a Word', name, 'docx', 'Documento de Word'); if (!f) return null;
    fs.writeFileSync(f, await buildDocx(doc));
    return f;
  }
  throw new Error('Formato desconocido.');
}
h('export:doc', (fmt, doc, e) => exportDoc(fmt, doc, e));
// Exportar un tema como libro: la página manda el contenido ya preparado y aquí se le da forma de libro y se pasa a PDF
const BOOK_CSS = `@page{size:A4;margin:22mm 20mm 20mm}body{font:11pt/1.62 Georgia,'Times New Roman',serif;color:#1c1416;margin:0}
h1,h2,h3,h4,.ck,.pk,.mk,.ti,.tp,table{font-family:'Segoe UI',Calibri,Arial,sans-serif}
.cover{height:240mm;display:flex;flex-direction:column;justify-content:center;border-left:10mm solid #7d1020;padding-left:14mm;page-break-after:always}
.cover .ck{color:#a3172d;font-weight:600;letter-spacing:.02em;margin:0 0 10mm}.cover h1{font-size:34pt;line-height:1.08;margin:0;color:#1c1416}
.cover .cs{font-size:14pt;color:#4a3f42;margin:8mm 0 0;max-width:120mm}.cover .cd{font-size:10pt;color:#6b5f63;margin-top:20mm}
.toc{page-break-after:always}.toc h2{font-size:20pt;color:#7d1020}.toc .tp{font-weight:700;color:#7d1020;margin:10pt 0 3pt;font-size:11pt}.toc .ti{margin:0 0 2pt 4mm;font-size:10.5pt}
.part{page-break-before:always}.part .pk{color:#a3172d;font-weight:600;font-size:10pt;margin:0}.part>h2{font-size:24pt;color:#7d1020;margin:2pt 0 10pt;border-bottom:2pt solid #a3172d;padding-bottom:4pt}
.cap{margin-top:16pt}.cap h3{font-size:15pt;margin:14pt 0 4pt;page-break-after:avoid}.cap h3 span{color:#a3172d}
h4{font-size:12pt;margin:12pt 0 4pt;page-break-after:avoid}p{margin:0 0 6pt}ul,ol{margin:0 0 8pt;padding-left:16pt}li{margin:2pt 0}
table{border-collapse:collapse;width:100%;font-size:9.5pt;margin:6pt 0 10pt;page-break-inside:avoid}th,td{border-bottom:.6pt solid #d8cfd1;padding:4pt 5pt;text-align:left;vertical-align:top}th{background:#f6f1f2}
.mk{display:inline-block;font-size:8pt;font-weight:600;border:.6pt solid #a3172d;color:#a3172d;border-radius:8pt;padding:0 5pt;margin:0 3pt 0 0}.mks{margin:0 0 6pt}
mark.hl{padding:0 1pt;border-radius:2pt;color:inherit}.hl-y{background:#fbe58a}.hl-g{background:#bfe8cf}.hl-b{background:#c8dafc}.hl-p{background:#f8c8df}
.mnote{display:block;margin:2pt 0 8pt;padding:4pt 8pt;border-left:2.5pt solid #c49a4c;background:#faf6ee;font-style:italic;font-size:10pt}.mnote::before{content:"Nota: ";font-style:normal;font-weight:600}
.chk{border:.6pt solid #d8cfd1;border-radius:6pt;padding:2pt 10pt 6pt;margin:10pt 0;page-break-inside:avoid}.chs{margin:3pt 0 0;color:#1f6b47;font-size:10pt}
abbr{text-decoration:none}`;
async function exportHtml(o, e, target) {
  o = o || {};
  const f = target || await saveDialog(e, 'Exportar libro en PDF', safeName(o.file || o.title || 'Libro'), 'pdf', 'PDF');
  if (!f) return null;
  const tmp = path.join(app.getPath('temp'), 'temario-presidencia-libro.html');
  fs.writeFileSync(tmp, `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escH(o.title)}</title><style>${BOOK_CSS}</style></head><body>${String(o.html || '')}</body></html>`);
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
  try {
    await w.loadFile(tmp);
    const buf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="font-size:8pt;width:100%;padding:0 20mm;display:flex;justify-content:space-between;color:#888;font-family:Segoe UI,Arial"><span>${escH(o.title)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
    fs.writeFileSync(f, buf);
  } finally { if (!w.isDestroyed()) w.close(); try { fs.unlinkSync(tmp); } catch (x) {} }
  return f;
}
h('export:html', (o, e) => exportHtml(o, e));
h('file:show', f => { f = String(f || ''); if (path.isAbsolute(f) && fs.existsSync(f)) shell.showItemInFolder(f); });
// Solo para las pruebas automáticas: exporta sin preguntar dónde
if (process.env.TP_TEST_EXPORT_DIR) h('test:export', (fmt, doc, e) => exportDoc(fmt, doc, e, path.join(process.env.TP_TEST_EXPORT_DIR, 'prueba.' + fmt)));
if (process.env.TP_TEST_EXPORT_DIR) h('test:exportHtml', (o, e) => exportHtml(o, e, path.join(process.env.TP_TEST_EXPORT_DIR, 'libro.pdf')));

// ---------- Libreta en ventana aparte ----------
h('lib:open', top => {
  if (libWin && !libWin.isDestroyed()) { libWin.setAlwaysOnTop(!!top); if (libWin.isMinimized()) libWin.restore(); libWin.show(); libWin.focus(); return true; }
  const b = cfg.libBounds;
  libWin = new BrowserWindow(Object.assign({ width: 520, height: 780 }, boundsVisible(b) ? b : {}, {
    minWidth: 360, minHeight: 420, title: 'Libreta · ' + U.APP_NAME, icon: ICON(), alwaysOnTop: !!top, show: false,
    backgroundColor: bg(), autoHideMenuBar: true, webPreferences: webPrefs(true)
  }));
  guard(libWin);
  libWin.once('ready-to-show', () => libWin.show());
  libWin.loadFile(path.join(__dirname, 'index.html'), { hash: 'libreta-ventana' });
  libWin.on('close', () => { cfg.libBounds = libWin.getBounds(); saveCfg(); send('app:flush', null, libWin); });
  libWin.on('closed', () => { libWin = null; });
  return true;
});
h('lib:top', (top, e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.setAlwaysOnTop(!!top); });

// ---------- Copia de seguridad ----------
h('backup:save', async (json, e) => {
  const f = await saveDialog(e, 'Guardar copia de seguridad', 'temario-presidencia-copia-' + new Date().toISOString().slice(0, 10), 'json', 'Copia de Temario Presidencia');
  if (!f) return null; fs.writeFileSync(f, String(json)); return f;
});
h('backup:open', async e => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: 'Recuperar una copia', properties: ['openFile'], defaultPath: dataDir(), filters: [{ name: 'Copia de Temario Presidencia', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  if (fs.statSync(r.filePaths[0]).size > 30 * 1024 * 1024) throw new Error('El archivo es demasiado grande.');
  return fs.readFileSync(r.filePaths[0], 'utf8');
});

// ---------- Actualizaciones (Releases de GitHub) ----------
function installDir() { return path.dirname(process.execPath); }
// ¿Se está abriendo desde dentro del .zip? (Windows y WinRAR lo sacan a una carpeta temporal)
function fromArchive() {
  if (!WIN || !app.isPackaged) return false;
  const exe = process.execPath.toLowerCase(), tmp = path.resolve(app.getPath('temp')).toLowerCase() + path.sep;
  return exe.startsWith(tmp) || /[\\/](rar\$ex|temp\d*_|7z[a-z0-9]*)[^\\/]*[\\/]/i.test(process.execPath);
}
// Solo se instala sola en Windows, con la app empaquetada y su carpeta con permiso de escritura
function canSelfUpdate() {
  if (!WIN || !app.isPackaged || fromArchive()) return false;
  const t = path.join(installDir(), '.tp-write-test');
  try { fs.writeFileSync(t, 'ok'); fs.unlinkSync(t); return true; } catch (e) { return false; }
}
h('app:fromArchive', () => fromArchive());
// Plan B si la API de GitHub no responde (en redes compartidas se agota su límite de 60 consultas por hora)
async function latestViaWeb() {
  const r = await net.fetch(`https://github.com/${U.REPO}/releases/latest`, { headers: { 'User-Agent': 'Temario-Presidencia' } });
  const tag = U.tagFromHtml((r.url || '') + ' ' + (r.ok ? await r.text() : ''));
  if (!tag) throw new Error('GitHub respondió ' + r.status);
  return { tag_name: tag, name: U.APP_NAME + ' ' + tag.replace(/^v/, ''), body: '', assets: U.assetsFromTag(tag) };
}
let shaUrl = null;
h('update:check', async () => {
  let j = null;
  try {
    const r = await net.fetch(`https://api.github.com/repos/${U.REPO}/releases/latest`, { headers: { 'User-Agent': 'Temario-Presidencia', Accept: 'application/vnd.github+json' } });
    if (r.status === 404) return { current: VERSION, tag: null, newer: false };
    if (r.ok) j = await r.json();
  } catch (e) {}
  if (!j) j = await latestViaWeb();
  const asset = (j.assets || []).find(a => /windows\.zip$/i.test(a.name)) || null;
  shaUrl = null;
  if (asset) { const s = (j.assets || []).find(a => a.name === asset.name + '.sha256'); shaUrl = s ? s.browser_download_url : null; }
  return { current: VERSION, tag: j.tag_name, name: j.name || j.tag_name, body: String(j.body || '').slice(0, 5000),
    newer: U.isNewer(j.tag_name, VERSION), canInstall: !!asset && canSelfUpdate(),
    asset: asset && { name: asset.name, url: asset.browser_download_url, size: asset.size } };
});
async function downloadTo(url, f, sender) {
  url = String(url || '');
  if (!U.validDownload(url)) throw new Error('Enlace de descarga no válido.');
  const r = await net.fetch(url, { headers: { 'User-Agent': 'Temario-Presidencia' } });
  if (!r.ok || !r.body) throw new Error('No se pudo descargar (' + r.status + ').');
  const total = parseInt(r.headers.get('content-length') || '0', 10) || 0;
  const tmp = f + '.part', out = fs.createWriteStream(tmp);
  let got = 0, last = 0;
  try {
    const rd = r.body.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      got += value.length;
      if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
      const now = Date.now();
      if (now - last > 150 && !sender.isDestroyed()) { last = now; sender.send('update:progress', { got, total }); }
    }
    await new Promise((res, rej) => out.end(err => err ? rej(err) : res()));
  } catch (err) { out.destroy(); try { fs.unlinkSync(tmp); } catch (x) {} throw err; }
  if (total && got !== total) { try { fs.unlinkSync(tmp); } catch (x) {} throw new Error('La descarga se cortó. Inténtalo otra vez.'); }
  fs.renameSync(tmp, f);
  if (!sender.isDestroyed()) sender.send('update:progress', { got, total: got });
  return f;
}
// Busca la carpeta que contiene el .exe dentro de lo descomprimido
function findAppDir(dir, depth = 0) {
  if (fs.existsSync(path.join(dir, EXE_NAME)) && fs.existsSync(path.join(dir, 'resources', 'app.asar'))) return dir;
  if (depth >= 3) return null;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory()) { const r = findAppDir(path.join(dir, d.name), depth + 1); if (r) return r; }
  return null;
}
// Electron trata los .asar como carpetas: para tocar la versión descargada hay que desactivarlo un momento
function noAsar(fn) { const prev = process.noAsar; process.noAsar = true; try { return fn(); } finally { process.noAsar = prev; } }
async function shaOf(url) {
  if (!U.validDownload(url)) return null;
  const r = await net.fetch(url, { headers: { 'User-Agent': 'Temario-Presidencia' } }); if (!r.ok) return null;
  return U.shaFromText(await r.text());
}
function fileSha(f) { return new Promise((res, rej) => { const hs = require('crypto').createHash('sha256'); fs.createReadStream(f).on('error', rej).on('data', d => hs.update(d)).on('end', () => res(hs.digest('hex'))); }); }
// Descarga, comprueba la huella y descomprime la versión nueva en Temp (sin tocar todavía el programa)
let prepared = null, prepPromise = null;
async function prepareUpdate(url, sender) {
  if (!canSelfUpdate()) throw new Error('Esta copia no se puede actualizar sola.');
  if (prepared && prepared.url === url && noAsar(() => fs.existsSync(prepared.src))) return prepared;
  const work = path.join(app.getPath('temp'), WORK_NAME);
  noAsar(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.mkdirSync(work, { recursive: true });
  const zip = path.join(work, 'update.zip');
  await downloadTo(url, zip, sender);
  // Sin huella publicada no se instala: así nunca se instala algo corrupto o manipulado
  const want = shaUrl ? await shaOf(shaUrl) : null, got = await fileSha(zip);
  if (!want || want !== got) { try { fs.unlinkSync(zip); } catch (e) {} throw new Error('La descarga no coincide con la publicada (SHA-256). No se instala: inténtalo otra vez.'); }
  if (!sender.isDestroyed()) sender.send('update:progress', { phase: 'extract' });
  const src = noAsar(() => { new AdmZip(zip).extractAllTo(path.join(work, 'x'), true); return findAppDir(path.join(work, 'x')); });
  if (!src) throw new Error('El zip descargado no contiene el programa.');
  prepared = { url, work, zip, src };
  return prepared;
}
// Abre la versión nueva en modo instalador
function launchInstaller(p, relaunch) {
  const dst = installDir(), log = path.join(p.work, 'update.log');
  const exe = path.join(p.src, EXE_NAME);
  try { fs.appendFileSync(log, new Date().toTimeString().slice(0, 8) + ' la app ' + VERSION + ' abre el instalador\r\n'); } catch (e) {}
  const args = ['--tp-install=' + dst, '--tp-pid=' + process.pid, '--tp-log=' + log].concat(relaunch ? ['--tp-relaunch'] : []);
  const { spawn } = require('child_process');
  return new Promise((res, rej) => {
    const c = spawn(exe, args, { cwd: p.src, detached: true, stdio: 'ignore' });
    c.once('error', err => rej(new Error('No se pudo iniciar el instalador (' + err.message + ').')));
    c.once('spawn', () => { c.unref(); res(); });
  });
}
// «Más tarde» con actualización automática: se prepara en segundo plano y se instala al cerrar
h('update:prepare', async (url, e) => {
  if (!prepPromise) prepPromise = prepareUpdate(url, e.sender).catch(err => { prepPromise = null; throw err; });
  await prepPromise;
  return true;
});
// «Descargar y reiniciar»: se instala ya y se vuelve a abrir
let installing = false;
h('update:install', async (url, e) => {
  const p = await (prepPromise || prepareUpdate(url, e.sender));
  await launchInstaller(p, true);
  installing = true; quitting = true;
  setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy(); app.quit(); setTimeout(() => app.exit(0), 3000); }, 300);
  return true;
});
app.on('will-quit', () => {
  if (INSTALLER || installing || !prepared || !noAsar(() => fs.existsSync(prepared.src))) return;
  installing = true;
  launchInstaller(prepared, false).catch(() => {});
});
h('update:page', () => shell.openExternal(`https://github.com/${U.REPO}/releases/latest`));

// ---------- Cuenta: progreso público en GitHub (rama «progreso», carpeta usuarios/) ----------
// Leer es público. Para escribir hace falta una llave de GitHub con permiso solo sobre este repositorio,
// que se guarda en config.json cifrada (AES-256-GCM) con una clave sacada de tu contraseña (scrypt).
// La llave descifrada solo vive en memoria mientras la app está abierta y desbloqueada.
const crypto = require('crypto');
const CLOUD_BRANCH = 'progreso';
let cloudTok = null;
const okName = n => /^[A-Za-z0-9_-]{2,30}$/.test(n || '');
const kdf = (pw, salt) => crypto.scryptSync(String(pw), salt, 32, { N: 16384, r: 8, p: 1 });
function seal(tok, pw) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', kdf(pw, salt), iv);
  const ct = Buffer.concat([c.update(tok, 'utf8'), c.final()]);
  return { salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') };
}
function unseal(o, pw) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', kdf(pw, Buffer.from(o.salt, 'base64')), Buffer.from(o.iv, 'base64'));
    d.setAuthTag(Buffer.from(o.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(o.ct, 'base64')), d.final()]).toString('utf8');
  } catch (e) { throw new Error('Contraseña incorrecta.'); }
}
async function ghApi(method, p, tok, body, raw) {
  const headers = { 'User-Agent': 'Temario-Presidencia', Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (tok) headers.Authorization = 'Bearer ' + tok;
  if (body) headers['Content-Type'] = 'application/json';
  let r;
  try { r = await net.fetch(`${process.env.TP_TEST_GH_API || 'https://api.github.com'}/repos/${U.REPO}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); }
  catch (e) { throw new Error('Sin conexión con GitHub. Revisa internet e inténtalo de nuevo.'); }
  const txt = await r.text(); let j = null;
  if (!raw) { try { j = JSON.parse(txt); } catch (e) {} }
  return { s: r.status, j, txt };
}
function ghFail(r, what) {
  if (r.s === 401) return new Error('La llave de GitHub no es válida o ha caducado. Desconecta y conecta una nueva.');
  if (r.s === 403 || r.s === 404) return new Error('La llave no tiene permiso para escribir en el repositorio. Al crearla elige solo «Temario-Presidencia-App» y «Contents: Read and write».');
  return new Error(`GitHub no ha dejado ${what} (error ${r.s}${r.j && r.j.message ? ': ' + r.j.message : ''}).`);
}
// Crea la rama «progreso» vacía (sin el código de la app) si todavía no existe
async function ensureBranch(tok) {
  const r = await ghApi('GET', `/git/ref/heads/${CLOUD_BRANCH}`, tok);
  if (r.s === 200) return;
  if (r.s !== 404) throw ghFail(r, 'comprobar la rama');
  const t = await ghApi('POST', '/git/trees', tok, { tree: [{ path: 'usuarios/LEEME.md', mode: '100644', type: 'blob', content: '# Progreso de los usuarios\n\nCada archivo `nombre.json` es el progreso público de un usuario de Temario Presidencia.\nCualquiera puede descargarlo desde la app (Ajustes > Tu cuenta). Solo su dueño puede cambiarlo.\n' }] });
  if (t.s !== 201) throw ghFail(t, 'crear la carpeta de usuarios');
  const c = await ghApi('POST', '/git/commits', tok, { message: 'Crear la rama de progreso de usuarios', tree: t.j.sha, parents: [] });
  if (c.s !== 201) throw ghFail(c, 'crear la rama');
  const f = await ghApi('POST', '/git/refs', tok, { ref: `refs/heads/${CLOUD_BRANCH}`, sha: c.j.sha });
  if (f.s !== 201 && f.s !== 422) throw ghFail(f, 'crear la rama');
}
const cloudStatus = () => ({ user: cfg.cloudUser || '', linked: !!cfg.cloudKey, unlocked: !!cloudTok, last: cfg.cloudLast || null, auto: cfg.cloudAuto !== false, lib: !!cfg.cloudLib, repo: U.REPO, branch: CLOUD_BRANCH });
h('cloud:status', () => cloudStatus());
h('cloud:setUser', n => { n = String(n || '').trim(); if (!okName(n)) throw new Error('El nombre solo puede tener letras sin tildes, números, «-» y «_» (de 2 a 30).'); cfg.cloudUser = n; saveCfg(); return cloudStatus(); });
h('cloud:setOpts', o => { if ('auto' in o) cfg.cloudAuto = !!o.auto; if ('lib' in o) cfg.cloudLib = !!o.lib; saveCfg(); return cloudStatus(); });
h('cloud:link', async o => {
  const tok = String(o.token || '').trim(), pw = String(o.password || '');
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(tok)) throw new Error('Eso no parece una llave de GitHub. Empieza por «github_pat_».');
  if (pw.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
  await ensureBranch(tok);
  cfg.cloudKey = seal(tok, pw); saveCfg(); cloudTok = tok;
  return cloudStatus();
});
h('cloud:unlock', pw => { if (!cfg.cloudKey) throw new Error('No hay ninguna llave conectada.'); cloudTok = unseal(cfg.cloudKey, pw); return cloudStatus(); });
h('cloud:lock', () => { cloudTok = null; return cloudStatus(); });
h('cloud:unlink', () => { cloudTok = null; delete cfg.cloudKey; delete cfg.cloudLast; saveCfg(); return cloudStatus(); });
h('cloud:upload', async json => {
  if (!cfg.cloudUser) throw new Error('Primero elige tu nombre de usuario.');
  if (!cfg.cloudKey) throw new Error('Primero conecta tu llave de GitHub.');
  if (!cloudTok) throw new Error('LOCKED');
  const p = `/contents/usuarios/${encodeURIComponent(cfg.cloudUser)}.json`;
  await ensureBranch(cloudTok);
  const g = await ghApi('GET', `${p}?ref=${CLOUD_BRANCH}`, cloudTok);
  if (g.s === 401) { cloudTok = null; throw ghFail(g); }
  const body = { message: `Progreso de ${cfg.cloudUser}`, content: Buffer.from(String(json), 'utf8').toString('base64'), branch: CLOUD_BRANCH };
  if (g.s === 200 && g.j && g.j.sha) body.sha = g.j.sha;
  const r = await ghApi('PUT', p, cloudTok, body);
  if (r.s !== 200 && r.s !== 201) { if (r.s === 401) cloudTok = null; throw ghFail(r, 'guardar tu progreso'); }
  cfg.cloudLast = new Date().toISOString(); saveCfg();
  return cloudStatus();
});
h('cloud:download', async n => {
  n = String(n || '').trim(); if (!okName(n)) throw new Error('Ese nombre de usuario no es válido.');
  const r = await ghApi('GET', `/contents/usuarios/${encodeURIComponent(n)}.json?ref=${CLOUD_BRANCH}`, cloudTok, null, true);
  if (r.s === 404) return null;
  if (r.s !== 200) throw new Error(r.s === 403 ? 'GitHub limita las descargas sin cuenta a 60 por hora. Espera un poco.' : `No se pudo descargar (error ${r.s}).`);
  return r.txt;
});
h('cloud:list', async () => {
  const r = await ghApi('GET', `/contents/usuarios?ref=${CLOUD_BRANCH}`, cloudTok);
  if (r.s === 404) return [];
  if (r.s !== 200 || !Array.isArray(r.j)) throw new Error(`No se pudo ver la lista (error ${r.s}).`);
  return r.j.filter(f => f.type === 'file' && /\.json$/.test(f.name)).map(f => f.name.replace(/\.json$/, '')).sort((a, b) => a.localeCompare(b, 'es'));
});
h('cloud:tokenPage', () => shell.openExternal('https://github.com/settings/personal-access-tokens/new?name=Temario%20Presidencia&description=Guardar%20mi%20progreso%20del%20temario&expires_in=366&contents=write'));
