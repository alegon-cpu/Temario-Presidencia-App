# Temario Presidencia

App de escritorio para Windows con el temario y el plan de formación para entender cómo gobernar España: Plan 0, índice de 115 temas, una página por tema, libreta, marcadores, tarjetas con repaso espaciado, pestañas, bandeja del sistema, avisos y exportación a PDF/Word.

Los datos del usuario se guardan en `Documentos\Temario Presidencia` (`datos.json`, `libreta.json`, `Copias\`, `Libreta\*.md`).

## Publicar una versión

1. Cambia el número de versión en `package.json` (es el que manda).
2. Añade las novedades en `index.html` (`NOVEDADES`, arriba del todo) y en `CHANGELOG.txt`.
3. Sube a `main`. GitHub Actions (`.github/workflows/release.yml`) pasa `test-app.js`, construye en Windows (`node build.js --instalador`) el `.zip` (para las actualizaciones), el instalador `.exe` y sus `.sha256`, y crea la Release `vX.Y.Z`.
4. Comprueba que ha terminado: `gh run list`.

Si subes código sin cambiar la versión, no se publica nada.

## Cómo se actualiza sola

- Mira si hay versión nueva al abrirse, cada 5 minutos, al volver a la ventana (si han pasado 2 minutos) y desde «Buscar actualizaciones».
- Pregunta a la API de GitHub; si está bloqueada (60 consultas por hora en redes compartidas), lee la página «latest».
- Descarga el zip (solo de las Releases de este repo), comprueba la SHA-256, lo descomprime en Temp y abre la versión nueva con `--tp-install`, que espera a que se cierre la vieja, copia los archivos y vuelve a abrir la app.
- Registro: `%TEMP%\temario-presidencia-update\update.log`.
