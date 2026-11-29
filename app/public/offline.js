// Script of public/offline.html: capture receipts without a network.
//
// The files are kept in this device's IndexedDB until the app sends them to the server
// (app/components/OfflineSync.vue, which reads them with app/utils/offlineReceipts.ts). The
// database and store names and the record shape must stay the same in both places:
// { id, name, type, data (ArrayBuffer), note, capturedAt (ISO time), problem (null or text) }.
// Plain JavaScript without the app's build, because this page must work on its own offline.
// If you change this file, raise OFFLINE_CACHE in public/sw.js so phones fetch it again.
'use strict';

(function () {
  var DB = 'cockpit-offline';
  var STORE = 'receipts';
  // The same limit as for uploads in the app.
  var MAX_BYTES = 7500000;
  // Larger photos are scaled down to this width or height; a receipt stays readable.
  var MAX_SIDE = 3000;

  var form = document.getElementById('capture');
  var status = document.getElementById('status');
  var chosen = document.getElementById('chosen');
  var save = document.getElementById('save');
  var list = document.getElementById('list');
  var waiting = document.getElementById('waiting');
  var retry = document.getElementById('retry');
  var title = document.getElementById('title');
  var lead = document.getElementById('lead');
  var picked = null;

  function openDb() {
    return new Promise(function (resolve, reject) {
      var request = indexedDB.open(DB, 1);
      request.onupgradeneeded = function () {
        request.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function withStore(mode, work) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, mode);
        var request = work(tx.objectStore(STORE));
        tx.oncomplete = function () { db.close(); resolve(request.result); };
        tx.onerror = function () { db.close(); reject(tx.error); };
        tx.onabort = function () { db.close(); reject(tx.error); };
      });
    });
  }

  function say(text, problem) {
    status.textContent = text;
    status.className = problem ? 'problem' : 'muted';
  }

  function size(bytes) {
    return bytes < 1000000 ? Math.max(1, Math.round(bytes / 1000)) + ' KB' : (bytes / 1000000).toFixed(1).replace('.', ',') + ' MB';
  }

  function when(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function stamp() {
    var d = new Date();
    function two(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
  }

  // Heading and button: "no connection" when this page stands in for one that failed to load,
  // otherwise (opened from the app's hint with a network) a page to capture receipts.
  function connection() {
    var direct = location.pathname === '/offline.html';
    retry.href = direct ? '/' : location.href;
    if (navigator.onLine && direct) {
      title.textContent = 'Belege ohne Netz erfassen';
      lead.textContent = 'Du bist gerade online. Belege, die du hier erfasst, lädt die App hoch, sobald du sie öffnest und angemeldet bist.';
      retry.textContent = 'Zur App';
    } else if (navigator.onLine) {
      title.textContent = 'Keine Verbindung';
      lead.textContent = 'Das Gerät hat wieder Netz. Tippe auf „Erneut versuchen“, um die Seite zu laden.';
      retry.textContent = 'Erneut versuchen';
    } else {
      title.textContent = 'Keine Verbindung';
      lead.textContent = 'Dein Gerät ist gerade offline oder der Server ist nicht erreichbar. Rechnungen, Kunden und andere Daten gibt es nur mit Netz.';
      retry.textContent = 'Erneut versuchen';
    }
  }

  // Photos in another format than JPEG or PNG (e.g. HEIC) or larger than the limit become a
  // smaller JPEG. PDFs stay as they are.
  function prepare(file, fromCamera) {
    var isImage = file.type.indexOf('image/') === 0;
    var base = fromCamera ? 'beleg-' + stamp() : (file.name || 'beleg-' + stamp()).replace(/\.[^.]*$/, '');
    if (file.type === 'application/pdf' || (!isImage && /\.pdf$/i.test(file.name))) {
      if (file.size > MAX_BYTES) return Promise.reject(new Error('Das PDF ist größer als 7,5 MB.'));
      return file.arrayBuffer().then(function (data) { return { name: base + '.pdf', type: 'application/pdf', data: data }; });
    }
    if (!isImage) return Promise.reject(new Error('Bitte ein Foto oder ein PDF wählen.'));
    if ((file.type === 'image/jpeg' || file.type === 'image/png') && file.size <= MAX_BYTES) {
      return file.arrayBuffer().then(function (data) {
        return { name: base + (file.type === 'image/png' ? '.png' : '.jpg'), type: file.type, data: data };
      });
    }
    if (typeof createImageBitmap !== 'function') return Promise.reject(new Error('Dieses Foto kann der Browser nicht umwandeln. Bitte als JPEG wählen.'));
    return createImageBitmap(file).then(function (bitmap) {
      var scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
          if (!blob) return reject(new Error('Das Foto ließ sich nicht umwandeln.'));
          if (blob.size > MAX_BYTES) return reject(new Error('Das Foto ist zu groß.'));
          blob.arrayBuffer().then(function (data) { resolve({ name: base + '.jpg', type: 'image/jpeg', data: data }); }, reject);
        }, 'image/jpeg', 0.85);
      });
    }, function () {
      throw new Error('Dieses Foto kann der Browser nicht lesen. Bitte als JPEG oder PDF wählen.');
    });
  }

  function render() {
    return withStore('readonly', function (s) { return s.getAll(); }).then(function (items) {
      list.textContent = '';
      waiting.hidden = items.length === 0;
      items.forEach(function (item) {
        var li = document.createElement('li');
        var text = document.createElement('div');
        var name = document.createElement('strong');
        name.textContent = item.name;
        var meta = document.createElement('small');
        meta.textContent = [when(item.capturedAt), size(item.data.byteLength), item.note].filter(Boolean).join(' · ');
        text.appendChild(name);
        text.appendChild(meta);
        if (item.problem) {
          var problem = document.createElement('p');
          problem.className = 'problem';
          problem.textContent = 'Nicht angenommen: ' + item.problem;
          text.appendChild(problem);
        }
        // Two taps to delete: browser dialogs (confirm) would block the page.
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'button small';
        remove.textContent = 'Löschen';
        remove.addEventListener('click', function () {
          if (remove.dataset.sure !== '1') {
            remove.dataset.sure = '1';
            remove.textContent = 'Wirklich löschen?';
            return;
          }
          withStore('readwrite', function (s) { return s.delete(item.id); }).then(function () {
            say('Beleg gelöscht.', false);
            return render();
          });
        });
        li.appendChild(text);
        li.appendChild(remove);
        list.appendChild(li);
      });
    });
  }

  function pick(input, fromCamera) {
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      picked = { file: file, fromCamera: fromCamera };
      chosen.textContent = 'Gewählt: ' + (fromCamera ? 'Foto' : file.name) + ' (' + size(file.size) + ')';
      chosen.hidden = false;
      save.disabled = false;
      say('', false);
    });
  }

  if (typeof indexedDB === 'undefined') {
    say('Dieser Browser kann hier keine Belege speichern (z. B. in einem privaten Fenster).', true);
  } else {
    form.hidden = false;
    pick(form.elements.photo, true);
    pick(form.elements.file, false);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!picked) return;
      save.disabled = true;
      say('Wird gespeichert …', false);
      prepare(picked.file, picked.fromCamera)
        .then(function (file) {
          var record = { name: file.name, type: file.type, data: file.data, note: form.elements.note.value.trim().slice(0, 200), capturedAt: new Date().toISOString(), problem: null };
          return withStore('readwrite', function (s) { return s.add(record); });
        })
        .then(function () {
          // Asks the browser not to clear the stored receipts when space runs low.
          if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
          form.reset();
          picked = null;
          chosen.hidden = true;
          say('Gespeichert. Der Beleg wird hochgeladen, sobald du die App mit Netz öffnest.', false);
          return render();
        })
        .catch(function (error) {
          save.disabled = false;
          var full = error && error.name === 'QuotaExceededError';
          say(full ? 'Auf dem Gerät ist nicht genug Platz.' : (error && error.message) || 'Das Speichern hat nicht geklappt.', true);
        });
    });
    render().catch(function () {
      say('Die gespeicherten Belege ließen sich nicht lesen.', true);
    });
  }

  connection();
  window.addEventListener('online', connection);
  window.addEventListener('offline', connection);
  // The button reloads the address that failed; the link alone does that too without script.
  retry.addEventListener('click', function (event) {
    if (retry.getAttribute('href') === location.href) {
      event.preventDefault();
      location.reload();
    }
  });
})();
