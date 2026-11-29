# Temario Presidencia

App de escritorio para Windows con el temario y el plan de formación para entender cómo gobernar España: Plan 0, índice de 115 temas y una página por tema, con progreso y notas.

## Publicar una versión

1. Cambia el número de versión en `package.json` (es el que manda).
2. Añade las novedades en `index.html` (`NOVEDADES`, arriba del todo) y en `CHANGELOG.txt`.
3. Sube a `main`. GitHub Actions (`.github/workflows/release.yml`) construye el `.zip` de Windows y su `.sha256`, pasa `test-app.js` y crea la Release `vX.Y.Z`.
4. Comprueba que ha terminado: `gh run list`.

Si subes código sin cambiar la versión, no se publica nada.

## Cómo se actualiza sola

- Mira si hay versión nueva al abrirse, cada 5 minutos, al volver a la ventana (si han pasado 2 minutos) y desde «Buscar actualizaciones».
- Pregunta a la API de GitHub; si está bloqueada (60 consultas por hora en redes compartidas), lee la página «latest».
- Descarga el zip (solo de las Releases de este repo), comprueba la SHA-256, lo descomprime en Temp y abre la versión nueva con `--tp-install`, que espera a que se cierre la vieja, copia los archivos y vuelve a abrir la app.
- Registro: `%TEMP%\temario-presidencia-update\update.log`.
