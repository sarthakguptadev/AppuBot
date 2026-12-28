/**
 * Which browser this is, as the person knows it, for the list of where they are signed in: its name, its version and
 * what it runs on. Arc and Brave say they are Chrome, and an iPad says it is a Mac, so those are told by what else the
 * page can see. A browser that can't be told apart goes by the one it says it is.
 */
import type { DeviceBrowser } from '@appubot/protocol';

/** what is read of the page */
export interface BrowserSigns { userAgent: string; maxTouchPoints?: number; brave?: boolean; arc?: boolean }

const signs = (): BrowserSigns => ({
  userAgent: navigator.userAgent,
  maxTouchPoints: navigator.maxTouchPoints,
  brave: 'brave' in navigator,
  // Arc puts its colours on every page, a moment after it opens
  arc: typeof getComputedStyle === 'function' && !!getComputedStyle(document.documentElement).getPropertyValue('--arc-palette-title'),
});

/** its token in the user agent, the most particular first: Edge and Opera name Chrome too, and Chrome names Safari */
const TOKENS: [name: string, version: RegExp][] = [
  ['Edge', /(?:Edg|EdgA|EdgiOS)\/([\d.]+)/],
  ['Opera', /(?:OPR|OPT|OPiOS)\/([\d.]+)/],
  ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
  ['Safari', /Version\/([\d.]+).*Safari\//],
];

function osOf(s: BrowserSigns): string | undefined {
  const ua = s.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && (s.maxTouchPoints ?? 0) > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return /Linux/.test(ua) ? 'Linux' : undefined;
}

export function readBrowser(s: BrowserSigns = signs()): DeviceBrowser {
  const [name, token] = TOKENS.find(([, re]) => re.test(s.userAgent)) ?? ['Browser', null];
  const os = osOf(s);
  // Chrome's version isn't Arc's or Brave's own
  const other = name === 'Chrome' ? (s.brave ? 'Brave' : s.arc ? 'Arc' : null) : null;
  // 143.0.3650.66 is 143, 27.2 stays
  const version = other ? undefined : token?.exec(s.userAgent)?.[1]?.split('.').slice(0, 2).join('.').replace(/\.0$/, '').slice(0, 20);
  return { name: other ?? name, ...(version ? { version } : {}), ...(os ? { os } : {}) };
}

/** "Safari on iPhone" */
export const browserTitle = (b: DeviceBrowser): string => (b.os ? `${b.name} on ${b.os}` : b.name);
