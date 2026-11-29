const { app, BrowserWindow, ipcMain, shell, Menu, nativeTheme, net, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
// Se carga antes del modo instalador (que desactiva leer dentro del .asar)
const U = require('./updater-lib');
const AdmZip = require('adm-zip');

const VERSION = app.getVersion(); // sale de package.json: solo hay que cambiarla allí
const EXE_NAME = U.APP_NAME + '.exe';
const WORK_NAME = 'temario-presidencia-update';
let win = null, libWin = null;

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
  let ok = false, err = '';
  for (let t = 0; t < 25 && !ok; t++) {
    try { copyDir(src, dst); ok = true; }
    catch (e) {
      err = (e.code || '') + ' ' + e.message; L('reintento ' + (t + 1) + ': ' + err);
      // Algún proceso viejo del programa sigue usando los archivos: se cierra
      if (t === 4 && process.platform === 'win32') {
        try {
          require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
            `Get-Process | Where-Object { $_.Id -ne ${process.pid} -and $_.Path -and $_.Path.StartsWith('${dst.replace(/'/g, "''")}\\', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force`],
            { windowsHide: true, timeout: 20000, stdio: 'ignore' });
          L('procesos viejos cerrados');
        } catch (e2) { L('no se pudieron cerrar procesos viejos: ' + e2.message); }
      }
      await sleep(1500);
    }
  }
  L(ok ? 'copiado ok' : 'no se pudo copiar: ' + err);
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

app.on('second-instance', () => {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});

// Registro de la actualización: si la app arranca justo después de actualizarse, lo apunta
const workDir = () => path.join(app.getPath('temp'), WORK_NAME);
function logAfterUpdate(m) {
  try {
    const lg = path.join(workDir(), 'update.log');
    if (Date.now() - fs.statSync(lg).mtimeMs < 5 * 60 * 1000) fs.appendFileSync(lg, new Date().toTimeString().slice(0, 8) + ' ' + m + '\r\n');
  } catch (e) {}
}

app.whenReady().then(() => {
  if (INSTALLER) return;
  logAfterUpdate('arranca la app ' + VERSION);
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, title: U.APP_NAME + ' ' + VERSION,
    icon: path.join(__dirname, 'icon.png'), show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141113' : '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  // Los enlaces externos se abren en el navegador, nunca dentro de la app
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url); } });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; if (libWin && !libWin.isDestroyed()) libWin.close(); });
});
// Ajustes de las ventanas (tamaño y posición de la libreta)
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')) || {}; } catch (e) { return {}; } };
const writeCfg = c => { try { fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); } catch (e) {} };
function boundsVisible(b) {
  const { screen } = require('electron');
  return !!b && screen.getAllDisplays().some(d => { const a = d.workArea; return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 60; });
}
app.on('window-all-closed', () => { app.quit(); setTimeout(() => app.exit(0), 4000); });

// ---------- IPC ----------
const h = (ch, fn) => ipcMain.handle(ch, async (e, ...a) => { try { return { ok: true, v: await fn(...a, e) }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
h('app:version', () => VERSION);
// ---------- Libreta en ventana aparte ----------
h('lib:open', top => {
  if (libWin && !libWin.isDestroyed()) { libWin.setAlwaysOnTop(!!top); if (libWin.isMinimized()) libWin.restore(); libWin.show(); libWin.focus(); return true; }
  const b = readCfg().libBounds;
  libWin = new BrowserWindow(Object.assign({ width: 520, height: 780 }, boundsVisible(b) ? b : {}, {
    minWidth: 360, minHeight: 420, title: 'Libreta · ' + U.APP_NAME, icon: path.join(__dirname, 'icon.png'), alwaysOnTop: !!top, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141113' : '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true }
  }));
  libWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  libWin.webContents.on('will-navigate', e => e.preventDefault());
  libWin.once('ready-to-show', () => libWin.show());
  libWin.loadFile(path.join(__dirname, 'index.html'), { hash: 'libreta-ventana' });
  libWin.on('close', () => { const c = readCfg(); c.libBounds = libWin.getBounds(); writeCfg(c); });
  libWin.on('closed', () => { libWin = null; });
  return true;
});
h('lib:top', (top, e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.setAlwaysOnTop(!!top); });
// ---------- Copia de seguridad ----------
h('backup:save', async (json, e) => {
  const d = new Date().toISOString().slice(0, 10);
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: 'Guardar copia de seguridad', defaultPath: path.join(app.getPath('documents'), 'temario-presidencia-copia-' + d + '.json'), filters: [{ name: 'Copia de Temario Presidencia', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, String(json));
  return r.filePath;
});
h('backup:open', async e => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: 'Recuperar una copia', properties: ['openFile'], filters: [{ name: 'Copia de Temario Presidencia', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  if (fs.statSync(r.filePaths[0]).size > 30 * 1024 * 1024) throw new Error('El archivo es demasiado grande.');
  return fs.readFileSync(r.filePaths[0], 'utf8');
});

// ---------- Actualizaciones (Releases de GitHub) ----------
function installDir() { return path.dirname(process.execPath); }
// ¿Se está abriendo desde dentro del .zip? (Windows y WinRAR lo sacan a una carpeta temporal)
function fromArchive() {
  if (process.platform !== 'win32' || !app.isPackaged) return false;
  const exe = process.execPath.toLowerCase(), tmp = path.resolve(app.getPath('temp')).toLowerCase() + path.sep;
  return exe.startsWith(tmp) || /[\\/](rar\$ex|temp\d*_|7z[a-z0-9]*)[^\\/]*[\\/]/i.test(process.execPath);
}
// Solo se instala sola en Windows, con la app empaquetada y su carpeta con permiso de escritura
function canSelfUpdate() {
  if (process.platform !== 'win32' || !app.isPackaged || fromArchive()) return false;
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
  const asset = (j.assets || []).find(a => /windows.*\.zip$/i.test(a.name)) || null;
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
  const work = workDir();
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
  installing = true;
  setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy(); app.quit(); setTimeout(() => app.exit(0), 3000); }, 300);
  return true;
});
app.on('will-quit', () => {
  if (INSTALLER || installing || !prepared || !noAsar(() => fs.existsSync(prepared.src))) return;
  installing = true;
  launchInstaller(prepared, false).catch(() => {});
});
h('update:page', () => shell.openExternal(`https://github.com/${U.REPO}/releases/latest`));
