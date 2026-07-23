# Despliegue en Railway

## Requisitos previos
- Cuenta en [railway.app](https://railway.app)
- Git instalado
- Cuenta en GitHub (Railway lee el código desde ahí)

---

## Paso 1 — Subir el código a GitHub

```bash
# En la carpeta del proyecto (flota-trucks-v47)
git init
git add .
git commit -m "Mi Flota v1.47"
git branch -M main

# Crea un repo en github.com y luego:
git remote add origin https://github.com/TU_USUARIO/mi-flota.git
git push -u origin main
```

---

## Paso 2 — Crear el proyecto en Railway

1. Ve a [railway.app](https://railway.app) → **New Project**
2. Selecciona **Deploy from GitHub repo**
3. Conecta tu cuenta de GitHub si no lo has hecho
4. Selecciona el repositorio `mi-flota`
5. Railway detectará el `Dockerfile` automáticamente

---

## Paso 3 — Añadir el volumen persistente

**Esto es crítico** — sin volumen, la base de datos y las fotos se borran en cada deploy.

1. En tu proyecto Railway → selecciona el servicio
2. Ve a la pestaña **Volumes**
3. Pulsa **+ Add Volume**
4. Configura:
   - **Mount Path**: `/data`
   - **Size**: 1 GB (ampliable después)
5. Pulsa **Save** — Railway reiniciará el servicio

---

## Paso 4 — Variables de entorno

Railway asigna `PORT` automáticamente. Las demás ya están en el Dockerfile, pero puedes sobreescribirlas en:

**Settings → Variables**

```
DB_PATH=/data/flota.db
UPLOAD_DIR=/data/uploads
NODE_ENV=production
```

---

## Paso 5 — Dominio público

1. En tu servicio → pestaña **Settings**
2. Pulsa **Generate Domain**
3. Railway te dará una URL tipo `mi-flota-production.up.railway.app`

---

## Actualizaciones

Cada vez que hagas `git push`, Railway redespliega automáticamente:

```bash
# Después de modificar el código:
git add .
git commit -m "Descripción del cambio"
git push
```

---

## Precios Railway (julio 2025)

| Plan | Precio | RAM | CPU | Disco |
|------|--------|-----|-----|-------|
| Hobby | $5/mes | 512MB | 0.5 vCPU | + volumen |
| Pro | $20/mes | 8GB | 8 vCPU | + volumen |
| Volumen 1GB | ~$0.25/mes | — | — | persistente |

Para esta app, el plan **Hobby ($5/mes) + 1GB de volumen** es más que suficiente.

---

## Diferencias respecto al NAS

| Característica | NAS (local) | Railway |
|---|---|---|
| Acceso | Solo red local | Desde cualquier lugar |
| Precio | Ya lo tienes | ~$5/mes |
| Fotos | Persistentes | Persistentes (con volumen) |
| Backups | Manual | Manual (export ZIP) |
| SSL/HTTPS | No | Sí (automático) |
| Uptime | Depende del NAS | 99.9% |
