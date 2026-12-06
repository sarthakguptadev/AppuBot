/**
 * AppuBot's own addresses: the site (appu.bot), the account backend (API, sign-in, the web account page) and the
 * update feed. They moved from appubot.com; the old hosts keep answering (the site redirects page for page, the backend
 * and the feeds serve in full), so anything that checks a host accepts the old one as well as the new.
 * Not here: email stays on appubot.com, and the AppuBot Connect relay stays at connect.appubot.com (`CONNECT_RELAY_URL`).
 */

/** the website */
export const SITE_URL = 'https://appu.bot';
/** the account backend: the API (`/v1/...`), the browser sign-in and the web account page */
export const ACCOUNT_URL = 'https://account.appu.bot';
/** the update feed (the desktop app's under `/desktop`) */
export const UPDATES_URL = 'https://updates.appu.bot';

/** the hosts before the move, still served */
export const LEGACY_SITE_HOSTS = ['appubot.com', 'www.appubot.com'] as const;
export const LEGACY_ACCOUNT_HOST = 'account.appubot.com';
export const LEGACY_UPDATES_HOST = 'updates.appubot.com';

/** every host that is AppuBot's website, new first */
export const SITE_HOSTS: readonly string[] = [new URL(SITE_URL).hostname, `www.${new URL(SITE_URL).hostname}`, ...LEGACY_SITE_HOSTS];
/** every host that is AppuBot's account backend, new first */
export const ACCOUNT_HOSTS: readonly string[] = [new URL(ACCOUNT_URL).hostname, LEGACY_ACCOUNT_HOST];
/** every host that serves AppuBot's updates, new first */
export const UPDATES_HOSTS: readonly string[] = [new URL(UPDATES_URL).hostname, LEGACY_UPDATES_HOST];

/** A page on the website: `siteUrl('/download#phone')` is https://appu.bot/download#phone. */
export function siteUrl(path = ''): string {
  return path ? `${SITE_URL}${path.startsWith('/') || path.startsWith('#') ? '' : '/'}${path}` : SITE_URL;
}
