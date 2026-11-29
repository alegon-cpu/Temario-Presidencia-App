// Funciones puras de la actualización (se usan en main.js y se prueban en test-app.js)
const REPO = 'alegon-cpu/Temario-Presidencia-App';
const APP_NAME = 'Temario Presidencia';
const FILE_PREFIX = 'Temario-Presidencia';
const DL_PREFIX = `https://github.com/${REPO}/releases/download/`;

const vnum = s => String(s || '').trim().replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
// ¿La versión a es mayor que la b?
function isNewer(a, b) {
  const x = vnum(a), y = vnum(b);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}
// Nombre del paquete de Windows de una versión
const winZipName = v => `${FILE_PREFIX}-${String(v).replace(/^v/i, '')}-Windows.zip`;
// Solo se aceptan descargas de las Releases de este repositorio
const validDownload = url => String(url || '').startsWith(DL_PREFIX);
// Plan B: la página «última versión» de GitHub lleva el número de la versión en su HTML
function tagFromHtml(html) {
  const m = /\/releases\/tag\/(v?\d+\.\d+\.\d+)/.exec(String(html || ''));
  return m ? m[1] : null;
}
// A partir del número se saben los nombres de los archivos de la Release
function assetsFromTag(tag) {
  const base = `${DL_PREFIX}${tag}/`, n = winZipName(tag);
  return [{ name: n, browser_download_url: base + n, size: 0 }, { name: n + '.sha256', browser_download_url: base + n + '.sha256', size: 0 }];
}
// Lee la huella de un archivo .sha256 («<hash>  <nombre>»)
const shaFromText = t => { const m = /\b[a-f0-9]{64}\b/i.exec(String(t || '')); return m ? m[0].toLowerCase() : null; };

module.exports = { REPO, APP_NAME, FILE_PREFIX, DL_PREFIX, vnum, isNewer, winZipName, validDownload, tagFromHtml, assetsFromTag, shaFromText };
