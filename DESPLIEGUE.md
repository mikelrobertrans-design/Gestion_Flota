# Guía de despliegue — Gestor de Flota en Raspberry Pi

## Requisitos previos

- Raspberry Pi 4 (o superior) con Raspberry Pi OS (Lite recomendado)
- Acceso SSH o teclado/pantalla conectados
- Conexión a internet (solo durante la instalación)

---

## Paso 1 — Preparar la Raspberry Pi

Abre un terminal en la Pi (o conéctate por SSH desde tu ordenador):

```bash
ssh pi@<IP_DE_TU_PI>
```

Actualiza el sistema:

```bash
sudo apt update && sudo apt upgrade -y
```

---

## Paso 2 — Instalar Node.js

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

Verifica que se instaló correctamente:

```bash
node --version   # debe mostrar v20.x.x o superior
npm --version
```

---

## Paso 3 — Copiar el proyecto a la Pi

**Opción A — Desde tu ordenador por SCP:**

```bash
# Ejecuta esto en tu ordenador (no en la Pi)
scp -r flota-trucks/ pi@<IP_DE_TU_PI>:/home/pi/
```

**Opción B — Con USB:**
Copia la carpeta `flota-trucks` a un USB, conéctalo a la Pi y cópiala:

```bash
cp -r /media/pi/NOMBRE_USB/flota-trucks /home/pi/
```

---

## Paso 4 — Instalar dependencias

```bash
cd /home/pi/flota-trucks
npm install
```

Esto instalará Express y better-sqlite3 automáticamente.

---

## Paso 5 — Probar que funciona

```bash
node src/server.js
```

Deberías ver:
```
Servidor corriendo en http://0.0.0.0:3000
Base de datos: /home/pi/flota-trucks/data/flota.db
```

Abre un navegador en cualquier dispositivo de tu red y entra en:

```
http://<IP_DE_TU_PI>:3000
```

Si funciona, para el servidor con `Ctrl + C` y continúa al paso 6.

---

## Paso 6 — Configurar arranque automático

Para que el servidor se inicie solo cada vez que la Pi arranque:

```bash
# Copia el archivo de servicio
sudo cp /home/pi/flota-trucks/flota.service /etc/systemd/system/

# Activa el servicio
sudo systemctl enable flota
sudo systemctl start flota

# Comprueba que está funcionando
sudo systemctl status flota
```

Debes ver `Active: active (running)` en verde.

---

## Paso 7 — Encontrar la IP de tu Pi

Para saber desde qué dirección acceder:

```bash
hostname -I
```

Anota esa IP (ej: `192.168.1.42`). Desde cualquier dispositivo de tu red Wi-Fi entra en:

```
http://192.168.1.42:3000
```

**Consejo:** Asigna una IP fija a la Pi en la configuración de tu router (reserva DHCP por MAC address) para que siempre tenga la misma dirección.

---

## Comandos útiles

| Acción | Comando |
|--------|---------|
| Ver estado del servidor | `sudo systemctl status flota` |
| Reiniciar el servidor | `sudo systemctl restart flota` |
| Parar el servidor | `sudo systemctl stop flota` |
| Ver logs en tiempo real | `sudo journalctl -u flota -f` |
| Ver logs recientes | `sudo journalctl -u flota -n 50` |

---

## Dónde se guardan los datos

La base de datos SQLite se guarda en:

```
/home/pi/flota-trucks/data/flota.db
```

**Copia de seguridad** — Para hacer una copia de seguridad de todos tus datos:

```bash
cp /home/pi/flota-trucks/data/flota.db ~/flota_backup_$(date +%Y%m%d).db
```

---

## Acceso desde el móvil

Una vez en marcha, puedes usar la aplicación desde cualquier dispositivo conectado a tu red Wi-Fi: ordenador, móvil o tablet. Solo necesitas el navegador, no hace falta instalar nada.

Para acceso más cómodo desde el móvil, añade la página a la pantalla de inicio desde el menú del navegador ("Añadir a pantalla de inicio").

---

## Despliegue con Docker (NAS Synology / cualquier servidor)

### Primera vez

```bash
# 1. Crear las carpetas de datos ANTES de arrancar
./init-data.sh

# 2. Construir y arrancar
docker compose up -d --build
```

> **Importante:** Si saltas el paso 1, Docker crea `./data` como `root` y el contenedor no podrá escribir la base de datos ni las fotos.

### Actualizaciones

```bash
docker compose down
docker compose up -d --build
```

### Ver logs

```bash
docker compose logs -f flota
```

### Estructura de carpetas generada

```
./data/
  flota.db          ← base de datos SQLite
  uploads/          ← fotos adjuntas a tareas
```

Ambas carpetas se montan como volumen — persisten aunque borres y reconstruyas el contenedor.
