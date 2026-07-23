#!/bin/sh
# Ejecutar una vez antes de docker compose up
# Crea las carpetas de datos con los permisos correctos
mkdir -p ./data/uploads
chmod -R 755 ./data
echo "✓ Carpeta ./data/uploads creada"
