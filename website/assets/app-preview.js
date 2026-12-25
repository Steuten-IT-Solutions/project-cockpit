// "Ihre Vereins-App in 30 Sekunden" (pages /app-vorschau/ and /en/app-preview/): visitors enter the name of
// their club, pick two colours and may add a logo, and a phone shows a sample app in that look, with
// events, news and polls they can tap. The sample looks like the real club app: colours, sizes and
// parts follow its styles (repository Kompanie-App-Template, packages/branding/theme.mjs and
// packages/frontend/src/styles); when the app's look changes, change it here too. "Vorführen" shows the same app large: three phones side by
// side on a computer, the app alone and edge to edge on a real phone (for sales talks).
//
// Everything happens in the browser. A shared link carries the settings behind the "#", which
// browsers never send to the server; data leaves the page only with the contact form.
// Entered text goes into the page as text (textContent), never as HTML.
// Styles are set through element.style, which the site's CSP allows (inline styles it does not).
(function () {
  'use strict';

  var section = document.querySelector('.app-builder');
  if (!section || !window.HTMLDialogElement) return;

  var MAX_NAME = 70;
  var lang = document.documentElement.lang === 'en' ? 'en' : 'de';

  // Sample dates are always in the future: [title, at least this many days ahead, weekday
  // (0 = Sunday), time, place, people who accepted]. News: [title, days ago, text].
  var TEXT = {
    de: {
      locale: 'de-DE',
      tabs: { events: 'Termine', news: 'News', polls: 'Umfragen' },
      titles: { events: 'Termine', news: 'Neuigkeiten', polls: 'Umfragen' },
      time: function (t) { return t + ' Uhr'; },
      going: function (n) { return n + ' Zusagen'; },
      yes: 'Zusagen', no: 'Absagen', saidYes: 'Zugesagt', saidNo: 'Abgesagt',
      pollMeta: function (date) { return 'Eine Antwort · Läuft bis ' + date; },
      answered: 'beantwortet', yourAnswer: 'Deine Antwort',
      send: 'Antwort senden', change: 'Antwort ändern', withdraw: 'Zurückziehen',
      results: 'Ergebnisse', votes: function (n) { return n + ' Teilnahmen'; },
      help: 'Hilfe', helpBack: '‹ Alle Hilfeseiten', helpHow: 'So gehst du vor',
      toDark: 'Dunkle Darstellung', toLight: 'Helle Darstellung',
      // Help pages: [title, introduction, steps]; shortened from the manual of the real app.
      helpPages: {
        events: ['Bei Terminen zu- und absagen', 'Bei jedem Termin sagst du direkt in der Liste zu oder ab. So wissen alle vorher, wie viele kommen.', [
          'Tippe beim Termin auf „Zusagen“ oder „Absagen“.',
          'Der Knopf zeigt jetzt „Zugesagt“ oder „Abgesagt“, und der Zähler zählt deine Zusage mit.',
          'Tippe noch einmal darauf, um deine Antwort zurückzunehmen.']],
        news: ['Neuigkeiten', 'Unter „News“ liest du die Beiträge deines Vereins, die neuesten oben.', [
          'Tippe unten auf „News“.',
          'Bei jedem Beitrag siehst du Datum, Titel und eine kurze Vorschau.']],
        polls: ['Umfrage beantworten', 'In einer Umfrage gibst du deine Antwort ab, änderst sie oder ziehst sie zurück.', [
          'Tippe deine Antwort an und dann auf „Antwort senden“.',
          'Danach siehst du die Ergebnisse.',
          'Wähle eine andere Antwort und tippe auf „Antwort ändern“, oder tippe auf „Zurückziehen“.']]
      },
      sample: 'Beispielansicht', close: 'Beenden',
      copied: 'Link kopiert.', copyFailed: 'Bitte kopieren Sie diesen Link: ',
      logoFailed: 'Dieses Bild lässt sich nicht öffnen. Bitte wählen Sie ein PNG, JPG oder WebP.',
      club: {
        name: 'Ihr Verein',
        events: [
          ['Vereinsabend', 4, 5, '19:30', 'Vereinsheim', 18],
          ['Mitgliederversammlung', 15, 5, '19:00', 'Vereinsheim', 42],
          ['Arbeitseinsatz', 27, 6, '10:00', 'Vereinsgelände', 11],
          ['Vereinsausflug', 45, 6, '09:00', 'Treffpunkt Parkplatz', 27]
        ],
        news: [
          ['Neue Mitglieder begrüßt', 1, 'Fünf neue Gesichter sind dabei. Schön, dass ihr da seid!'],
          ['Fotos vom letzten Fest', 5, 'Die schönsten Bilder sind jetzt in der Galerie.'],
          ['Einladung zur Versammlung', 9, 'Die Tagesordnung steht. Alle Unterlagen gibt es hier in der App.']
        ],
        poll: ['Wohin geht der nächste Ausflug?', 'Wir planen einen Ausflug für alle. Was gefällt dir am besten?',
          [['Freizeitpark', 14], ['Stadtführung', 9], ['Schifffahrt', 17]]]
      },
      message: function (name, color, accent) {
        return 'Guten Tag,\n\nich interessiere mich für eine App für ' +
          (name ? '„' + name + '“' : 'unseren Verein') +
          ', wie in der Vorschau auf Ihrer Webseite (Farben ' + color + ' und ' + accent + ').\n\n' +
          'Bitte melden Sie sich bei mir.';
      }
    },
    en: {
      locale: 'en-GB',
      tabs: { events: 'Events', news: 'News', polls: 'Polls' },
      titles: { events: 'Events', news: 'News', polls: 'Polls' },
      time: function (t) { return t; },
      going: function (n) { return n + ' accepted'; },
      yes: 'Accept', no: 'Decline', saidYes: 'Accepted', saidNo: 'Declined',
      pollMeta: function (date) { return 'One answer · Runs until ' + date; },
      answered: 'answered', yourAnswer: 'Your answer',
      send: 'Send answer', change: 'Change answer', withdraw: 'Withdraw',
      results: 'Results', votes: function (n) { return n + ' participants'; },
      help: 'Help', helpBack: '‹ All help pages', helpHow: 'Step by step',
      toDark: 'Dark appearance', toLight: 'Light appearance',
      helpPages: {
        events: ['Accept or decline events', 'You accept or decline every event right in the list. That way everyone knows in advance how many are coming.', [
          'Tap “Accept” or “Decline” on the event.',
          'The button now shows “Accepted” or “Declined”, and the counter includes your acceptance.',
          'Tap it again to take your answer back.']],
        news: ['News', 'Under “News” you read the posts of your club, the latest at the top.', [
          'Tap “News” at the bottom.',
          'For every post you see the date, the title and a short preview.']],
        polls: ['Answer a poll', 'In a poll you give your answer, change it or withdraw it.', [
          'Tap your answer and then “Send answer”.',
          'After that you see the results.',
          'Choose a different answer and tap “Change answer”, or tap “Withdraw”.']]
      },
      sample: 'Sample view', close: 'Close',
      copied: 'Link copied.', copyFailed: 'Please copy this link: ',
      logoFailed: 'This picture cannot be opened. Please choose a PNG, JPG or WebP.',
      club: {
        name: 'Your club',
        events: [
          ['Club night', 4, 5, '19:30', 'Clubhouse', 18],
          ['General meeting', 15, 5, '19:00', 'Clubhouse', 42],
          ['Volunteer day', 27, 6, '10:00', 'Club grounds', 11],
          ['Club trip', 45, 6, '09:00', 'Meet at the car park', 27]
        ],
        news: [
          ['Welcome to our new members', 1, 'Five new faces have joined us. Great to have you here!'],
          ['Photos from the last party', 5, 'The best pictures are now in the gallery.'],
          ['Invitation to the meeting', 9, 'The agenda is set. You will find all documents here in the app.']
        ],
        poll: ['Where should our next trip go?', 'We are planning a trip for everyone. What do you like best?',
          [['Theme park', 14], ['City tour', 9], ['Boat trip', 17]]]
      },
      message: function (name, color, accent) {
        return 'Hello,\n\nI am interested in an app for ' +
          (name ? '“' + name + '”' : 'our club') +
          ', like the preview on your website (colours ' + color + ' and ' + accent + ').\n\n' +
          'Please get in touch with me.';
      }
    }
  };
  var t = TEXT[lang];

  // The icons of the real app (24 × 24, filled).
  var ICONS = {
    events: 'M7 2v2H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2H7zm-2 7h14v10H5V9z',
    news: 'M4 4h13v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2V4zm15 4h1a1 1 0 0 1 1 1v9a2 2 0 0 1-4 0V8h2zM7 7v4h7V7H7zm0 6v1.5h7V13H7zm0 3v1.5h7V16H7z',
    polls: 'M4 5h2v2H4V5zm4 0h12v2H8V5zm-4 6h2v2H4v-2zm4 0h12v2H8v-2zm-4 6h2v2H4v-2zm4 0h12v2H8v-2z',
    place: 'M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z',
    share: 'M18 16.1c-.8 0-1.5.3-2 .8l-7.1-4.2c.1-.2.1-.5.1-.7s0-.5-.1-.7l7-4.1c.5.5 1.3.8 2.1.8 1.7 0 3-1.3 3-3s-1.3-3-3-3-3 1.3-3 3c0 .2 0 .5.1.7l-7 4.1C7.5 9.3 6.8 9 6 9c-1.7 0-3 1.3-3 3s1.3 3 3 3c.8 0 1.5-.3 2-.8l7.1 4.2c-.1.2-.1.4-.1.6 0 1.6 1.3 2.9 2.9 2.9s2.9-1.3 2.9-2.9-1.2-2.9-2.8-2.9z',
    dark: 'M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1z',
    light: 'M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm-1-6h2v3h-2V1zm0 19h2v3h-2v-3zM1 11h3v2H1v-2zm19 0h3v2h-3v-2zM4.22 5.64l1.42-1.42 2.12 2.12-1.42 1.42-2.12-2.12zm12.02 12.02 1.42-1.42 2.12 2.12-1.42 1.42-2.12-2.12zM4.22 18.36l2.12-2.12 1.42 1.42-2.12 2.12-1.42-1.42zM16.24 6.34l2.12-2.12 1.42 1.42-2.12 2.12-1.42-1.42z'
  };

  // --- Small helpers ---------------------------------------------------------------------------

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(className, text) {
    var node = el('button', className, text);
    node.type = 'button';
    return node;
  }

  function icon(name) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.appendChild(path);
    return svg;
  }

  function daysFromToday(days) {
    var now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  }

  /** The first given weekday that is at least `days` days ahead and after the event before it,
   *  but not between 24 Dec and 1 Jan. */
  function upcoming(days, weekday, previous) {
    var ahead = days + (weekday - daysFromToday(days).getDay() + 7) % 7;
    var date = daysFromToday(ahead);
    while (date <= previous || (date.getMonth() === 11 && date.getDate() >= 24) || (date.getMonth() === 0 && date.getDate() === 1)) {
      ahead += 7;
      date = daysFromToday(ahead);
    }
    return date;
  }

  function format(date, options) {
    return new Intl.DateTimeFormat(t.locale, options).format(date);
  }

  /** Up to two letters for the round emblem, without words such as "von" or "e.V.". */
  function initials(name) {
    var skip = /^(st\.?|sankt|e\.?\s?v\.?|gmbh|ug|ag|kg|ohg|mbh|gbr|co\.?|ltd\.?|der|die|das|des|dem|den|von|vom|für|und|the|of|and|for)$/i;
    var words = name.split(/[\s\-–&/]+/).filter(function (word) { return /^\p{L}/u.test(word); });
    var main = words.filter(function (word) { return !skip.test(word); });
    var letters = (main.length ? main : words).slice(0, 2)
      .map(function (word) { return Array.from(word)[0].toUpperCase(); }).join('');
    // Abbreviations with a Nazi meaning must never appear as an emblem ("Sebastianus
    // Schützenbruderschaft" would give one); a single letter is shown instead.
    if (/^(SS|SA|SD|NS|HJ|KZ|HH|AH)$/.test(letters)) letters = letters[0];
    return letters || '★';
  }

  // --- Colours: the same steps as in the real app (packages/branding/theme.mjs) ------------------
  // From a main and an accent colour it derives every shade and keeps text readable (contrast of 4.5 : 1).

  var MIN = 4.5;

  function rgb(hex) {
    return [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); });
  }

  function hex(color) {
    return '#' + color.map(function (v) {
      return Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
    }).join('');
  }

  /** Makes a colour lighter or darker by the given share (HSL lightness), keeping its hue. */
  function shift(color, delta) {
    var c = rgb(color).map(function (v) { return v / 255; });
    var max = Math.max.apply(null, c);
    var min = Math.min.apply(null, c);
    var l = (max + min) / 2;
    var next = Math.min(1, Math.max(0, l + delta));
    // Chroma relative to its maximum at this lightness is the saturation; keep it.
    var room = 1 - Math.abs(2 * l - 1);
    var factor = room === 0 ? 0 : (1 - Math.abs(2 * next - 1)) / room;
    return hex(c.map(function (v) { return ((v - l) * factor + next) * 255; }));
  }

  /** The same hue with at most this much saturation and exactly this lightness (both 0 to 1). */
  function tone(color, saturation, lightness) {
    var c = rgb(color).map(function (v) { return v / 255; });
    var max = Math.max.apply(null, c);
    var min = Math.min.apply(null, c);
    var l = (max + min) / 2;
    var chroma = max - min;
    if (chroma === 0) return hex([lightness * 255, lightness * 255, lightness * 255]);
    var room = 1 - Math.abs(2 * lightness - 1);
    var factor = Math.min(saturation, chroma / (1 - Math.abs(2 * l - 1))) * room / chroma;
    return hex(c.map(function (v) { return ((v - l) * factor + lightness) * 255; }));
  }

  /** Mixes two colours; share is the part of the second one (0 to 1). */
  function mix(a, b, share) {
    var y = rgb(b);
    return hex(rgb(a).map(function (v, i) { return v + (y[i] - v) * share; }));
  }

  function luminance(color) {
    var c = rgb(color).map(function (v) {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  function contrast(a, b) {
    var x = luminance(a);
    var y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  /** Moves a colour's lightness away from the other colour until the contrast is high enough. */
  function readable(color, other, min) {
    var step = luminance(other) > 0.18 ? -0.01 : 0.01;
    var result = color;
    for (var i = 1; i <= 100 && contrast(result, other) < min; i += 1) result = shift(color, step * i);
    return result;
  }

  /** Text colour softened towards the backgrounds, as far as it stays readable on both. */
  function soft(text, backgrounds, most) {
    var worst = contrast(text, backgrounds[0]) < contrast(text, backgrounds[1]) ? backgrounds[0] : backgrounds[1];
    for (var share = most; share > 0; share -= 0.02) {
      var color = mix(text, worst, share);
      if (contrast(color, backgrounds[0]) >= MIN && contrast(color, backgrounds[1]) >= MIN) return color;
    }
    return text;
  }

  function textOn(color) {
    return contrast(color, '#ffffff') >= contrast(color, '#111418') ? '#ffffff' : '#111418';
  }

  function applyColors(node, primary, accent, dark) {
    var on = textOn(primary);
    var bg = mix('#f8f8f6', primary, 0.04);
    var ink = mix('#16181d', primary, 0.12);
    var deep = readable(shift(primary, -0.1), on, Math.min(MIN, contrast(on, primary)));
    var bottomInk = mix(shift(primary, -0.22), '#000000', 0.1);
    var barTop = readable(deep, on, MIN);
    var barBottom = readable(bottomInk, on, MIN);
    var colors = {
      primary: primary,
      deep: deep,
      on: on,
      'on-soft': soft(on, [primary, deep], 0.18),
      'bar-top': barTop,
      'bar-bottom': barBottom,
      'on-bar': soft(on, [barTop, barBottom], 0.4),
      text: readable(readable(primary, '#ffffff', MIN), bg, MIN),
      accent: accent,
      'on-accent': textOn(accent),
      'accent-dark': readable(readable(shift(accent, -0.2), '#ffffff', MIN), bg, MIN),
      bg: bg,
      card: '#ffffff',
      ink: ink,
      'ink-2': mix(ink, bg, 0.22),
      muted: readable(readable(mix(ink, bg, 0.45), '#ffffff', MIN), bg, MIN),
      line: mix(bg, primary, 0.1),
      'line-strong': mix(bg, primary, 0.22)
    };
    if (dark) {
      // Header, buttons and tab bar keep their colours; the page and the cards turn dark.
      bg = tone(primary, 0.45, 0.09);
      ink = '#e9e7e2';
      var card = tone(primary, 0.4, 0.14);
      var accentText = readable(shift(accent, 0.1), card, MIN);
      Object.assign(colors, {
        text: accentText,
        'accent-dark': accentText,
        bg: bg,
        card: card,
        ink: ink,
        'ink-2': mix(ink, bg, 0.2),
        muted: readable(readable(mix(ink, bg, 0.4), card, MIN), bg, MIN),
        line: tone(primary, 0.35, 0.22),
        'line-strong': tone(primary, 0.35, 0.3)
      });
    }
    Object.keys(colors).forEach(function (key) { node.style.setProperty('--app-' + key, colors[key]); });
  }

  // --- Logo: drawn on a canvas, because the site's CSP allows no pictures from the visitor's device
  // in <img> (blob: and data: addresses). It never leaves the browser. ------------------------------

  /** A canvas with the given part of a picture, made smaller (never larger) to fit the box. */
  function drawInside(source, x, y, width, height, maxWidth, maxHeight) {
    var scale = Math.min(1, maxWidth / width, maxHeight / height);
    var canvas = el('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    var context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** Cuts off a transparent border and scales the logo down, like the real app's build
   *  (packages/branding/brand.mjs). A coloured background belongs to the logo and stays. */
  function prepareLogo(picture) {
    var full = drawInside(picture, 0, 0, picture.width, picture.height, 1024, 1024);
    var w = full.width;
    var h = full.height;
    var pixels = full.getContext('2d').getImageData(0, 0, w, h).data;
    var left = 0, top = 0, right = w - 1, bottom = h - 1;
    if (pixels[3] === 0) {
      left = w; top = h; right = -1; bottom = -1;
      for (var y = 0; y < h; y += 1) {
        for (var x = 0; x < w; x += 1) {
          if (pixels[(y * w + x) * 4 + 3] > 1) {
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = y;
          }
        }
      }
      if (right < 0) throw new Error('The picture is empty.');
    }
    return drawInside(full, left, top, right - left + 1, bottom - top + 1, 432, 144);
  }

  // --- State -----------------------------------------------------------------------------------

  var nameInput = section.querySelector('#app-name');
  // Main and second colour: ready-made swatches and a field for any other colour.
  var pickers = ['color', 'accent'].map(function (key) {
    return {
      key: key,
      swatches: Array.prototype.slice.call(section.querySelectorAll('input[name="app-' + key + '"]')),
      custom: section.querySelector('#app-' + key + '-custom')
    };
  });
  var status = section.querySelector('.app-status');

  var state = { name: '', color: pickers[0].swatches[0].value, accent: pickers[1].swatches[0].value, logo: null, dark: false, answers: {}, vote: undefined };
  var phones = [];
  var pollCount = 0; // each phone's poll needs its own group of radio buttons

  // --- The phone ---------------------------------------------------------------------------------

  /** Builds one phone that starts on the given tab; all phones share the answers and votes. */
  function createPhone(tab) {
    var root = el('div', 'demo-phone');
    var app = el('div', 'demo-app');
    var header = el('div', 'demo-header');
    var emblem = el('span', 'demo-emblem');
    emblem.setAttribute('aria-hidden', 'true');
    var logo = el('canvas', 'demo-logo');
    logo.setAttribute('aria-hidden', 'true');
    var shownLogo;
    var title = el('strong', 'demo-title');
    var name = el('span', 'demo-sub');
    var titles = el('div', 'demo-titles');
    titles.append(title, name);
    var tools = el('div', 'demo-tools');
    // Sharing is only a picture here.
    var share = el('span', 'demo-tool');
    share.setAttribute('aria-hidden', 'true');
    share.appendChild(icon('share'));
    // As in the real app, "?" explains the page that is open; a second tap leads back to it.
    var help = ''; // '' = closed, 'all' = list of help pages, else the tab that is explained
    var helpButton = button('demo-tool', '?');
    helpButton.setAttribute('aria-label', t.help);
    helpButton.addEventListener('click', function () { help = help ? '' : tab; phone.build(); });
    var themeButton = button('demo-tool');
    themeButton.addEventListener('click', function () { state.dark = !state.dark; refresh(); });
    tools.append(share, helpButton, themeButton);
    header.append(emblem, logo, titles, tools);
    var body = el('div', 'demo-body');
    var nav = el('div', 'demo-tabs');
    var updates = [];

    var tabButtons = Object.keys(t.tabs).map(function (key) {
      var item = button('demo-tab');
      item.append(icon(key), el('span', '', t.tabs[key]));
      item.addEventListener('click', function () { tab = key; help = ''; phone.build(); });
      nav.appendChild(item);
      return { key: key, node: item };
    });

    app.append(header, body, nav);
    root.appendChild(app);

    function events() {
      var previous = new Date();
      var month = '';
      t.club.events.forEach(function (event, index) {
        var date = upcoming(event[1], event[2], previous);
        previous = date;
        var heading = format(date, { month: 'long', year: 'numeric' });
        if (heading !== month) body.appendChild(el('div', 'demo-month', heading));
        month = heading;
        var card = el('div', 'demo-card');
        var head = el('div', 'demo-event');
        var badge = el('span', 'demo-date');
        badge.setAttribute('aria-hidden', 'true');
        badge.append(
          el('span', 'demo-mon', format(date, { month: 'short' }).replace('.', '')),
          el('span', 'demo-day', String(date.getDate()))
        );
        var when = { weekday: 'short', day: 'numeric', month: 'short' };
        // Like the real app: the year only where it is not this year.
        if (date.getFullYear() !== new Date().getFullYear()) when.year = 'numeric';
        var place = el('span', 'demo-place');
        place.append(icon('place'), el('span', '', event[4]));
        var info = el('div', 'demo-info');
        info.append(
          el('strong', '', event[0]),
          el('span', 'demo-when', format(date, when) + ' · ' + t.time(event[3])),
          place
        );
        head.append(badge, info);
        var row = el('div', 'demo-answer');
        var yes = button('demo-btn demo-choice demo-yes');
        var no = button('demo-btn demo-choice demo-no');
        [[yes, 'yes'], [no, 'no']].forEach(function (choice) {
          choice[0].addEventListener('click', function () {
            // Tapping the same answer again takes it back.
            state.answers[index] = state.answers[index] === choice[1] ? '' : choice[1];
            refresh();
          });
          row.appendChild(choice[0]);
        });
        var count = el('span', 'demo-count');
        row.appendChild(count);
        card.append(head, row);
        body.appendChild(card);
        updates.push(function () {
          var mine = state.answers[index];
          yes.setAttribute('aria-pressed', String(mine === 'yes'));
          no.setAttribute('aria-pressed', String(mine === 'no'));
          yes.textContent = mine === 'yes' ? t.saidYes : t.yes;
          no.textContent = mine === 'no' ? t.saidNo : t.no;
          count.textContent = t.going(event[5] + (mine === 'yes' ? 1 : 0));
        });
      });
    }

    function news() {
      t.club.news.forEach(function (item, index) {
        var card = el('div', 'demo-card');
        if (index === 0) {
          var picture = el('span', 'demo-picture');
          picture.setAttribute('aria-hidden', 'true');
          card.appendChild(picture);
        }
        var text = el('div', 'demo-news');
        text.append(
          el('span', 'demo-news-date', format(daysFromToday(-item[1]), { day: 'numeric', month: 'long', year: 'numeric' })),
          el('strong', '', item[0]),
          el('span', 'demo-excerpt', item[2])
        );
        card.appendChild(text);
        body.appendChild(card);
      });
    }

    function polls() {
      var poll = t.club.poll;
      var options = poll[2];
      var card = el('div', 'demo-card demo-poll');
      var meta = el('span', 'demo-meta');
      var ends = format(daysFromToday(10), { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + t.time('20:00');
      var form = el('fieldset');
      form.appendChild(el('legend', '', t.yourAnswer));
      pollCount += 1;
      var inputs = options.map(function (option) {
        var label = el('label', 'demo-option');
        var input = el('input');
        input.type = 'radio';
        input.name = 'demo-poll-' + pollCount;
        label.append(input, el('span', '', option[0]));
        form.appendChild(label);
        input.addEventListener('change', function () { send.disabled = false; });
        return input;
      });
      var row = el('div', 'demo-buttons');
      var send = button('demo-btn demo-primary');
      var withdraw = button('demo-btn', t.withdraw);
      row.append(send, withdraw);
      send.addEventListener('click', function () {
        state.vote = inputs.findIndex(function (input) { return input.checked; });
        refresh();
      });
      withdraw.addEventListener('click', function () {
        state.vote = undefined;
        refresh();
        inputs[0].focus();
      });
      var results = el('div', 'demo-results');
      var total = el('span', 'demo-meta');
      results.append(el('strong', '', t.results), total);
      var bars = options.map(function (option) {
        var head = el('div', 'demo-bar-head');
        var value = el('span');
        head.append(el('span', '', option[0]), value);
        var bar = el('span', 'demo-bar');
        var fill = el('span');
        bar.appendChild(fill);
        results.append(head, bar);
        return { value: value, fill: fill };
      });
      card.append(el('strong', '', poll[0]), meta, el('span', '', poll[1]), form, row, results);
      body.appendChild(card);
      var shown; // the vote the radios show; a choice not yet sent must survive a change of name or colour
      updates.push(function () {
        var mine = state.vote;
        var voted = mine !== undefined;
        if (mine !== shown) {
          inputs.forEach(function (input, choice) { input.checked = choice === mine; });
          shown = mine;
        }
        send.disabled = !inputs.some(function (input) { return input.checked; });
        send.textContent = voted ? t.change : t.send;
        meta.textContent = t.pollMeta(ends) + (voted ? ' · ' + t.answered : '');
        withdraw.hidden = !voted;
        // As in the real app, the results show once you have answered.
        results.hidden = !voted;
        var counts = options.map(function (option, choice) { return option[1] + (mine === choice ? 1 : 0); });
        var sum = counts.reduce(function (a, b) { return a + b; }, 0);
        total.textContent = t.votes(sum);
        bars.forEach(function (bar, choice) {
          bar.value.textContent = counts[choice] + ' · ' + Math.round(counts[choice] / sum * 100) + ' %';
          bar.fill.style.width = counts[choice] / sum * 100 + '%';
        });
      });
    }

    /** The help page for one tab, or the list of all help pages. Every tap builds the screen anew,
     *  so the focus moves on to the first button of the new screen. */
    function helpScreen() {
      function open(next) {
        help = next;
        phone.build();
        body.querySelector('button').focus({ preventScroll: true });
      }
      if (help === 'all') {
        Object.keys(t.helpPages).forEach(function (key) {
          var row = button('demo-card demo-help-row', t.helpPages[key][0]);
          row.addEventListener('click', function () { open(key); });
          body.appendChild(row);
        });
        return;
      }
      var page = t.helpPages[help];
      var back = button('demo-help-back', t.helpBack);
      back.addEventListener('click', function () { open('all'); });
      var steps = el('ol');
      page[2].forEach(function (step) { steps.appendChild(el('li', '', step)); });
      var article = el('div', 'demo-help');
      article.append(back, el('strong', '', page[0]), el('p', '', page[1]), el('strong', 'demo-help-how', t.helpHow), steps);
      body.appendChild(article);
    }

    var phone = {
      root: root,
      /** Fills the screen anew: after a change of tab or a tap on help. */
      build: function () {
        updates = [];
        body.textContent = '';
        (help ? helpScreen : { events: events, news: news, polls: polls }[tab])();
        body.scrollTop = 0;
        title.textContent = help ? t.help : t.titles[tab];
        helpButton.setAttribute('aria-pressed', String(!!help));
        tabButtons.forEach(function (item) { item.node.setAttribute('aria-pressed', String(!help && item.key === tab)); });
        phone.update();
      },
      /** Name, logo, colours, light or dark, answers and votes, without touching the rest. */
      update: function () {
        var shownName = state.name || t.club.name;
        name.textContent = shownName;
        emblem.textContent = initials(shownName);
        emblem.hidden = !!state.logo;
        logo.hidden = !state.logo;
        if (state.logo && state.logo !== shownLogo) {
          logo.width = state.logo.width; // also clears the canvas
          logo.height = state.logo.height;
          logo.getContext('2d').drawImage(state.logo, 0, 0);
        }
        shownLogo = state.logo;
        applyColors(root, state.color, state.accent, state.dark);
        root.classList.toggle('is-dark', state.dark);
        themeButton.replaceChildren(icon(state.dark ? 'light' : 'dark'));
        themeButton.setAttribute('aria-label', state.dark ? t.toLight : t.toDark);
        updates.forEach(function (update) { update(); });
      }
    };
    phone.build();
    return phone;
  }

  function refresh() { phones.forEach(function (phone) { phone.update(); }); }

  // --- "Vorführen": the app large, in a dialog that covers the page --------------------------------

  var dialog = el('dialog', 'app-show');
  var bar = el('div', 'app-show-bar');
  var close = button('button button-ghost', t.close);
  bar.append(el('span', '', t.sample), close);
  var stage = el('div', 'app-show-stage');
  dialog.append(bar, stage);
  dialog.setAttribute('aria-label', section.querySelector('h1').textContent);
  document.body.appendChild(dialog);

  phones = Object.keys(t.tabs).map(createPhone);
  phones.forEach(function (phone) { stage.appendChild(phone.root); });
  var inline = createPhone('events');
  phones.push(inline);
  section.querySelector('.app-stage').appendChild(inline.root);

  function show() {
    if (!dialog.open) dialog.showModal();
  }

  close.addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('close', function () {
    if (document.fullscreenElement) document.exitFullscreen();
  });
  // Escape leaves the browser's full screen first; the dialog closes along with it.
  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement && dialog.open) dialog.close();
  });

  section.querySelector('.app-present').addEventListener('click', function () {
    var page = document.documentElement;
    // iPhones have no full screen for pages; the dialog fills the window there. It opens only
    // after the switch, because whatever becomes full screen last lies on top.
    if (page.requestFullscreen) page.requestFullscreen().then(show, show);
    else show();
  });

  // --- Controls ------------------------------------------------------------------------------------

  /** Shows the state in the controls (after opening a shared link). */
  function syncControls() {
    nameInput.value = state.name;
    pickers.forEach(syncPicker);
  }

  function syncPicker(picker) {
    picker.swatches.forEach(function (input) { input.checked = input.value === state[picker.key]; });
    picker.custom.value = state[picker.key];
  }

  nameInput.addEventListener('input', function () {
    state.name = nameInput.value.trim().slice(0, MAX_NAME);
    refresh();
  });
  pickers.forEach(function (picker) {
    function choose(value) {
      state[picker.key] = value;
      syncPicker(picker);
      refresh();
    }
    picker.swatches.forEach(function (input) {
      input.style.backgroundColor = input.value;
      input.addEventListener('change', function () { choose(input.value); });
    });
    picker.custom.addEventListener('input', function () { choose(picker.custom.value); });
  });

  var logoInput = section.querySelector('#app-logo');
  var logoRemove = section.querySelector('.app-logo-remove');
  var logoStatus = section.querySelector('.app-logo-status');
  var logoTurn = 0; // only the picture chosen last counts, however long an earlier one takes

  function setLogo(logo) {
    state.logo = logo;
    logoRemove.hidden = !logo;
    refresh();
  }

  logoInput.addEventListener('change', function () {
    var file = logoInput.files[0];
    if (!file) return;
    logoTurn += 1;
    var turn = logoTurn;
    logoStatus.textContent = '';
    createImageBitmap(file).then(prepareLogo).then(function (logo) {
      if (turn === logoTurn) setLogo(logo);
    }).catch(function () {
      if (turn === logoTurn) logoStatus.textContent = t.logoFailed;
    });
    logoInput.value = ''; // so that the same file can be chosen again
  });
  logoRemove.addEventListener('click', function () {
    logoTurn += 1;
    logoStatus.textContent = '';
    setLogo(null);
    logoInput.focus();
  });

  // --- Shared link: …#name=…&color=1f4a9c&accent=c9a24a ----------------------------

  function link() {
    var params = new URLSearchParams({
      name: state.name, color: state.color.slice(1), accent: state.accent.slice(1)
    });
    return location.origin + location.pathname + '#' + params;
  }

  function openLink() {
    var params = new URLSearchParams(location.hash.slice(1));
    // Anything else behind the "#" is a normal jump to a section.
    var isColor = /^[0-9a-f]{6}$/i;
    if (!params.has('name') || !isColor.test(params.get('color') || '')) return;
    state.name = (params.get('name') || '').trim().slice(0, MAX_NAME);
    state.color = '#' + params.get('color').toLowerCase();
    if (isColor.test(params.get('accent') || '')) state.accent = '#' + params.get('accent').toLowerCase();
    syncControls();
    refresh();
    section.scrollIntoView({ behavior: 'instant' });
    show();
  }

  section.querySelector('.app-copy').addEventListener('click', function () {
    var url = link();
    function failed() { status.textContent = t.copyFailed + url; }
    if (!navigator.clipboard) return failed();
    navigator.clipboard.writeText(url).then(function () { status.textContent = t.copied; }, failed);
  });

  // --- "So eine App anfragen": fills in the contact form ----------------------------------------------

  var form = document.querySelector('.contact-form');
  var message = form.querySelector('textarea[name="message"]');
  var prefilled = '';

  section.querySelector('.app-request').addEventListener('click', function (event) {
    event.preventDefault();
    // Never overwrite what the visitor has written; only our own text from an earlier click.
    if (message.value.trim() === '' || message.value === prefilled) {
      prefilled = t.message(state.name, state.color, state.accent);
      message.value = prefilled;
      // The browser may change line breaks; compare with what it really holds next time.
      prefilled = message.value;
    }
    form.scrollIntoView();
    form.querySelector('input[name="name"]').focus({ preventScroll: true });
  });

  // The section is hidden in the HTML, because without this script it would do nothing.
  section.hidden = false;
  // The browser may have kept entries from before a reload.
  state.name = nameInput.value.trim().slice(0, MAX_NAME);
  pickers.forEach(function (picker) {
    picker.swatches.forEach(function (input) { if (input.checked) state[picker.key] = input.value; });
  });
  syncControls();
  refresh();
  openLink();
  window.addEventListener('hashchange', openLink);
}());
