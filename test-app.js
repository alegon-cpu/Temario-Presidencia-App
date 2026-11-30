// Pruebas que se pasan antes de publicar (node test-app.js)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const U = require('./updater-lib');
const pkg = require('./package.json');

// 1. Comparar versiones
assert.strictEqual(U.isNewer('v1.0.1', '1.0.0'), true);
assert.strictEqual(U.isNewer('1.10.0', '1.9.9'), true);
assert.strictEqual(U.isNewer('v1.0.0', '1.0.0'), false);
assert.strictEqual(U.isNewer('0.9.9', '1.0.0'), false);
assert.strictEqual(U.isNewer('2.0', '1.9.9'), true);

// 2. Solo se aceptan descargas de las Releases de este repositorio
assert.ok(U.validDownload(U.DL_PREFIX + 'v1.0.0/' + U.winZipName('1.0.0')));
assert.ok(!U.validDownload('https://github.com/otro/repo/releases/download/v1.0.0/x.zip'));
assert.ok(!U.validDownload('https://evil.example.com/' + U.DL_PREFIX));

// 3. Plan B: leer la versión de la página web y deducir los archivos
assert.strictEqual(U.tagFromHtml('<a href="/alegon-cpu/Temario-Presidencia-App/releases/tag/v1.2.3">'), 'v1.2.3');
assert.strictEqual(U.tagFromHtml('nada'), null);
const as = U.assetsFromTag('v1.2.3');
assert.strictEqual(as[0].name, 'Temario-Presidencia-1.2.3-Windows.zip');
assert.strictEqual(as[1].name, 'Temario-Presidencia-1.2.3-Windows.zip.sha256');
assert.ok(as.every(a => U.validDownload(a.browser_download_url)));

// 4. Huella SHA-256
const h = 'a'.repeat(64);
assert.strictEqual(U.shaFromText(h + '  Temario-Presidencia-1.0.0-Windows.zip\n'), h);
assert.strictEqual(U.shaFromText('sin huella'), null);

// 5. La versión está en las novedades de la app y en el CHANGELOG
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
assert.ok(html.includes(`["${pkg.version}",`), 'index.html no tiene las novedades de la ' + pkg.version);
assert.ok(new RegExp('^v' + pkg.version.replace(/\./g, '\\.') + '\\b', 'm').test(fs.readFileSync(path.join(__dirname, 'CHANGELOG.txt'), 'utf8')), 'CHANGELOG.txt no tiene la v' + pkg.version);

// 6. El código de la página no tiene errores de sintaxis
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
assert.ok(scripts.length >= 1);
for (const s of scripts) new vm.Script(s);

