// "Open in browser" on an app's page at appu.bot (https://appu.bot/app?app=<slug>, the slug rule of the desktop's
// `appubot://apps/open`): once the window is on the cloud computer, Connect apps on that app with its Add the next
// click (a sign-in page can't open without one), and the address goes back to plain /app. A slug outside the rule
// opens the directory.
import { ui } from '../lib/store';
import { whenPlaced } from '../features/cloud/cloudClient';

const SLUG = /^[a-z0-9_]{1,64}$/;

/** The app the address asks for: its slug, `''` for one outside the rule, null when it asks for none. */
export function appInAddress(search = location.search): string | null {
  const q = new URLSearchParams(search);
  if (!q.has('app')) return null;
  const slug = q.get('app') ?? '';
  return SLUG.test(slug) ? slug : '';
}

export function openAppFromAddress(): void {
  const slug = appInAddress();
  if (slug === null) return;
  const open = () => {
    ui.openApps('browse', slug || undefined);
    const u = new URL(location.href);
    u.searchParams.delete('app');
    history.replaceState(history.state, '', `${u.pathname}${u.search}${u.hash}`);
  };
  whenPlaced(open);
}
