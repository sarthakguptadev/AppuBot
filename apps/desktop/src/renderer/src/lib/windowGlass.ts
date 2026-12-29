import { useEffect } from 'react';
import { native } from './native';
import { MAC_WINDOW } from './platform';

/**
 * macOS: while the translucent sidebar is on (no html[data-flat], lib/appearance.ts), main lays Liquid Glass under
 * the whole page, flush with the window's edges (electron/windowGlass.ts; macOS 26 and later), over the window's
 * vibrancy and under the page's coat (tokens.css), which tints both alike. The chat and the pages cover it; the rail
 * and the sidebar show it.
 */
export function useWindowGlass(): void {
  useEffect(() => {
    const set = native().windowChrome.windowGlass;
    if (!MAC_WINDOW || !set) return;
    const html = document.documentElement;
    let sent: boolean | undefined;
    const send = (): void => {
      const on = !html.hasAttribute('data-flat');
      if (on === sent) return;
      sent = on;
      void set(on).catch(() => undefined);
    };
    send();
    const attrs = new MutationObserver(send);
    attrs.observe(html, { attributes: true, attributeFilter: ['data-flat'] });
    return () => { attrs.disconnect(); void set(false).catch(() => undefined); };
  }, []);
}
