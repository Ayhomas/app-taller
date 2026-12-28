const CACHE_NAME = 'taller-pro-v8';

// Rutas relativas para GitHub Pages
const ASSETS = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

// Instalar
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('Cache abierto');
                return cache.addAll(ASSETS);
            })
            .catch((err) => {
                console.error('Error al cachear:', err);
            })
    );
    self.skipWaiting();
});

// Activar - limpiar caches antiguas
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames
                    .filter((name) => name !== CACHE_NAME)
                    .map((name) => {
                        console.log('Borrando cache antigua:', name);
                        return caches.delete(name);
                    })
            );
        })
    );
    self.clients.claim();
});

// Fetch - estrategia inteligente
self.addEventListener('fetch', (event) => {
    const url = event.request.url;
    
    // NO cachear llamadas a Firebase ni servicios externos
    if (url.includes('firestore.googleapis.com') || 
        url.includes('firebase') || 
        url.includes('googleapis.com') ||
        url.includes('gstatic.com') ||
        url.includes('cdnjs.cloudflare.com')) {
        event.respondWith(fetch(event.request));
        return;
    }
    
    // Para el resto: Network First, luego Cache
    event.respondWith(
        fetch(event.request)
            .then((response) => {
                // Si la respuesta es válida, guardar en cache
                if (response && response.status === 200) {
                    const responseToCache = response.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(event.request, responseToCache);
                    });
                }
                return response;
            })
            .catch((err) => {
                // Si falla la red, intentar desde cache
                console.log('Network failed, trying cache for:', event.request.url);
                return caches.match(event.request).then((cachedResponse) => {
                    if (cachedResponse) {
                        return cachedResponse;
                    }
                    // Si no hay cache, devolver index.html como fallback
                    if (event.request.mode === 'navigate') {
                        return caches.match('./index.html');
                    }
                    return new Response('Sin conexión', { status: 503 });
                });
            })
    );
});