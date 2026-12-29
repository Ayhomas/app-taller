// ✅ CORRECCIÓN 2: Versión actualizada y lista de assets segura
const CACHE_NAME = 'taller-pro-v12';

// Se eliminaron los iconos de la lista estricta de caché. 
// Si faltan en GitHub, el SW se instalará igual y el navegador los pedirá por red.
const ASSETS = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './manifest.json'
];

const NO_CACHE_DOMAINS = [
    'firestore.googleapis.com',
    'firebase.googleapis.com',
    'firebase',
    'googleapis.com',
    'gstatic.com',
    'cdnjs.cloudflare.com',
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com'
];

self.addEventListener('install', (event) => {
    console.log('[SW] Instalando...');
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('[SW] Cache abierto:', CACHE_NAME);
                return cache.addAll(ASSETS);
            })
            .then(() => {
                console.log('[SW] ✅ Archivos cacheados correctamente');
            })
            .catch((err) => {
                console.error('[SW] ❌ Error al cachear:', err);
            })
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    console.log('[SW] Activando...');
    event.waitUntil(
        caches.keys()
            .then((cacheNames) => {
                return Promise.all(
                    cacheNames
                        .filter((name) => name !== CACHE_NAME)
                        .map((name) => {
                            console.log('[SW] 🗑️ Borrando cache antigua:', name);
                            return caches.delete(name);
                        })
                );
            })
            .then(() => {
                console.log('[SW] ✅ Activado y caches limpiadas');
            })
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    const url = event.request.url;
    
    const shouldSkipCache = NO_CACHE_DOMAINS.some(domain => url.includes(domain));
    if (shouldSkipCache) {
        event.respondWith(fetch(event.request));
        return;
    }
    
    if (event.request.method !== 'GET') {
        event.respondWith(fetch(event.request));
        return;
    }
    
    event.respondWith(
        fetch(event.request)
            .then((response) => {
                if (response && response.status === 200 && response.type === 'basic') {
                    const responseToCache = response.clone();
                    caches.open(CACHE_NAME)
                        .then((cache) => {
                            cache.put(event.request, responseToCache);
                        })
                        .catch((err) => {
                            console.warn('[SW] No se pudo guardar en cache:', err);
                        });
                }
                return response;
            })
            .catch((err) => {
                console.log('[SW] 📴 Red falló, usando cache para:', url);
                return caches.match(event.request)
                    .then((cachedResponse) => {
                        if (cachedResponse) {
                            return cachedResponse;
                        }
                        if (event.request.mode === 'navigate') {
                            return caches.match('./index.html')
                                .then((indexResponse) => {
                                    if (indexResponse) return indexResponse;
                                    return new Response(
                                        '<html><body><h1>Sin conexión</h1><p>Taller Pro necesita internet la primera vez.</p></body></html>',
                                        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
                                    );
                                });
                        }
                        return new Response('Sin conexión', { status: 503, statusText: 'Service Unavailable' });
                    });
            })
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
    if (event.data && event.data.type === 'CLEAR_CACHE') {
        event.waitUntil(
            caches.keys().then((cacheNames) => {
                return Promise.all(cacheNames.map((name) => caches.delete(name)));
            }).then(() => {
                console.log('[SW] ✅ Cache limpiada manualmente');
            })
        );
    }
});

console.log('[SW] Service Worker cargado - Versión:', CACHE_NAME);