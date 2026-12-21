// Service worker of the cockpit: web push and the offline page.
//
// Offline page: the worker keeps public/offline.html with its script, style and logo on the
// device. When a page cannot be loaded because there is no network, that page appears instead
// of the browser's error page; on it, receipts can be photographed and kept on the device until
// the app sends them (app/components/OfflineSync.vue). Nothing else is kept: pages and data of
// the cockpit always come from the server and are never stored on the device.
//
// Change OFFLINE_CACHE (v1, v2, ...) whenever one of OFFLINE_FILES changes: browsers install a
// new worker only when this file changes, and only then fetch the files again.
var OFFLINE_CACHE = 'cockpit-offline-v1';
var OFFLINE_PAGE = '/offline.html';
var OFFLINE_FILES = [OFFLINE_PAGE, '/offline.js', '/offline.css', '/logo-s.svg'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then(function (cache) {
        // "reload": past the browser's HTTP cache, so the files match this worker.
        return cache.addAll(
          OFFLINE_FILES.map(function (url) {
            return new Request(url, { cache: 'reload' });
          })
        );
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (key) {
              return key.indexOf('cockpit-offline-') === 0 && key !== OFFLINE_CACHE;
            })
            .map(function (key) {
              return caches.delete(key);
            })
        );
      })
      .then(function () {
        // Lets the browser start loading a page while the worker starts up, so pages do not
        // load slower because of the worker.
        return self.registration.navigationPreload ? self.registration.navigationPreload.enable() : undefined;
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

// The phone's "Teilen" menu (share_target in manifest.webmanifest): Android sends the shared
// files as a form to /share-target. The worker keeps them in a cache of their own and opens the
// Ablage, which reads them from there, sends them with the login's CSRF token and deletes the
// cache (app/pages/erp/inbox.vue). Nothing reaches the server without the logged-in page.
var SHARE_CACHE = 'cockpit-share';
var SHARE_MAX_FILES = 20;

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method === 'POST' && new URL(request.url).pathname === '/share-target' && new URL(request.url).origin === self.location.origin) {
    event.respondWith(keepShared(request));
    return;
  }
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  // Pages: always from the network. Only when that fails (no network, not an error answer of
  // the server) the kept offline page is shown, under the address that was asked for.
  if (request.mode === 'navigate') {
    event.respondWith(
      Promise.resolve(event.preloadResponse)
        .then(function (preloaded) {
          return preloaded || fetch(request);
        })
        .catch(function () {
          return caches.match(OFFLINE_PAGE, { cacheName: OFFLINE_CACHE });
        })
    );
    return;
  }

  // The offline page's own files: from the network if possible, else the kept copy.
  if (OFFLINE_FILES.indexOf(new URL(request.url).pathname) !== -1) {
    event.respondWith(
      fetch(request).catch(function () {
        return caches.match(request, { cacheName: OFFLINE_CACHE, ignoreSearch: true });
      })
    );
  }
  // Everything else (API, app files): untouched, straight to the network.
});

function keepShared(request) {
  return request
    .formData()
    .then(function (form) {
      var files = form.getAll('files').filter(function (f) {
        return typeof f === 'object' && f !== null && 'size' in f;
      });
      return caches.delete(SHARE_CACHE).then(function () {
        return caches.open(SHARE_CACHE);
      }).then(function (cache) {
        return Promise.all(
          files.slice(0, SHARE_MAX_FILES).map(function (file, i) {
            var headers = { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name || 'datei') };
            return cache.put('/shared-file/' + i, new Response(file, { headers: headers }));
          })
        );
      });
    })
    .then(function () {
      return Response.redirect('/erp/inbox?shared=1', 303);
    })
    .catch(function () {
      return Response.redirect('/erp/inbox', 303);
    });
}

// Web push. Pushes carry no payload; the details are behind the login on the page "Warnungen".
self.addEventListener('push', function (event) {
  event.waitUntil(
    Promise.all([
      self.registration.showNotification('Cockpit', {
        body: 'Neue Warnung oder Entwarnung einer Kompanie-App. Zum Öffnen tippen.',
        tag: 'cockpit-alert',
        renotify: true,
      }),
      updateAppBadge(),
    ])
  );
});

// The number of open tasks on the installed app's icon (app/composables/useAppBadge.ts sets it
// while the app is open). After a push it is fetched here, so the icon is current even when the
// app is closed. Only with a valid login: the request carries the session cookie and is marked
// as a poll, so it does not keep the session alive; without a login the number stays as it was.
function updateAppBadge() {
  if (!self.navigator || typeof self.navigator.setAppBadge !== 'function') return Promise.resolve();
  return fetch('/api/badges', { credentials: 'same-origin', headers: { 'x-cockpit-poll': '1' } })
    .then(function (response) {
      if (!response.ok) return;
      return response.json().then(function (badges) {
        var total = Number(badges && badges.total) || 0;
        return total > 0 ? self.navigator.setAppBadge(total) : self.navigator.clearAppBadge();
      });
    })
    .catch(function () {
      // Offline or not allowed: the number is only a hint.
    });
}

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var client = list[i];
        if ('focus' in client && 'navigate' in client) {
          // navigate() fails for tabs this worker does not control: then open a new window.
          return client
            .navigate('/alerts')
            .then(function (c) {
              return (c || client).focus();
            })
            .catch(function () {
              return self.clients.openWindow('/alerts');
            });
        }
      }
      return self.clients.openWindow('/alerts');
    })
  );
});
