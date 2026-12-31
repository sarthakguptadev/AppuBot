// The web app's page before its first paint: light or dark as picked in Settings (else as the system is), the Messages
// theme and the picked theme's colours, so the page is the chat's own colour from the start (web.html's style) and not
// the system's until the app has loaded. The app takes over from there (lib/theme.ts, lib/appearance.ts), which also keep
// what is read here.
//
// Its own file because the page's policy takes no inline script, sent out by scripts/webRecover.mjs beside recover-v2.js:
// browsers keep it for a year, so a change to it needs a new name.
(function () {
  var html = document.documentElement;
  var picked = 'system', look = null, css = null;
  try {
    picked = JSON.parse(localStorage.getItem('appubot:web:settings') || '{}').theme;
    look = localStorage.getItem('appubot:app-theme');
    css = localStorage.getItem('appubot:palette-css');
  } catch (e) { /* storage off or spoilt: the system's */ }
  var dark = picked === 'dark' || (picked !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  html.dataset.scheme = dark ? 'dark' : 'light';
  html.classList.toggle('dark', dark);
  if (look === 'messages') html.dataset.theme = look;
  if (css) {
    var style = document.createElement('style');
    style.id = 'ab-palette';
    style.textContent = css;
    document.head.appendChild(style);
  }
})();
