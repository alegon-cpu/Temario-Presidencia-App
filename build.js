// Construye la app para Windows (se usa aquí y en GitHub Actions):
//   node build.js              -> Temario-Presidencia-<versión>-Windows.zip  (el que usan las actualizaciones)
//   node build.js --instalador -> además, Temario-Presidencia-<versión>-Instalador.exe (para instalarla la primera vez)
// En Windows pone el icono y los datos al .exe; en Linux se puede construir para probar, sin icono.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const { packager } = require('@electron/packager');
process.chdir(__dirname);
const VER = require('./package.json').version;
const NAME = 'Temario Presidencia', WIN = process.platform === 'win32';
const fail = m => { console.error(m); process.exit(1); };
// Las novedades de la app (index.html) y el CHANGELOG tienen que tener esta versión
if (!fs.readFileSync('index.html', 'utf8').includes(`["${VER}",`)) fail(`index.html no tiene las novedades de la ${VER} (NOVEDADES)`);
if (!new RegExp('^v' + VER.replace(/\./g, '\\.') + '\\b', 'm').test(fs.readFileSync('CHANGELOG.txt', 'utf8'))) fail(`CHANGELOG.txt no tiene la v${VER}`);
const sha = f => { const h = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); fs.writeFileSync(f + '.sha256', `${h}  ${path.basename(f)}\n`); return h; };
const ign = ['dist', 'instalador', '.github', 'build.js', 'release-notes.sh', 'README.md', '.gitignore', 'test-app.js', 'LEEME.txt', 'CHANGELOG.txt', 'icon.ico', 'notes.md'];
(async () => {
  fs.rmSync('dist', { recursive: true, force: true });
  fs.rmSync('instalador', { recursive: true, force: true });
  const [out] = await packager({
    dir: '.', name: NAME, platform: 'win32', arch: 'x64', out: 'dist', overwrite: true, asar: true, quiet: true,
    electronVersion: require('electron/package.json').version, appVersion: VER, buildVersion: VER, appCopyright: NAME,
    ...(WIN ? { icon: 'icon.ico', win32metadata: { CompanyName: 'alegon-cpu', FileDescription: NAME, ProductName: NAME, InternalName: NAME, OriginalFilename: NAME + '.exe' } } : {}),
    ignore: [...ign.map(x => new RegExp('^/' + x.replace(/\./g, '\\.') + '($|/)')), /\.zip$/, /\.sha256$/, /\.exe$/]
  });
  for (const f of ['LEEME.txt', 'CHANGELOG.txt']) fs.copyFileSync(f, path.join(out, f));
  const appDir = path.join('dist', NAME);
  fs.renameSync(out, appDir);
  const zip = `Temario-Presidencia-${VER}-Windows.zip`;
  fs.rmSync(zip, { force: true });
  if (WIN) execFileSync('7z', ['a', '-tzip', '-mx=9', path.resolve(zip), NAME], { cwd: 'dist', stdio: 'ignore' });
  else execFileSync('zip', ['-qr9', path.resolve(zip), NAME], { cwd: 'dist' });
  sha(zip);
  const made = [zip];
  if (process.argv.includes('--instalador')) {
    execFileSync(process.execPath, [require.resolve('electron-builder/cli.js'), '--win', 'nsis', '--x64', '--prepackaged', appDir, '--publish', 'never'], { stdio: 'inherit' });
    const exe = path.join('instalador', `Temario-Presidencia-${VER}-Instalador.exe`);
    if (!fs.existsSync(exe)) fail('No se ha creado el instalador.');
    fs.copyFileSync(exe, path.basename(exe)); sha(path.basename(exe)); made.push(path.basename(exe));
  }
  for (const f of made) console.log(f);
})().catch(e => fail(e.stack || String(e)));
