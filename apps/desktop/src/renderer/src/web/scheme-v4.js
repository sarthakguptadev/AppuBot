// The web app's page before its first paint: light or dark as picked in Settings (else as the system is), the Messages
// theme and the picked theme's colours, so the page is the app's own colours from the start (web.html's style) and not
// the system's until the app has loaded; and the shape the app last had here (its list's width or fold, its tabs, how
// many bots), which web.html's grey blocks take. The app takes over from there (lib/theme.ts, lib/appearance.ts,
// web/startScreen.ts), which also keep what is read here.
//
// Its own file because the page's policy takes no inline script, sent out by scripts/webRecover.mjs beside recover-v2.js:
// browsers keep it for a year, so a change to it needs a new name.
(function () {
  var html = document.documentElement;
  var get = function (key) { try { return localStorage.getItem(key); } catch (e) { return null; } };
  var read = function (key) { try { return JSON.parse(get(key)) || {}; } catch (e) { return {}; } };
  var write = function (id, css) {
    var style = document.createElement('style');
    if (id) style.id = id;
    style.textContent = css;
    document.head.appendChild(style);
  };

  var picked = read('appubot:web:settings').theme, css = get('appubot:palette-css');
  var dark = picked === 'dark' || (picked !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  html.dataset.scheme = dark ? 'dark' : 'light';
  html.classList.toggle('dark', dark);
  if (get('appubot:app-theme') === 'messages') html.dataset.theme = 'messages';
  if (css) write('ab-palette', css);

  // the list: as wide as it was, folded when it was or when there is no room for it beside a page (sidebarFold.ts)
  var width = Math.min(380, Math.max(240, Number(get('appubot:listWidth')) || 308));
  var fold = function () { html.toggleAttribute('data-start-folded', get('appubot.sidebarFolded') === '1' || innerWidth - 52 - width < 600); };
  fold();
  addEventListener('resize', fold);

  var rules = 'html:not([data-start-folded]){--sk-w:' + width + 'px}';
  var row = read('appubot:tabs:' + (get('appubot:lastComputer') || 'local')), tabs = Array.isArray(row.tabs) ? row.tabs : [];
  var many = Math.min(8, tabs.length || 1);
  rules += 'html .sk-top i:nth-child(-n+' + many + '){display:block}';
  var pins = read('appubot.railPins'), off = 0;
  for (var page in pins) if (pins[page] === false) off++;
  if (off) rules += 'html .sk-rail i:nth-child(n+' + Math.max(2, 7 - off) + '):not(:nth-last-child(-n+2)){display:none}';
  // the page it opens on, its tab on screen last (a phone's opens on the list)
  var last = read('appubot:start'), on = tabs.filter(function (t) { return t && t.id === row.on; })[0];
  if (on && on.at && on.at.page) html.dataset.startPage = on.at.file ? 'file' : on.at.page;
  // what stood on that page, from its corner: where it was with the window as it is now, or, for a page with nothing on it
  // yet (all in its middle), as far from the middle
  var own = last.own || {}, w = innerWidth - 60 - (html.hasAttribute('data-start-folded') ? 64 : width), h = innerHeight - 56;
  if (Array.isArray(own.boxes) && own.page === (html.dataset.startPage || '') && (own.empty || (Math.abs(own.w - w) < 2 && Math.abs(own.h - h) < 2))) {
    html.dataset.startOwn = own.empty ? 'empty' : 'page';
    own.boxes.slice(0, 42).forEach(function (b, i) { rules += '.sk-own i:nth-child(' + (i + 1) + '){left:' + (Number(b[0]) + (w - own.w) / 2) + 'px;top:' + (Number(b[1]) + (h - own.h) / 2) + 'px;width:' + Number(b[2]) + 'px;height:' + Number(b[3]) + 'px;border-radius:' + Number(b[4]) + 'px}'; });
    rules += '.sk-own i:nth-child(n+' + (own.boxes.length + 1) + '){display:none}';
  }
  if (last.tools === 3) rules += 'html .sk-foot i{display:block}';
  // the bots: where each pinned one's picture is, and how far down each row starts (folders and threads between them make room)
  if (Array.isArray(last.pins)) last.pins.slice(0, 6).forEach(function (p, i) { rules += 'html .sk-pins i:nth-child(' + (i + 1) + '){display:block;left:' + Number(p[0]) + 'px;top:' + Number(p[1]) + 'px}'; });
  var rows = last.rows;
  if (Array.isArray(rows)) {
    rules += 'html .sk-r:nth-child(-n+' + (rows.length + 1) + '){display:block}html .sk-r:nth-child(n+' + (rows.length + 2) + '){display:none}';
    for (var i = 0, at = 0; i < rows.length && i < 12; i++, at += 59) if (rows[i] !== at) { rules += 'html:not([data-start-folded]) .sk-r:nth-child(' + (i + 2) + '){margin-top:' + ((Number(rows[i]) || at) - at + (i ? 0 : 8)) + 'px}'; at = Number(rows[i]) || at; }
  }
  write('', rules);
})();
