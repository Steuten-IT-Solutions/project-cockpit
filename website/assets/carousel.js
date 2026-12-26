// The carousels with our projects (home page and club app page, German and English). The cards
// already sit in a row that visitors can swipe or scroll (plain CSS, see .projects in site.css);
// this script only adds the arrows and dots below it. It never moves by itself.
// Loaded from this host only (the site's CSP allows no inline scripts).
(function () {
  'use strict';

  var english = document.documentElement.lang === 'en';
  var text = english
    ? { prev: 'Previous projects', next: 'More projects', dot: 'Show project ' }
    : { prev: 'Vorherige Projekte', next: 'Weitere Projekte', dot: 'Projekt anzeigen: ' };

  function button(className, label) {
    var element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.setAttribute('aria-label', label);
    return element;
  }

  Array.prototype.forEach.call(document.querySelectorAll('.carousel'), function (carousel) {
    var row = carousel.querySelector('.projects');
    var cards = Array.prototype.slice.call(row.children);
    var controls = document.createElement('div');
    var dots = document.createElement('div');
    var prev = button('carousel-arrow', text.prev);
    var next = button('carousel-arrow carousel-next', text.next);
    // Scroll positions the row can stop at. Where several cards fit side by side, the last cards
    // share the final position, so there are fewer stops (and dots) than cards.
    var stops = [];

    controls.className = 'carousel-controls';
    dots.className = 'carousel-dots';
    controls.append(prev, dots, next);
    carousel.append(controls);

    function current() {
      var best = 0;
      stops.forEach(function (stop, index) {
        if (Math.abs(stop - row.scrollLeft) < Math.abs(stops[best] - row.scrollLeft)) best = index;
      });
      return best;
    }

    function update() {
      var active = current();
      prev.disabled = active === 0;
      next.disabled = active === stops.length - 1;
      Array.prototype.forEach.call(dots.children, function (dot, index) {
        if (index === active) dot.setAttribute('aria-current', 'true');
        else dot.removeAttribute('aria-current');
      });
    }

    // The browser animates this (scroll-behavior in site.css), except with reduced motion.
    function show(index) {
      row.scrollTo({ left: stops[Math.max(0, Math.min(index, stops.length - 1))] });
    }

    function measure() {
      var end = row.scrollWidth - row.clientWidth;
      stops = [];
      cards.forEach(function (card) {
        var stop = Math.min(card.offsetLeft - cards[0].offsetLeft, end);
        // Rounding can leave a difference of a pixel or two between equal positions.
        if (!stops.length || stop - stops[stops.length - 1] > 2) stops.push(stop);
      });
      // Everything fits: nothing to turn.
      controls.hidden = stops.length < 2;
      if (dots.children.length !== stops.length) {
        dots.replaceChildren.apply(dots, stops.map(function (_, index) {
          var dot = button('carousel-dot', text.dot + cards[index].querySelector('h3').textContent);
          dot.addEventListener('click', function () { show(index); });
          return dot;
        }));
      }
      update();
    }

    prev.addEventListener('click', function () { show(current() - 1); });
    next.addEventListener('click', function () { show(current() + 1); });
    // Keyboard: bring a card that only peeks in fully into view when it gets the focus.
    cards.forEach(function (card, index) {
      card.addEventListener('focus', function () {
        if (card.matches(':focus-visible')) show(index);
      });
    });
    row.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', measure);
    measure();
  });
})();
