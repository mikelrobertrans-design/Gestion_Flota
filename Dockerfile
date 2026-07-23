# ── Stage 1: build (con herramientas de compilación para better-sqlite3) ────────
FROM node:20-alpine AS deps

WORKDIR /app

# Dependencias de compilación para mejor-sqlite3 (módulo nativo C++)
RUN apk add --no-cache python3 make g++

COPY package*.json ./
#RUN npm ci --production
RUN npm install --omit=dev

# ── Stage 2: runtime (imagen limpia, sin herramientas de build) ──────────────────
FROM node:20-alpine AS runtime

WORKDIR /app

# Copiar node_modules ya compilados
COPY --from=deps /app/node_modules ./node_modules

# Copiar código de la aplicación
COPY src/ ./src/
COPY public/ ./public/

# Crear directorios de datos con permisos para usuario node
RUN mkdir -p /data/uploads && chown -R node:node /data

# Variables de entorno por defecto
# Railway sobreescribe PORT automáticamente
ENV PORT=3000
ENV DB_PATH=/data/flota.db
ENV UPLOAD_DIR=/data/uploads
ENV NODE_ENV=production

EXPOSE 3000

# Ejecutar como usuario no-root
USER node

CMD ["node", "src/server.js"]
