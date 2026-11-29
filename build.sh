#!/usr/bin/env bash
# Construye el paquete de Windows a partir del código (se usa aquí y en GitHub Actions).
#   bash build.sh   ->   Temario-Presidencia-<versión>-Windows.zip
set -euo pipefail
cd "$(dirname "$0")"
VER=$(node -p "require('./package.json').version")
# Las novedades de la app (index.html) y el CHANGELOG tienen que tener esta versión
grep -q "\[\"$VER\"," index.html || { echo "index.html no tiene las novedades de la $VER (NOVEDADES)" >&2; exit 1; }
grep -q "^v$VER\b" CHANGELOG.txt || { echo "CHANGELOG.txt no tiene la v$VER" >&2; exit 1; }
rm -rf dist
npx --no-install electron-packager . "Temario Presidencia" --platform=win32 --arch=x64 \
  --electron-version="$(node -p "require('electron/package.json').version")" \
  --app-version="$VER" --out=dist --overwrite --asar --app-copyright="Temario Presidencia" \
  --ignore='^[/\\]dist' --ignore='^[/\\]\.github' --ignore='^[/\\]build\.sh$' --ignore='^[/\\]release-notes\.sh$' \
  --ignore='^[/\\]README\.md$' --ignore='^[/\\]\.gitignore$' --ignore='^[/\\]test-app\.js$' \
  --ignore='^[/\\]LEEME\.txt$' --ignore='^[/\\]CHANGELOG\.txt$' --ignore='\.zip$' --ignore='\.sha256$' --ignore='^[/\\]notes\.md$' >&2
cp LEEME.txt CHANGELOG.txt "dist/Temario Presidencia-win32-x64/"
mv "dist/Temario Presidencia-win32-x64" "dist/Temario Presidencia"
F="Temario-Presidencia-$VER-Windows.zip"
rm -f "$F"
(cd dist && zip -qr9 "../$F" "Temario Presidencia")
echo "$F"
