#!/usr/bin/env bash
# Saca del CHANGELOG las novedades de la versión actual y añade cómo instalarla.
set -euo pipefail
cd "$(dirname "$0")"
VER=$(node -p "require('./package.json').version")
echo "Novedades de la $VER:"
awk -v a="v$VER" '
  /^v[0-9]/ { if (on) exit; if ($1==a) { on=1; next } }
  on { print }' CHANGELOG.txt | sed -e '/^[[:space:]]*$/d'
cat <<'TXT'

La app se actualiza sola: al abrirla te avisará de esta versión («Descargar y reiniciar»), o se instalará al cerrarla si elegiste «Más tarde».

Si es la primera vez (Windows):
- Descarga «Temario-Presidencia-…-Instalador.exe» en Assets, abajo, y ábrelo. Se instala solo, crea accesos directos en el escritorio y en el menú Inicio, y se desinstala desde Configuración > Aplicaciones.
- Si sale «Windows protegió su PC»: «Más información» > «Ejecutar de todas formas».
- ¿Prefieres no instalar nada? Descarga el «…-Windows.zip», extráelo (clic derecho > Extraer todo) y abre «Temario Presidencia.exe».

Tus datos están en Documentos\Temario Presidencia y no se tocan al actualizar ni al desinstalar.
TXT
