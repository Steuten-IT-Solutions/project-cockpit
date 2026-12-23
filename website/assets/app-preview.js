// "Ihre App in 30 Sekunden" on the home page (German and English): visitors enter the name of
// their club or company and pick a colour, and a phone shows a sample app in that look, with
// events, news and polls they can tap. "Vorführen" shows the same app large: three phones side by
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
      time: function (t) { return t + ' Uhr'; },
      going: function (n) { return n + ' Zusagen'; },
      yes: 'Zusagen', no: 'Absagen',
      votes: function (n) { return n + ' Stimmen'; },
      pollHint: 'Zum Abstimmen antippen',
      sample: 'Beispielansicht', close: 'Beenden',
      copied: 'Link kopiert.', copyFailed: 'Bitte kopieren Sie diesen Link: ',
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
        polls: [
          ['Wohin geht der nächste Ausflug?', [['Freizeitpark', 14], ['Stadtführung', 9], ['Schifffahrt', 17]]],
          ['Wann passt der Arbeitseinsatz?', [['Samstagvormittag', 16], ['Freitagnachmittag', 7]]]
        ]
      },
      company: {
        name: 'Ihre Firma',
        events: [
          ['Teambesprechung', 3, 2, '09:00', 'Besprechungsraum 1', 8],
          ['Erste-Hilfe-Schulung', 12, 3, '13:00', 'Schulungsraum', 12],
          ['Betriebsversammlung', 24, 4, '11:00', 'Kantine', 36],
          ['Firmenfeier', 43, 5, '18:00', 'Innenhof', 41]
        ],
        news: [
          ['Willkommen im Team', 1, 'Zwei neue Kolleginnen verstärken uns seit dieser Woche.'],
          ['Neue Öffnungszeiten', 5, 'Ab nächstem Monat sind wir freitags bis 16 Uhr erreichbar.'],
          ['Projekt abgeschlossen', 9, 'Der Umbau ist fertig. Danke an alle, die mitgeholfen haben!']
        ],
        polls: [
          ['Was gibt es bei der Firmenfeier?', [['Grillbuffet', 19], ['Pizza', 12], ['Foodtruck', 15]]],
          ['Welcher Tag passt für die Schulung?', [['Mittwoch', 13], ['Donnerstag', 8]]]
        ]
      },
      message: function (name, club, color) {
        return 'Guten Tag,\n\nich interessiere mich für eine App für ' +
          (name ? '„' + name + '“' : club ? 'unseren Verein' : 'unsere Firma') +
          ', wie in der Vorschau auf Ihrer Webseite (' + (club ? 'Verein' : 'Firma') + ', Farbe ' + color + ').\n\n' +
          'Bitte melden Sie sich bei mir.';
      }
    },
    en: {
      locale: 'en-GB',
      tabs: { events: 'Events', news: 'News', polls: 'Polls' },
      time: function (t) { return t; },
      going: function (n) { return n + ' going'; },
      yes: 'Accept', no: 'Decline',
      votes: function (n) { return n + ' votes'; },
      pollHint: 'Tap to vote',
      sample: 'Sample view', close: 'Close',
      copied: 'Link copied.', copyFailed: 'Please copy this link: ',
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
        polls: [
          ['Where should our next trip go?', [['Theme park', 14], ['City tour', 9], ['Boat trip', 17]]],
          ['When suits you for the volunteer day?', [['Saturday morning', 16], ['Friday afternoon', 7]]]
        ]
      },
      company: {
        name: 'Your company',
        events: [
          ['Team meeting', 3, 2, '09:00', 'Meeting room 1', 8],
          ['First aid training', 12, 3, '13:00', 'Training room', 12],
          ['Staff meeting', 24, 4, '11:00', 'Canteen', 36],
          ['Company party', 43, 5, '18:00', 'Courtyard', 41]
        ],
        news: [
          ['Welcome to the team', 1, 'Two new colleagues joined us this week.'],
          ['New opening hours', 5, 'From next month you can reach us until 4 pm on Fridays.'],
          ['Project completed', 9, 'The renovation is finished. Thanks to everyone who helped!']
        ],
        polls: [
          ['What should we eat at the party?', [['Barbecue', 19], ['Pizza', 12], ['Food truck', 15]]],
          ['Which day suits you for the training?', [['Wednesday', 13], ['Thursday', 8]]]
        ]
      },
      message: function (name, club, color) {
        return 'Hello,\n\nI am interested in an app for ' +
          (name ? '“' + name + '”' : club ? 'our club' : 'our company') +
          ', like the preview on your website (' + (club ? 'club' : 'company') + ', colour ' + color + ').\n\n' +
          'Please get in touch with me.';
      }
    }
  };
  var t = TEXT[lang];

  var ICONS = {
    events: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
    news: 'M4 5h13v14H5a1 1 0 0 1-1-1zM17 9h3v9a1 1 0 0 1-1 1h-2M7.5 9h6M7.5 12.5h6M7.5 16h4',
    polls: 'M6 20v-7M12 20V4M18 20v-10',
    place: 'M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'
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

  // --- Colours: any colour must stay readable (WCAG contrast of at least 4.5 : 1) ----------------

  function rgb(hex) {
    return [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); });
  }

  function luminance(color) {
    var c = color.map(function (v) {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /** Mixes a colour with black (0) or white (255). */
  function mix(color, target, share) {
    return color.map(function (v) { return Math.round(v + (target - v) * share); });
  }

  function css(color) { return 'rgb(' + color.join(' ') + ')'; }

  function applyColor(node, hex) {
    var main = rgb(hex);
    var light = luminance(main);
    // White or black text, whichever reads better; the gradient then moves away from the text.
    var whiteText = 1.05 / (light + 0.05) >= (light + 0.05) / 0.05;
    // The colour as text on white: darkened until it is readable.
    var ink = main;
    while (1.05 / (luminance(ink) + 0.05) < 4.5) ink = mix(ink, 0, 0.08);
    node.style.setProperty('--app', css(main));
    node.style.setProperty('--app-end', css(whiteText ? mix(main, 0, 0.4) : mix(main, 255, 0.3)));
    node.style.setProperty('--app-on', whiteText ? '#fff' : '#000');
    node.style.setProperty('--app-ink', css(ink));
    node.style.setProperty('--app-tint', css(mix(main, 255, 0.86)));
  }

  // --- State -----------------------------------------------------------------------------------

  var nameInput = section.querySelector('#app-name');
  var customColor = section.querySelector('#app-color-custom');
  var kinds = Array.prototype.slice.call(section.querySelectorAll('input[name="app-kind"]'));
  var swatches = Array.prototype.slice.call(section.querySelectorAll('input[name="app-color"]'));
  var status = section.querySelector('.app-status');

  var state = { name: '', kind: 'club', color: swatches[0].value, answers: {}, votes: {} };
  var phones = [];

  function sample() { return t[state.kind]; }

  // --- The phone ---------------------------------------------------------------------------------

  /** Builds one phone that starts on the given tab; all phones share the answers and votes. */
  function createPhone(tab) {
    var root = el('div', 'demo-phone');
    var app = el('div', 'demo-app');
    var header = el('div', 'demo-header');
    var emblem = el('span', 'demo-emblem');
    emblem.setAttribute('aria-hidden', 'true');
    var title = el('strong', 'demo-name');
    var subtitle = el('span', 'demo-sub');
    var titles = el('div', 'demo-titles');
    titles.append(title, subtitle);
    header.append(emblem, titles);
    var body = el('div', 'demo-body');
    var nav = el('div', 'demo-tabs');
    var updates = [];

    var tabButtons = Object.keys(t.tabs).map(function (key) {
      var item = button('demo-tab');
      item.append(icon(key), el('span', '', t.tabs[key]));
      item.addEventListener('click', function () { tab = key; phone.build(); });
      nav.appendChild(item);
      return { key: key, node: item };
    });

    app.append(header, body, nav);
    root.appendChild(app);

    function events() {
      var previous = new Date();
      sample().events.forEach(function (event, index) {
        var key = state.kind + index;
        var date = upcoming(event[1], event[2], previous);
        previous = date;
        var card = el('div', 'demo-card demo-event');
        var tile = el('span', 'demo-date');
        tile.setAttribute('aria-hidden', 'true');
        tile.append(
          el('span', 'demo-month', format(date, { month: 'short' }).replace('.', '')),
          el('span', 'demo-day', String(date.getDate()))
        );
        var info = el('div', 'demo-info');
        var place = el('span', 'demo-muted demo-place');
        place.append(icon('place'), el('span', '', event[4]));
        info.append(
          el('strong', '', event[0]),
          el('span', 'demo-muted', format(date, { weekday: 'short', day: 'numeric', month: 'short' }) + ' · ' + t.time(event[3])),
          place
        );
        var row = el('div', 'demo-answer');
        var yes = button('demo-choice', t.yes);
        var no = button('demo-choice', t.no);
        var count = el('span', 'demo-muted');
        [[yes, 'yes'], [no, 'no']].forEach(function (choice) {
          choice[0].addEventListener('click', function () {
            // Tapping the same answer again takes it back.
            state.answers[key] = state.answers[key] === choice[1] ? '' : choice[1];
            refresh();
          });
        });
        row.append(yes, no, count);
        card.append(tile, info, row);
        body.appendChild(card);
        updates.push(function () {
          yes.setAttribute('aria-pressed', String(state.answers[key] === 'yes'));
          no.setAttribute('aria-pressed', String(state.answers[key] === 'no'));
          count.textContent = t.going(event[5] + (state.answers[key] === 'yes' ? 1 : 0));
        });
      });
    }

    function news() {
      sample().news.forEach(function (item, index) {
        var card = el('div', 'demo-card demo-news');
        if (index === 0) {
          var picture = el('span', 'demo-picture');
          picture.setAttribute('aria-hidden', 'true');
          card.appendChild(picture);
        }
        card.append(
          el('span', 'demo-muted', format(daysFromToday(-item[1]), { day: 'numeric', month: 'long', year: 'numeric' })),
          el('strong', '', item[0]),
          el('span', '', item[2])
        );
        body.appendChild(card);
      });
    }

    function polls() {
      sample().polls.forEach(function (poll, index) {
        var key = state.kind + index;
        var card = el('div', 'demo-card demo-poll');
        card.appendChild(el('strong', '', poll[0]));
        var bars = poll[1].map(function (option, choice) {
          var row = button('demo-option');
          var bar = el('span', 'demo-bar');
          var share = el('span', 'demo-share');
          row.append(bar, el('span', 'demo-label', option[0]), share);
          row.addEventListener('click', function () {
            state.votes[key] = state.votes[key] === choice ? undefined : choice;
            refresh();
          });
          card.appendChild(row);
          return { row: row, bar: bar, share: share };
        });
        var note = el('span', 'demo-muted');
        card.appendChild(note);
        body.appendChild(card);
        updates.push(function () {
          var mine = state.votes[key];
          var counts = poll[1].map(function (option, choice) { return option[1] + (mine === choice ? 1 : 0); });
          var total = counts.reduce(function (sum, n) { return sum + n; }, 0);
          bars.forEach(function (bar, choice) {
            var percent = Math.round(counts[choice] / total * 100) + ' %';
            bar.row.setAttribute('aria-pressed', String(mine === choice));
            bar.bar.style.width = counts[choice] / total * 100 + '%';
            bar.share.textContent = percent;
          });
          note.textContent = t.votes(total) + (mine === undefined ? ' · ' + t.pollHint : '');
        });
      });
    }

    var phone = {
      root: root,
      /** Fills the screen anew: after a change of tab or of club/company. */
      build: function () {
        updates = [];
        body.textContent = '';
        ({ events: events, news: news, polls: polls })[tab]();
        body.scrollTop = 0;
        subtitle.textContent = t.tabs[tab];
        tabButtons.forEach(function (item) { item.node.setAttribute('aria-pressed', String(item.key === tab)); });
        phone.update();
      },
      /** Name, colour, answers and votes, without touching the rest. */
      update: function () {
        var name = state.name || sample().name;
        title.textContent = name;
        emblem.textContent = initials(name);
        applyColor(root, state.color);
        updates.forEach(function (update) { update(); });
      }
    };
    phone.build();
    return phone;
  }

  function refresh() { phones.forEach(function (phone) { phone.update(); }); }
  function rebuild() { phones.forEach(function (phone) { phone.build(); }); }

  // --- "Vorführen": the app large, in a dialog that covers the page --------------------------------

  var dialog = el('dialog', 'app-show');
  var bar = el('div', 'app-show-bar');
  var close = button('button button-ghost', t.close);
  bar.append(el('span', '', t.sample), close);
  var stage = el('div', 'app-show-stage');
  dialog.append(bar, stage);
  dialog.setAttribute('aria-label', section.querySelector('h2').textContent);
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
    kinds.forEach(function (input) { input.checked = input.value === state.kind; });
    swatches.forEach(function (input) { input.checked = input.value === state.color; });
    customColor.value = state.color;
  }

  nameInput.addEventListener('input', function () {
    state.name = nameInput.value.trim().slice(0, MAX_NAME);
    refresh();
  });
  kinds.forEach(function (input) {
    input.addEventListener('change', function () { state.kind = input.value; rebuild(); });
  });
  swatches.forEach(function (input) {
    input.style.backgroundColor = input.value;
    input.addEventListener('change', function () {
      state.color = input.value;
      customColor.value = input.value;
      refresh();
    });
  });
  customColor.addEventListener('input', function () {
    state.color = customColor.value;
    swatches.forEach(function (input) { input.checked = input.value === state.color; });
    refresh();
  });

  // --- Shared link: /#name=…&kind=club&color=1f4a9c -------------------------------------------------

  function link() {
    var params = new URLSearchParams({ name: state.name, kind: state.kind, color: state.color.slice(1) });
    return location.origin + location.pathname + '#' + params;
  }

  function openLink() {
    var params = new URLSearchParams(location.hash.slice(1));
    // Anything else behind the "#" is a normal jump to a section.
    if (!params.has('kind') || !/^[0-9a-f]{6}$/i.test(params.get('color') || '')) return;
    state.name = (params.get('name') || '').trim().slice(0, MAX_NAME);
    state.kind = params.get('kind') === 'company' ? 'company' : 'club';
    state.color = '#' + params.get('color').toLowerCase();
    syncControls();
    rebuild();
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
      prefilled = t.message(state.name, state.kind === 'club', state.color);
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
  kinds.forEach(function (input) { if (input.checked) state.kind = input.value; });
  swatches.forEach(function (input) { if (input.checked) state.color = input.value; });
  syncControls();
  rebuild();
  openLink();
  window.addEventListener('hashchange', openLink);
}());
