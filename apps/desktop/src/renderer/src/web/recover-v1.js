// The web app's page when one of its files doesn't load (a deploy serves the old and the new version side by side for
// about a minute, and a file of one is missing from the other): a page left blank waits two seconds and reloads, three
// times at most, then says so with a Reload button. A page with the app on it is never reloaded here (web/missingPart.ts).
//
// Its own file, before the app's (scripts/webRecover.mjs), because the page's policy takes no inline script. Its name
// stays the same from one version to the next, so both have it, and browsers keep it for a year: a change to it needs a
// new name (recover-v2.js), here and in webRecover.mjs.
(function () {
  var KEY = 'appubot:recover';
  var WAIT = 2000;
  var MOST = 3;
  var WELL = 60000;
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
  var timer = 0;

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

  function say() {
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
    button.onclick = function () { location.reload(); };
    box.appendChild(line);
    box.appendChild(button);
    document.body.appendChild(box);
  }

  function decide() {
    timer = 0;
    if (!blank()) return;
    var n = tried();
    // offline a reload loses even this page, and without a count there is no stopping
    if (navigator.onLine === false || n >= MOST || !count(n + 1)) say();
    else location.reload();
  }

  function failed() {
    if (!timer) timer = setTimeout(decide, WAIT);
  }

  // a script or a style of the page itself (an error on one doesn't bubble, so it is caught on the way down)
  window.addEventListener('error', function (e) {
    var el = e.target;
    var url = el && (el.tagName === 'SCRIPT' ? el.src : el.tagName === 'LINK' && el.rel === 'stylesheet' ? el.href : '');
    if (url && url.indexOf(location.origin + '/app/web/assets/') === 0) failed();
  }, true);
  // one the app asks for itself
  window.addEventListener('vite:preloadError', failed);

  // the app has stood for a minute: the next time counts from the start
  setTimeout(function () { if (!blank() && !timer) count(0); }, WELL);
})();
