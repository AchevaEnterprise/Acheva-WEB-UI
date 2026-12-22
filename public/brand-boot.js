/*
 * The loading screen, before the app starts (white-label §3). Acheva's own
 * addresses show Acheva's mark, as always. A partner's address shows the
 * icon remembered from its last visit (core/brand/brand.service.ts writes
 * it), or a plain ring on a first visit: never Acheva's mark.
 *
 * The address rule is `isAchevaHost` in core/brand/brand-rules.ts: keep the
 * two in step. Hand-kept copy in the staff, student and management apps.
 * `data-acheva-mark="none"` on the splash keeps Acheva's addresses blank, as
 * the management portal always was.
 */
(function () {
  var splash = document.getElementById('boot-splash');
  if (!splash) return;
  var host = location.hostname.toLowerCase().replace(/\.$/, '');
  var acheva =
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    ['acheva.app', 'vercel.app', 'railway.app'].some(function (domain) {
      return host === domain || host.slice(-domain.length - 1) === '.' + domain;
    });

  var mark = null;
  if (acheva) {
    if (splash.getAttribute('data-acheva-mark') === 'none') return;
    mark = 'icons/logos/acheva-letter.svg';
  } else {
    try {
      var stored = JSON.parse(localStorage.getItem('acheva-brand:' + host) || 'null');
      var url = stored && typeof stored.splash === 'string' ? new URL(stored.splash) : null;
      var local = url && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
      if (url && (url.protocol === 'https:' || local) && url.pathname.indexOf('/branding/assets/') === 0) {
        mark = url.href;
      }
    } catch (e) {
      mark = null;
    }
  }

  if (mark) {
    var img = document.createElement('img');
    img.src = mark;
    img.alt = '';
    img.width = 100;
    img.height = 100;
    img.style.objectFit = 'contain';
    splash.appendChild(img);
  } else {
    var ring = document.createElement('span');
    ring.className = 'boot-ring';
    splash.appendChild(ring);
  }
})();
