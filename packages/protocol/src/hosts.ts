/**
 * AppuBot's own addresses: the site (appu.bot) and the account backend (API, sign-in, the web account page), which is
 * served under https://appu.bot/app. They moved from appubot.com; the old hosts keep answering (the site redirects page
 * for page, account.appubot.com serves in full), so anything that checks a host accepts the old one as well as the new.
 * Not here: email stays on appubot.com, the AppuBot Connect relay stays at connect.appubot.com (`CONNECT_RELAY_URL`),
 * and the desktop app's updates stay on GitHub Releases.
 */

/** the website */
export const SITE_URL = 'https://appu.bot';
/** the account backend: the API (`/v1/...`), the browser sign-in and the web account page */
export const ACCOUNT_URL = 'https://appu.bot/app';

/** the addresses before the move, still served */
export const LEGACY_SITE_HOSTS = ['appubot.com', 'www.appubot.com'] as const;
export const LEGACY_ACCOUNT_URL = 'https://account.appubot.com';

/** every host that is AppuBot's website, new first */
export const SITE_HOSTS: readonly string[] = [new URL(SITE_URL).hostname, `www.${new URL(SITE_URL).hostname}`, ...LEGACY_SITE_HOSTS];

/** A page on the website: `siteUrl('/download#phone')` is https://appu.bot/download#phone. */
export function siteUrl(path = ''): string {
  return path ? `${SITE_URL}${path.startsWith('/') || path.startsWith('#') ? '' : '/'}${path}` : SITE_URL;
}
