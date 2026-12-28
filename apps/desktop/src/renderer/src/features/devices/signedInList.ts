/**
 * The places a person is signed in to AppuBot Cloud, as Settings › Devices says them: whose they are, in what order, and
 * the line under each one's name (its browser, roughly where it is, when it was last there).
 */
import type { Device, DevicePlace } from '@appubot/protocol';

/** the browsers with a logo of their own here (browserLogos.tsx) */
export const BROWSER_LOGOS = ['arc', 'brave', 'chrome', 'edge', 'firefox', 'opera', 'safari'] as const;
export type BrowserLogoId = (typeof BROWSER_LOGOS)[number];

/** Which logo a browser has. A page from before it said its browser named itself "Safari on Mac". */
export function logoOf(d: Pick<Device, 'name' | 'browser'>): BrowserLogoId | null {
  const name = (d.browser?.name ?? /^(\S+) on /.exec(d.name)?.[1] ?? '').toLowerCase();
  return BROWSER_LOGOS.find((x) => x === name) ?? null;
}

/** The person's own, this one first, then those open now, then the ones seen last. */
export function signedInHere(devices: readonly Device[], selfId: string | null | undefined): Device[] {
  const seen = (d: Device): number => d.lastSeenAt ?? d.pairedAt;
  return devices.filter((d) => d.mine !== false).sort((a, b) => Number(b.id === selfId) - Number(a.id === selfId) || Number(b.online) - Number(a.online) || seen(b) - seen(a));
}

/** "Bengaluru, India" */
export function placeText(p: DevicePlace | undefined, locale: string): string {
  let country = '';
  try { country = p?.country ? new Intl.DisplayNames([locale], { type: 'region' }).of(p.country) ?? '' : ''; } catch { /* no such country */ }
  // a city that is its own country is said once
  return [...new Set([p?.city, country].filter(Boolean))].join(', ');
}

const DAY = 24 * 60;
/** "5 minutes ago", "3 hours ago", "5 days ago"; after a month, the date */
export function longAgo(at: number, now: number, locale: string): string {
  const min = Math.max(1, Math.round((now - at) / 60_000));
  if (min >= 30 * DAY) return new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
  const say = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });
  return min < 60 ? say.format(-min, 'minute') : min < DAY ? say.format(-Math.round(min / 60), 'hour') : say.format(-Math.round(min / DAY), 'day');
}
