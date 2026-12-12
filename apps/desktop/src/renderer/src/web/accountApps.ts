// The web app turning apps on for the cloud computer the first time: a sign-in that comes back to this tab, which only
// the web account's own apps flow does (its sign-in returns to /app/account/apps/return, then on to the app's own
// sign-in). The desktop's comes back to its `appubot://` link, which a browser tab never receives.
import { WEB_BASE } from './webCore';

/** Leaves for the account's apps flow: on to `slug`'s sign-in once apps are on, else to the account's apps page. */
export function turnOnAppsInAccount(slug: string | undefined, team: string | undefined): void {
  if (!slug) { location.assign(`${WEB_BASE}/account/apps${team ? `?c=${encodeURIComponent(team)}` : ''}`); return; }
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = `${WEB_BASE}/account/apps/connect`;
  for (const [name, value] of Object.entries({ slug, ...(team ? { c: team } : {}) })) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}
