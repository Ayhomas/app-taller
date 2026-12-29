// ============================================
// 🔧 SERVICE WORKER - TALLER PRO MANAGER
// ============================================
// Versión de caché (cambiar para forzar actualización)
const CACHE_NAME = 'taller-pro-v10';

// Archivos que se cachearán para funcionar offline
const ASSETS = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

// Dominios que NO deben cachearse (siempre de la red)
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

// ============================================
// INSTALACIÓN: Cachear archivos principales
// ============================================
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
    
    // Activar inmediatamente sin esperar
    self.skipWaiting();
});

// ============================================
// ACTIVACIÓN: Limpiar caches antiguas
// ============================================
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
    
    // Tomar control de todas las pestañas inmediatamente
    self.clients.claim();
});

// ============================================
// FETCH: Estrategia Network First con fallback a Cache
// ============================================
self.addEventListener('fetch', (event) => {
    const url = event.request.url;
    
    // 1. NO cachear llamadas a Firebase ni servicios externos
    const shouldSkipCache = NO_CACHE_DOMAINS.some(domain => url.includes(domain));
    if (shouldSkipCache) {
        event.respondWith(fetch(event.request));
        return;
    }
    
    // 2. Solo cachear peticiones GET
    if (event.request.method !== 'GET') {
        event.respondWith(fetch(event.request));
        return;
    }
    
    // 3. Estrategia: Network First, luego Cache
    event.respondWith(
        fetch(event.request)
            .then((response) => {
                // Si la respuesta es válida, actualizar cache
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
                // Si falla la red, intentar desde cache
                console.log('[SW] 📴 Red falló, usando cache para:', url);
                
                return caches.match(event.request)
                    .then((cachedResponse) => {
                        // Si hay cache, devolverla
                        if (cachedResponse) {
                            return cachedResponse;
                        }
                        
                        // Si es navegación, devolver index.html como fallback
                        if (event.request.mode === 'navigate') {
                            return caches.match('./index.html')
                                .then((indexResponse) => {
                                    if (indexResponse) return indexResponse;
                                    return new Response(
                                        '<html><body><h1>Sin conexión</h1><p>Taller Pro necesita internet la primera vez.</p></body></html>',
                                        { 
                                            status: 503, 
                                            headers: { 'Content-Type': 'text/html; charset=utf-8' } 
                                        }
                                    );
                                });
                        }
                        
                        // Para otros recursos, respuesta de error
                        return new Response('Sin conexión', { 
                            status: 503,
                            statusText: 'Service Unavailable'
                        });
                    });
            })
    );
});

// ============================================
// MENSAJES: Permitir forzar actualización desde la app
// ============================================
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
    
    if (event.data && event.data.type === 'CLEAR_CACHE') {
        event.waitUntil(
            caches.keys().then((cacheNames) => {
                return Promise.all(
                    cacheNames.map((name) => caches.delete(name))
                );
            }).then(() => {
                console.log('[SW] ✅ Cache limpiada manualmente');
            })
        );
    }
});

console.log('[SW] Service Worker cargado - Versión:', CACHE_NAME);