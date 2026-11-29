// The phones in the hero of the home page (German and English). They are plain links to the
// apps they show; this script only adds play: drag a phone with the mouse or a finger to move it,
// and the phone you touch, drag or focus comes to the front. A click or tap without dragging
// still opens the app. Loaded from this host only (the site's CSP allows no inline scripts).
(function () {
  'use strict';

  var box = document.querySelector('.hero-phones');
  if (!box || !window.PointerEvent) return;

  var phones = Array.prototype.slice.call(box.querySelectorAll('.phone'));
  // A pointer that moves less than this many pixels is a click, not a drag.
  var CLICK_SLOP = 6;
  var top = 10;

  function bringToFront(phone) {
    top += 1;
    phone.style.zIndex = String(top);
    phones.forEach(function (other) {
      other.classList.toggle('is-front', other === phone);
      other.classList.toggle('is-behind', other !== phone);
    });
  }

  phones.forEach(function (phone) {
    // Where the phone was moved to so far (it starts at its place from the stylesheet).
    var offsetX = 0;
    var offsetY = 0;
    var drag = null;
    var dragged = false;

    phone.addEventListener('focus', function () { bringToFront(phone); });

    phone.addEventListener('pointerdown', function (event) {
      if (event.button !== 0) return;
      bringToFront(phone);
      dragged = false;
      drag = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        baseX: offsetX,
        baseY: offsetY,
        bounds: limits(phone)
      };
    });

    phone.addEventListener('pointermove', function (event) {
      if (!drag || event.pointerId !== drag.id) return;
      var dx = event.clientX - drag.startX;
      var dy = event.clientY - drag.startY;
      if (!dragged) {
        if (Math.abs(dx) < CLICK_SLOP && Math.abs(dy) < CLICK_SLOP) return;
        dragged = true;
        phone.setPointerCapture(drag.id);
        phone.classList.add('is-dragging');
      }
      offsetX = clamp(drag.baseX + dx, drag.bounds.minX, drag.bounds.maxX);
      offsetY = clamp(drag.baseY + dy, drag.bounds.minY, drag.bounds.maxY);
      // The individual translate property adds to the floating animation's transform.
      phone.style.translate = offsetX + 'px ' + offsetY + 'px';
    });

    function end(event) {
      if (!drag || event.pointerId !== drag.id) return;
      drag = null;
      phone.classList.remove('is-dragging');
    }
    phone.addEventListener('pointerup', end);
    phone.addEventListener('pointercancel', end);

    // After a drag the browser still fires a click; that one must not open the app.
    phone.addEventListener('click', function (event) {
      if (dragged) {
        event.preventDefault();
        dragged = false;
      }
    });

    // How far the phone may move: it stays inside the hero box, so it never covers the text.
    function limits(el) {
      var area = box.getBoundingClientRect();
      var rect = el.getBoundingClientRect();
      // A phone that already sticks out a little (it is tilted) may stay where it is.
      return {
        minX: Math.min(offsetX, offsetX + area.left - rect.left),
        maxX: Math.max(offsetX, offsetX + area.right - rect.right),
        minY: Math.min(offsetY, offsetY + area.top - rect.top),
        maxY: Math.max(offsetY, offsetY + area.bottom - rect.bottom)
      };
    }
  });

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }
}());
