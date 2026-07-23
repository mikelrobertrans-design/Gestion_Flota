// ── Versión del SW — incrementar para forzar reinstalación y nuevo precacheo ──
const SW_VERSION    = 'v6';
const CACHE_SHELL   = `flota-shell-${SW_VERSION}`;
const CACHE_API     = `flota-api-${SW_VERSION}`;

// Archivos del shell que se precargan en install — deben estar disponibles offline
const SHELL_FILES = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// Rutas del API que se precargan para que haya datos offline desde el primer uso
const API_PREFETCH = [
  '/api/vehicles',
  '/api/suppliers',
];

// ── INSTALL ───────────────────────────────────────────────────────────────────
// Cachea shell + datos del API. Usa Promise.allSettled para que un fallo
// individual no impida que el SW se instale.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const shellCache = await caches.open(CACHE_SHELL);
    const apiCache   = await caches.open(CACHE_API);

    // Shell — fetch con cache: 'reload' para saltarse el caché del navegador
    await Promise.allSettled(
      SHELL_FILES.map(url =>
        fetch(url, { cache: 'reload' })
          .then(res => { if (res.ok) return shellCache.put(url, res); })
          .catch(() => {})
      )
    );

    // API — intentar precargar datos, no es crítico si falla (sin red)
    await Promise.allSettled(
      API_PREFETCH.map(url =>
        fetch(url)
          .then(res => { if (res.ok) return apiCache.put(url, res.clone()); })
          .catch(() => {})
      )
    );

    // Activar inmediatamente sin esperar a que cierren las pestañas
    await self.skipWaiting();
    console.log(`[SW ${SW_VERSION}] Instalado y cacheado`);
  })());
});

// ── ACTIVATE ──────────────────────────────────────────────────────────────────
// Elimina cachés de versiones anteriores y toma control de todos los clientes.
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(k => k !== CACHE_SHELL && k !== CACHE_API)
        .map(k => { console.log(`[SW] Borrando caché antiguo: ${k}`); return caches.delete(k); })
    );
    await self.clients.claim();
    console.log(`[SW ${SW_VERSION}] Activado, controlando todos los clientes`);
  })());
});

// ── FETCH ─────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);

  // Solo interceptar peticiones al mismo origen
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    e.respondWith(handleApi(e.request));
  } else {
    e.respondWith(handleShell(e.request));
  }
});

// API: network-first con fallback a caché, actualiza caché en cada éxito
async function handleApi(request) {
  try {
    const res = await fetchWithTimeout(request.clone(), 6000);
    if (res.ok) {
      const cache = await caches.open(CACHE_API);
      await cache.put(request, res.clone());
    }
    return res;
  } catch (_) {
    const cached = await caches.match(request, { cacheName: CACHE_API });
    if (cached) {
      console.log(`[SW] Offline — sirviendo desde caché: ${request.url}`);
      return cached;
    }
    return new Response(
      JSON.stringify({ error: 'offline', cached: false }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

// Shell: cache-first estricto — si está en caché lo sirve SIN intentar red
// Actualiza en background SOLO si ya tiene la respuesta guardada (no race condition)
async function handleShell(request) {
  // Buscar en caché con fallback a /index.html para rutas SPA
  const cached =
    await caches.match(request, { cacheName: CACHE_SHELL }) ||
    await caches.match('/index.html', { cacheName: CACHE_SHELL });

  if (cached) {
    // Actualizar en background sin bloquear — solo si hay red
    updateShellInBackground(request);
    return cached;
  }

  // No está en caché — intentar red
  try {
    const res = await fetchWithTimeout(request.clone(), 8000);
    if (res.ok) {
      const cache = await caches.open(CACHE_SHELL);
      await cache.put(request, res.clone());
    }
    return res;
  } catch (_) {
    // Último recurso: página de error offline
    return offlinePage();
  }
}

function updateShellInBackground(request) {
  // No await — fire and forget
  fetch(request.clone())
    .then(async res => {
      if (res.ok && res.type === 'basic') {
        const cache = await caches.open(CACHE_SHELL);
        await cache.put(request, res);
      }
    })
    .catch(() => {});
}

function fetchWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(request)
      .then(r => { clearTimeout(t); resolve(r); })
      .catch(e => { clearTimeout(t); reject(e); });
  });
}

function offlinePage() {
  return new Response(
    `<!DOCTYPE html><html lang="es"><head>
    <meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Sin conexión — Mi Flota</title>
    <style>
      body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;
           min-height:100vh;background:#f5f4f0;margin:0;text-align:center}
      .box{max-width:320px;padding:2rem}
      .icon{font-size:52px;margin-bottom:1rem}
      .h{font-size:20px;font-weight:600;color:#2c2c2a;margin-bottom:.5rem}
      .p{font-size:14px;color:#6b6965;line-height:1.5;margin-bottom:1.5rem}
      .note{font-size:12px;color:#9b9895;margin-bottom:1.5rem}
      button{background:#185FA5;color:white;border:none;padding:10px 22px;
             border-radius:8px;font-size:14px;cursor:pointer;font-family:inherit}
    </style>
    </head><body><div class="box">
      <div class="icon">📶</div>
      <div class="h">Sin conexión</div>
      <div class="p">No se puede acceder al servidor.<br>Conecta al WiFi donde está el NAS.</div>
      <div class="note">Si ya abriste la app conectado antes,<br>prueba a recargar — los datos pueden estar guardados.</div>
      <button onclick="location.reload()">Reintentar</button>
    </div></body></html>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

// ── Background Sync ───────────────────────────────────────────────────────────
self.addEventListener('sync', e => {
  if (e.tag === 'flota-sync') {
    e.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true, type: 'window' })
        .then(clients => clients.forEach(c => c.postMessage({ type: 'SYNC_QUEUE' })))
    );
  }
});

// ── Messages ──────────────────────────────────────────────────────────────────
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
