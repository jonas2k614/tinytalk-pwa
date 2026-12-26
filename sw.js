/**
 * TinyTalk Service Worker — Split Caching Strategy
 * - Non-GET / non-HTTP(S) / cross-origin: Pass-through
 * - ./assets/ images & icons (.svg, .png, .webp, .ico): Cache-First
 * - App shell, JS/CSS, vocab JSON, manifest: Network-First with 2000ms AbortController timeout
 */

const CACHE_NAME = 'tinytalk-v2';
const NETWORK_TIMEOUT_MS = 2000;

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/app.js',
  './js/audio.js',
  './js/game.js',
  './js/storage.js',
  './data/vocab_db.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
  // Fruits
  './assets/images/apple.svg',
  './assets/images/banana.svg',
  './assets/images/grape.svg',
  './assets/images/peach.svg',
  './assets/images/strawberry.svg',
  './assets/images/watermelon.svg',
  // Animals
  './assets/images/bear.svg',
  './assets/images/cat.svg',
  './assets/images/dog.svg',
  './assets/images/elephant.svg',
  './assets/images/fish.svg',
  './assets/images/rabbit.svg',
  // Colors
  './assets/images/red.svg',
  './assets/images/blue.svg',
  './assets/images/yellow.svg',
  './assets/images/green.svg',
  './assets/images/orange.svg',
  './assets/images/purple.svg',
  // Daily
  './assets/images/car.svg',
  './assets/images/book.svg',
  './assets/images/sun.svg',
  './assets/images/hat.svg',
  './assets/images/milk.svg',
  './assets/images/tree.svg',
  // Vehicles
  './assets/images/boat.svg',
  './assets/images/firetruck.svg',
  './assets/images/helicopter.svg',
  './assets/images/plane.svg',
  './assets/images/rocket.svg',
  './assets/images/train.svg',
  // Food
  './assets/images/cake.svg',
  './assets/images/egg.svg',
  './assets/images/icecream.svg',
  './assets/images/noodle.svg',
  './assets/images/pizza.svg',
  './assets/images/rice.svg',
  // Nature
  './assets/images/cloud.svg',
  './assets/images/flower.svg',
  './assets/images/leaf.svg',
  './assets/images/moon.svg',
  './assets/images/rain.svg',
  './assets/images/star.svg',
  // Body
  './assets/images/ear.svg',
  './assets/images/foot.svg',
  './assets/images/hand.svg',
  './assets/images/mouth.svg',
  './assets/images/nose.svg',
  './assets/images/teeth.svg',
  // Toys
  './assets/images/ball.svg',
  './assets/images/drum.svg',
  './assets/images/kite.svg',
  './assets/images/puzzle.svg',
  './assets/images/robot.svg',
  './assets/images/yoyo.svg',
  // Numbers
  './assets/images/one.svg',
  './assets/images/two.svg',
  './assets/images/three.svg',
  './assets/images/four.svg',
  './assets/images/five.svg',
  './assets/images/six.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isStaticImageAsset(pathname) {
  return (
    pathname.includes('/assets/') &&
    /\.(svg|png|webp|ico)$/i.test(pathname)
  );
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}

async function networkFirstWithTimeout(request) {
  const cache = await caches.open(CACHE_NAME);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);

  try {
    const response = await fetch(request, {
      cache: 'no-cache',
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    clearTimeout(timeoutId);
    const cached = await cache.match(request);
    if (cached) return cached;

    if (request.mode === 'navigate') {
      const fallback = await cache.match('./index.html');
      if (fallback) return fallback;
    }

    return new Response('Offline', {
      status: 503,
      statusText: 'Service Unavailable'
    });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Pass-through for non-GET requests
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Pass-through for non-http(s) protocols or cross-origin requests
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;

  if (isStaticImageAsset(url.pathname)) {
    event.respondWith(cacheFirst(request));
  } else {
    event.respondWith(networkFirstWithTimeout(request));
  }
});
