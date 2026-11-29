#!/usr/bin/env bash
# Saca del CHANGELOG las novedades de la versión actual y añade cómo instalarla.
set -euo pipefail
cd "$(dirname "$0")"
VER=$(node -p "require('./package.json').version")
echo "Novedades de la $VER:"
awk -v a="v$VER" '
  /^v[0-9]/ { if (on) exit; if ($1==a) { on=1; getline; next } }
  on { print }' CHANGELOG.txt | sed -e '/^[[:space:]]*$/d'
cat <<'TXT'

La app se actualiza sola: al abrirla te avisará de esta versión («Descargar y reiniciar»), o se instalará al cerrarla si elegiste «Más tarde».

Si es la primera vez (Windows):
- Descarga «Temario-Presidencia-…-Windows.zip» en Assets, abajo.
- Clic derecho > «Extraer todo…» y guárdalo, por ejemplo, en Documentos. No lo abras desde dentro del zip.
- Abre «Temario Presidencia.exe». Si sale «Windows protegió su PC»: «Más información» > «Ejecutar de todas formas».

Tu progreso y tus notas se guardan aparte del programa y no se tocan al actualizar.
TXT
