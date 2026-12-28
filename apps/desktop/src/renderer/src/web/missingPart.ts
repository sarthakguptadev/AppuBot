/**
 * The web app with a part whose file doesn't load (a tab open since before a deploy asks for files the new version
 * doesn't have): the strip over the page says so, with Reload. The page is never reloaded by itself, so nothing being typed is lost; a page
 * left blank is `recover-v2.js`'s. Offline it says nothing: a reload would lose the page.
 */
import { t } from '../lib/i18n';
import { APP_SPOT } from '../lib/said';
import { pushToast } from '../lib/store';

/** recover-v2.js's, which first asks again for files the browser remembers as missing */
const reload = (): void => { const w = window as { appubotReload?: () => void }; if (w.appubotReload) w.appubotReload(); else location.reload(); };

export function watchMissingParts(): () => void {
  const on = (): void => {
    if (navigator.onLine === false) return;
    pushToast({ id: 'missing-part', level: 'warning', sticky: true, at: APP_SPOT, title: t('app.partFailed'), actions: [{ label: t('dashboard.reload'), primary: true, onClick: reload }] });
  };
  window.addEventListener('vite:preloadError', on);
  return () => window.removeEventListener('vite:preloadError', on);
}
