const CACHE_NAME = 'lifecare-cache-v43';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/css/style.css?v=20261201f',
  '/js/i18n.js?v=20261201f',
  '/js/i18n-auto.js?v=20261201f',
  '/js/mood-ui.js?v=20261201f',
  '/js/wellbeing.js?v=20261201f',
  '/js/app.js?v=20261201f',
  '/js/planning-ui.js?v=20261201f',
  '/js/chat-forms.js?v=20261201f',
  '/js/create-studio.js?v=20261201f',
  '/js/ai-sessions.js?v=20261201f',
  '/js/ai-bubble.js?v=20261201f',
  '/js/onboarding.js?v=20261201f',
  '/js/push-ui.js?v=20261201f',
  '/js/tour.js?v=20261201f',
  '/manifest.json',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Let API requests go directly to network
  if (event.request.url.includes('/api/')) {
    event.respondWith(
      fetch(event.request).catch(() => {
        return new Response(JSON.stringify({ error: 'You are currently offline. Cached operations will sync when back online.' }), {
          headers: { 'Content-Type': 'application/json' },
          status: 503
        });
      })
    );
    return;
  }

  // Network-first strategy for dynamic assets
  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const cloned = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cloned));
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request).then((cachedResponse) => {
          return cachedResponse || caches.match('/index.html');
        });
      })
  );
});

// Bấm vào thông báo nhắc việc: mở lại (hoặc đưa lên trước) cửa sổ ứng dụng
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => 'focus' in w);
      if (win) {
        win.postMessage({ type: 'lifecare-open', url }); // mở đúng trang của lời nhắc
        return win.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});

// Nhắc việc khi đã tắt app (Web Push): máy chủ gửi { title, body, tag, url }
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'LifeCare', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (wins) => {
      const tag = data.tag || 'lifecare';
      // App đang mở: báo để app không nhắc lại đúng lời nhắc này
      wins.forEach((w) => w.postMessage({ type: 'lifecare-push', tag, slot: data.slot || null }));
      // Một số máy (VD Safari) thay thông báo cùng tag mà không báo lại: đóng cái cũ trước để lần nhắc lại vẫn kêu
      try { (await self.registration.getNotifications({ tag })).forEach((n) => n.close()); } catch (e) { /* bỏ qua */ }
      // Mỗi lần nhận push đều PHẢI hiện thông báo: iPhone / Safari huỷ đăng ký nếu có push "im lặng".
      // Nếu app đang mở trên màn hình thì chỉ không rung / kêu thêm (cùng tag nên không hiện hai thông báo).
      const watching = wins.some((w) => w.visibilityState === 'visible' && w.focused);
      return self.registration.showNotification(data.title || 'LifeCare', {
        body: data.body || '',
        tag,
        renotify: !watching,
        silent: watching,
        icon: '/icons/apple-touch-icon.png', // nhiều máy không hiện được icon SVG trong thông báo
        data: { url: data.url || '/' }
      });
    })
  );
});
