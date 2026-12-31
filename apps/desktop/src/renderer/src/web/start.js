// The desktop window's page before its first paint, sent out by scripts/startMark.mjs with web.html's own style and logo
// in the two places named here: light or dark as it was last (else as the system is), the picked theme's colours, and
// the logo. The app takes over from there (web/startScreen.ts, lib/theme.ts, lib/appearance.ts). The small windows
// (`?view=…`) share the page and start empty.
(function () {
  if (new URLSearchParams(location.search).has('view')) return;
  var html = document.documentElement;
  var picked = 'system', look = null, css = null;
  try {
    picked = localStorage.getItem('appubot:scheme');
    look = localStorage.getItem('appubot:app-theme');
    css = localStorage.getItem('appubot:palette-css');
  } catch (e) { /* storage off: the system's */ }
  var dark = picked === 'dark' || (picked !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  html.dataset.scheme = dark ? 'dark' : 'light';
  html.classList.toggle('dark', dark);
  if (look === 'messages') html.dataset.theme = look;
  function style(id, text) {
    var el = document.createElement('style');
    if (id) el.id = id;
    el.textContent = text;
    document.head.appendChild(el);
  }
  style('', 'START_CSS');
  // the window moves by its top, also where the logo stays with the words of a start that failed
  style('', '#start:not([data-in])::after { content: ""; position: absolute; inset: 0 0 auto; height: 52px; -webkit-app-region: drag; }');
  if (css) style('ab-palette', css);
  document.body.insertAdjacentHTML('beforeend', 'START_MARK');
})();
