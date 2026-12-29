// The web app's page when one of its files doesn't load. For about a minute after a deploy some places answer with the
// new page and not yet with its files, or the other way round. A page left blank asks for the missing files itself, past
// whatever the browser remembers of them, and reloads once they are all there or the page has changed. After three
// minutes, or when reloads don't help, it says so with a Reload button. A page with the app on it is never reloaded here
// (web/missingPart.ts).
//
// Its own file, before the app's (scripts/webRecover.mjs), because the page's policy takes no inline script. Its name
// stays the same from one version to the next, so both have it, and browsers keep it for a year: a change to it needs a
// new name (recover-v3.js), here and in webRecover.mjs, which goes on sending out the one before for pages that ask for it.
(function () {
  var KEY = 'appubot:recover';
  var FILES = location.origin + '/app/web/assets/';
  var WAIT = 2000;
  var STEP = 1000;
  var EVERY = 5000;
  var LONG = 180000;
  var MOST = 5;
  var WELL = 60000;
  var SLOW = 20000;
  var TEXT = {
    en: ['AppuBot didn’t load', 'Reload'],
    es: ['AppuBot no se ha cargado', 'Recargar'],
    fr: ['AppuBot ne s’est pas chargé', 'Recharger'],
    de: ['AppuBot wurde nicht geladen', 'Neu laden'],
    it: ['AppuBot non si è caricato', 'Ricarica'],
    'pt-BR': ['O AppuBot não carregou', 'Recarregar'],
    nl: ['AppuBot is niet geladen', 'Opnieuw laden'],
    pl: ['AppuBot się nie załadował', 'Załaduj ponownie'],
    tr: ['AppuBot yüklenmedi', 'Yeniden yükle'],
    uk: ['AppuBot не завантажився', 'Перезавантажити'],
    ru: ['AppuBot не загрузился', 'Перезагрузить'],
    ar: ['لم يتم تحميل AppuBot', 'إعادة التحميل'],
    hi: ['AppuBot लोड नहीं हुआ', 'फिर से लोड करें'],
    bn: ['AppuBot লোড হয়নি', 'আবার লোড করুন'],
    id: ['AppuBot tidak termuat', 'Muat ulang'],
    vi: ['AppuBot chưa tải được', 'Tải lại'],
    th: ['โหลด AppuBot ไม่สำเร็จ', 'โหลดใหม่'],
    ja: ['AppuBot を読み込めませんでした', '再読み込み'],
    'zh-CN': ['AppuBot 未能加载', '重新加载'],
    ko: ['AppuBot을 불러오지 못했어요', '새로고침'],
  };
  var busy = false;

  function blank() {
    var root = document.getElementById('root');
    return !root || !root.firstElementChild;
  }

  function tried() {
    try { return Number(sessionStorage.getItem(KEY)) || 0; } catch (e) { return MOST; }
  }

  function count(n) {
    try {
      if (n) sessionStorage.setItem(KEY, String(n)); else sessionStorage.removeItem(KEY);
      return true;
    } catch (e) { return false; }
  }

  function words() {
    var asked = [];
    try { asked.push(localStorage.getItem('appubot:language')); } catch (e) { /* the browser's */ }
    asked = asked.concat(navigator.languages || [], navigator.language);
    for (var i = 0; i < asked.length; i++) {
      var tag = asked[i];
      if (!tag || tag === 'auto') continue;
      if (TEXT[tag]) return { lang: tag, text: TEXT[tag] };
      for (var code in TEXT) if (code.split('-')[0] === tag.split('-')[0].toLowerCase()) return { lang: code, text: TEXT[code] };
    }
    return { lang: 'en', text: TEXT.en };
  }

  /** the page's own scripts and styles, by address: the ones it names and the ones the app has asked for since */
  function files() {
    var all = {};
    var add = function (url) { if (url && url.indexOf(FILES) === 0 && /\.(js|css)$/.test(url)) all[url] = true; };
    document.querySelectorAll('script[src]').forEach(function (el) { add(el.src); });
    document.querySelectorAll('link[href]').forEach(function (el) { add(el.href); });
    performance.getEntriesByType('resource').forEach(function (e) { add(e.name); });
    return Object.keys(all);
  }

  /** whether a file is there. `reload` goes past the browser's copy, a missing one too, and leaves the new one in its place */
  function there(url, cache) {
    var stop = new AbortController();
    var late = setTimeout(function () { stop.abort(); }, SLOW);
    return fetch(url, { cache: cache, signal: stop.signal }).then(function (r) {
      return r.blob().then(function () { return r.ok; });
    }).catch(function () { return false; }).then(function (ok) { clearTimeout(late); return ok; });
  }

  /** the ones of these that are still missing */
  function missing(urls, fresh) {
    return Promise.all(urls.map(function (url) {
      return there(url, fresh ? 'reload' : 'default').then(function (ok) { return ok || fresh ? ok : there(url, 'reload'); });
    })).then(function (ok) { return urls.filter(function (_, i) { return !ok[i]; }); });
  }

  /** whether the page is another version's by now, or a sign-in */
  function changed() {
    var app = document.querySelector('script[type="module"][src]');
    return fetch(location.href, { cache: 'no-store' }).then(function (r) {
      return r.text().then(function (html) { return r.ok && !!app && html.indexOf(app.getAttribute('src')) < 0; });
    }).catch(function () { return false; });
  }

  function say() {
    show(false);
    if (document.getElementById('recover')) return;
    var w = words();
    var box = document.createElement('div');
    box.id = 'recover';
    box.lang = w.lang;
    box.dir = w.lang === 'ar' ? 'rtl' : 'ltr';
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;font:15px/1.4 -apple-system,system-ui,sans-serif;background:Canvas;color:CanvasText';
    var line = document.createElement('p');
    line.style.cssText = 'margin:0';
    line.textContent = w.text[0];
    var button = document.createElement('button');
    button.type = 'button';
    button.style.cssText = 'height:36px;padding:0 18px;border:0;border-radius:9999px;font:inherit;font-weight:500;background:CanvasText;color:Canvas;cursor:pointer';
    button.textContent = w.text[1];
    button.onclick = function () { button.disabled = true; button.style.opacity = '.5'; count(0); window.appubotReload(); };
    box.appendChild(line);
    box.appendChild(button);
    document.body.appendChild(box);
  }

  /** a small ring while it waits */
  function show(on) {
    var ring = document.getElementById('recovering');
    if (!on) { if (ring) ring.remove(); return; }
    if (ring) return;
    ring = document.createElement('div');
    ring.id = 'recovering';
    ring.style.cssText = 'position:fixed;top:50%;left:50%;width:20px;height:20px;margin:-10px;box-sizing:border-box;border:2px solid GrayText;border-top-color:transparent;border-radius:9999px';
    document.body.appendChild(ring);
    if (ring.animate) ring.animate({ transform: ['none', 'rotate(360deg)'] }, { duration: 900, iterations: Infinity });
  }

  function reload() {
    var n = tried();
    // without a count there is no stopping
    if (n >= MOST || !count(n + 1)) say(); else location.reload();
  }

  function look(urls, until, wait) {
    if (!blank()) { busy = false; show(false); return; }
    // offline a reload loses even this page
    if (navigator.onLine === false) { say(); return; }
    show(true);
    missing(urls, tried() > 0).then(function (left) {
      return left.length ? changed().then(function (is) { return is ? [] : left; }) : left;
    }).then(function (left) {
      if (!blank()) { busy = false; show(false); } else if (!left.length) reload(); else if (Date.now() > until) say();
      else setTimeout(function () { look(left, until, Math.min(wait + STEP, EVERY)); }, wait);
    });
  }

  function failed() {
    if (busy) return;
    busy = true;
    setTimeout(function () { look(files(), Date.now() + LONG, STEP); }, WAIT * (tried() % MOST + 1));
  }

  /** Reload, for the button here and the app's own (missingPart.ts): the files a browser remembers as missing are asked for first */
  window.appubotReload = function () {
    var go = function () { location.reload(); };
    setTimeout(go, SLOW / 2);
    missing(files(), false).then(go, go);
  };

  // a script or a style of the page itself (an error on one doesn't bubble, so it is caught on the way down)
  window.addEventListener('error', function (e) {
    var el = e.target;
    var url = el && (el.tagName === 'SCRIPT' ? el.src : el.tagName === 'LINK' && el.rel === 'stylesheet' ? el.href : '');
    if (url && url.indexOf(FILES) === 0) failed();
  }, true);
  // one the app asks for itself
  window.addEventListener('vite:preloadError', failed);
  // back online with nothing on the page
  window.addEventListener('online', function () { if (document.getElementById('recover') && blank()) window.appubotReload(); });

  // the app has stood for a minute: the next time counts from the start
  setTimeout(function () { if (!blank() && !busy) count(0); }, WELL);
})();