// 7. Los 115 temas están, sin números repetidos ni huecos (0 a 114)
const nums = [...html.matchAll(/^\[(\d+),"/gm)].map(m => +m[1]).concat([0]);
const uniq = [...new Set(nums)].sort((a, b) => a - b);
assert.strictEqual(uniq.length, 115, 'temas: ' + uniq.length);
assert.deepStrictEqual(uniq, Array.from({ length: 115 }, (_, i) => i));

// 8. Contenido del Tema 0: un texto para cada uno de los 36 apartados del índice
{
  const win = {}, files = [...html.matchAll(/<script src="(temas\/[^"]+)"><\/script>/g)].map(m => m[1]);
  assert.ok(files.length >= 5, 'faltan archivos del tema 0 en index.html');
  for (const f of files) vm.runInNewContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), { window: win }, { filename: f });
  const C = win.TEMARIO && win.TEMARIO[0];
  assert.ok(C, 'temas/tema-0.js no define TEMARIO[0]');
  const codes = [...html.matchAll(/\["(0\.\d+)","/g)].map(m => m[1]);
  assert.strictEqual(codes.length, 36, 'apartados en el índice: ' + codes.length);
  for (const c of codes) {
    assert.ok(C.ap[c] && C.ap[c].length > 2000, 'falta o es muy corto el apartado ' + c);
    assert.ok(/Comprueba que lo entiendes/.test(C.ap[c]), 'el apartado ' + c + ' no tiene preguntas de comprobación');
  }
  assert.strictEqual(Object.keys(C.ap).length, 36);
  assert.strictEqual(C.preguntas.length, 25);
  assert.strictEqual(C.tarjetas.length, 30);
  assert.strictEqual(C.resumen.length, 5);
  for (const [q, a] of [...C.preguntas, ...C.tarjetas]) assert.ok(q && a, 'pregunta o tarjeta vacía');
  assert.ok(!/`/.test(Object.values(C.ap).join('')), 'comilla invertida en el contenido');
  // Tests de bloque: uno por bloque del índice, 12 preguntas con 4 opciones, respuesta válida y explicación
  const groups = [...html.matchAll(/^\["([^"]+)",\[\["0\.\d+"/gm)].map(m => m[1]);
  assert.strictEqual(C.tests.length, groups.length, 'un test por bloque');
  C.tests.forEach(([name, qs], i) => {
    assert.strictEqual(name, groups[i], 'nombre del test ' + i);
    assert.strictEqual(qs.length, 12, 'preguntas en ' + name);
    for (const q of qs) { assert.ok(q.q && q.e && q.o.length === 4 && q.o.every(Boolean), 'pregunta incompleta: ' + q.q); assert.ok(q.c >= 0 && q.c < 4); assert.strictEqual(new Set(q.o).size, 4, 'opciones repetidas: ' + q.q); }
  });
  assert.ok(C.terminos.length >= 40, 'glosario emergente corto');
  for (const [t, d] of C.terminos) assert.ok(t && d && !t.includes('/'), 'término mal: ' + t);
}

// 9. Bloque I · Tema 1: 32 apartados en 9 partes, tests por parte y glosario
{
  const win = {}, files = [...html.matchAll(/<script src="(temas\/[^"]+)"><\/script>/g)].map(m => m[1]);
  for (const f of files) vm.runInNewContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), { window: win }, { filename: f });
  const C = win.TEMARIO[1];
  assert.ok(C && C.parts, 'falta el Tema 1');
  const codes = C.parts.flatMap(g => g[1].map(it => it[0]));
  assert.strictEqual(codes.length, 32, 'apartados del Tema 1: ' + codes.length);
  assert.strictEqual(new Set(codes).size, 32);
  for (const c of codes) {
    assert.ok(/^1\.\d+$/.test(c), 'código raro ' + c);
    assert.ok(C.ap[c] && C.ap[c].length > 2000, 'falta o es corto el apartado ' + c + ' (' + (C.ap[c] || '').length + ')');
    assert.ok(/#### Comprueba que lo entiendes/.test(C.ap[c]), 'sin comprobación: ' + c);
  }
  assert.strictEqual(Object.keys(C.ap).length, 32);
  assert.strictEqual(C.tests.length, C.parts.length, 'un test por parte');
  C.tests.forEach(([name, qs], i) => {
    assert.strictEqual(name, C.parts[i][0], 'nombre del test ' + i);
    assert.strictEqual(qs.length, 12, 'preguntas en ' + name);
    for (const q of qs) { assert.ok(q.q && q.e && q.o.length === 4 && q.o.every(Boolean), 'pregunta incompleta: ' + q.q); assert.strictEqual(new Set(q.o).size, 4, 'opciones repetidas: ' + q.q); }
  });
  assert.strictEqual(C.resumen.length, 5);
  assert.ok(C.glosario.length >= 50 && C.terminos.length >= 40 && C.preguntas.length >= 20 && C.tarjetas.length >= 30);
  assert.ok(!/`/.test(Object.values(C.ap).join('')), 'comilla invertida en el contenido');
  const words = Object.values(C.ap).join(' ').split(/\s+/).length;
  console.log('Tema 1: ' + words + ' palabras en ' + codes.length + ' apartados');
}

console.log('Pruebas OK (versión ' + pkg.version + ')');
