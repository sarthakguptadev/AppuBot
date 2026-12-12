// "Open in browser" on an app's page at appu.bot (https://appu.bot/app?app=<slug>, the slug rule of the desktop's
// `appubot://apps/open`): once the window is on the cloud computer, Connect apps on that app with its Add the next
// click (a sign-in page can't open without one), and the address goes back to plain /app. A slug outside the rule
// opens the directory.
import { ui } from '../lib/store';
import { PENDING_ADD_KEY, marketItemOf, pendingAddOf } from '@appubot/protocol';
import { whenPlaced } from '../features/cloud/cloudClient';
import { openMarketItem } from '../features/marketplace/marketplaceStore';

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

/**
 * Add on a bot's or a skill's page at appu.bot, in the web app: the address asks for it (`?bot=<slug>` or
 * `?skill=<slug>`), or the site saved it before a sign-in took the address away (protocol `PENDING_ADD_KEY`). Once the
 * window is on its computer the Marketplace opens with it, where its Add brings it in; the address goes back to plain
 * /app and the saved one is forgotten.
 */
export function openMarketFromAddress(): void {
  const q = new URLSearchParams(location.search);
  let saved: string | null = null;
  try { saved = localStorage.getItem(PENDING_ADD_KEY); localStorage.removeItem(PENDING_ADD_KEY); } catch { /* storage off */ }
  const item = marketItemOf(q) ?? pendingAddOf(saved);
  if (q.has('bot') || q.has('skill')) {
    const u = new URL(location.href);
    u.searchParams.delete('bot');
    u.searchParams.delete('skill');
    history.replaceState(history.state, '', `${u.pathname}${u.search}${u.hash}`);
  }
  if (item) whenPlaced(() => openMarketItem(item));
}
