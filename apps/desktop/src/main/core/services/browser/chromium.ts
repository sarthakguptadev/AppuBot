/**
 * Which Chromium a bot's own browser runs on, and how it is started. A browser already on the computer comes first
 * (Google Chrome, Microsoft Edge, Chromium, Brave: `APPUBOT_BROWSER_PATH` names another); where there is none, Google's
 * Chrome for Testing is downloaded once into the data folder (`browsers/chromium`) the first time a bot needs it. Linux
 * on ARM has no such download: there the person installs Chromium.
 *
 * Every bot's browser is its own process with its own profile folder (its sign-ins), headless: it draws no window on the
 * person's screen, and the app shows its pages through live view instead.
 */
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { unpack } from '../acpRegistry';

export interface BrowserEnv {
  platform: NodeJS.Platform;
  arch: string;
  env: NodeJS.ProcessEnv;
  exists: (path: string) => boolean;
}

const here = (): BrowserEnv => ({ platform: process.platform, arch: process.arch, env: process.env, exists: existsSync });

/** The browsers already on this computer a bot's browser may run on, best first. */
export function browserCandidates(o: BrowserEnv = here()): string[] {
  const named = o.env.APPUBOT_BROWSER_PATH?.trim();
  const list: string[] = named ? [named] : [];
  if (o.platform === 'darwin') {
    const apps = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'];
    const exe: Record<string, string> = { 'Google Chrome': 'Google Chrome', Chromium: 'Chromium', 'Microsoft Edge': 'Microsoft Edge', 'Brave Browser': 'Brave Browser' };
    for (const root of ['/Applications', join(o.env.HOME ?? '', 'Applications')]) {
      for (const a of apps) list.push(join(root, a + '.app', 'Contents', 'MacOS', exe[a]!));
    }
  } else if (o.platform === 'win32') {
    const roots = [o.env.PROGRAMFILES, o.env['PROGRAMFILES(X86)'], o.env.LOCALAPPDATA].filter((r): r is string => !!r);
    for (const r of roots) {
      list.push(join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'));
      list.push(join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      list.push(join(r, 'Chromium', 'Application', 'chrome.exe'));
      list.push(join(r, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'));
    }
  } else {
    // the real binary rather than a wrapper script (AppuBot Cloud's /usr/local/bin/google-chrome adds its own profile)
    list.push('/opt/google/chrome/chrome', '/opt/google/chrome/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome',
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/brave-browser');
  }
  return list.filter((p) => o.exists(p));
}

/** Chrome for Testing's name for this computer's platform; null where Google has no build (Linux on ARM). */
export function downloadPlatform(platform: NodeJS.Platform, arch: string): string | null {
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  if (platform === 'win32') return arch === 'ia32' ? 'win32' : 'win64';
  if (platform === 'linux' && arch === 'x64') return 'linux64';
  return null;
}

/** where the browser's program is inside Chrome for Testing's folder for `platform` */
export function downloadedBinary(dir: string, platform: string): string {
  if (platform.startsWith('mac')) return join(dir, 'chrome-' + platform, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
  if (platform.startsWith('win')) return join(dir, 'chrome-' + platform, 'chrome.exe');
  return join(dir, 'chrome-' + platform, 'chrome');
}

const VERSIONS = 'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json';

/**
 * The downloaded Chromium in `root` (`<data>/browsers/chromium`), downloading it first when it isn't there. Only one
 * download runs at a time (`inFlight`).
 */
let inFlight: Promise<string> | null = null;
export function ensureDownloaded(root: string, o: { fetch: typeof fetch; log: (msg: string) => void; env?: BrowserEnv }): Promise<string> {
  const env = o.env ?? here();
  const platform = downloadPlatform(env.platform, env.arch);
  if (!platform) return Promise.reject(new Error('no-download'));
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    const bin = downloadedBinary(join(root, name), platform);
    if (/^\d+\.\d+/.test(name) && env.exists(bin)) return Promise.resolve(bin);
  }
  inFlight ??= (async () => {
    const res = await o.fetch(VERSIONS);
    if (!res.ok) throw new Error('could not read the browser download list: HTTP ' + res.status);
    const list = await res.json() as { channels: { Stable: { version: string; downloads: { chrome: { platform: string; url: string }[] } } } };
    const stable = list.channels.Stable;
    const url = stable.downloads.chrome.find((d) => d.platform === platform)?.url;
    if (!url || !url.startsWith('https://')) throw new Error('no browser download for ' + platform);
    const dir = join(root, stable.version);
    const part = dir + '.part';
    rmSync(part, { recursive: true, force: true });
    mkdirSync(part, { recursive: true });
    o.log('bot browser: downloading Chromium ' + stable.version + ' for ' + platform);
    const zip = join(part, 'chrome.zip');
    const dl = await o.fetch(url);
    if (!dl.ok || !dl.body) throw new Error('the browser download failed: HTTP ' + dl.status);
    await pipeline(Readable.fromWeb(dl.body as never), createWriteStream(zip));
    if (statSync(zip).size < 10_000_000) throw new Error('the browser download is incomplete');
    await unpack(url, zip, part, 'Chromium');
    rmSync(zip, { force: true });
    rmSync(dir, { recursive: true, force: true });
    const { renameSync } = await import('node:fs');
    renameSync(part, dir);
    const bin = downloadedBinary(dir, platform);
    if (!existsSync(bin)) throw new Error('the browser download has no program in it');
    return bin;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

/** The size of a bot's browser page, in CSS px. */
export const VIEWPORT = { width: 1280, height: 800 };

/**
 * How a bot's browser starts: headless (no window on the person's screen), its own profile, a debugging port of the
 * system's choosing (read back from the browser's first lines). `container`: an AppuBot Cloud computer or a Linux
 * running as root, where Chromium's sandbox can't start and /dev/shm is small. `noSandbox`: a Linux whose AppArmor
 * keeps a browser it has no profile for from making its sandbox (Ubuntu 23.10 on, for a downloaded Chromium).
 */
export function launchArgs(profile: string, o: { platform: NodeJS.Platform; container: boolean; noSandbox?: boolean }): string[] {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    '--window-size=' + VIEWPORT.width + ',' + VIEWPORT.height,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    '--disable-features=Translate,MediaRouter,OptimizationHints,DialMediaRouteProvider',
    '--mute-audio',
    '--hide-crash-restore-bubble',
    '--password-store=basic',
  ];
  // a Mac would ask for the person's keychain password to read the profile's saved passwords
  if (o.platform === 'darwin') args.push('--use-mock-keychain');
  if (o.container) args.push('--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--renderer-process-limit=4');
  else if (o.noSandbox) args.push('--no-sandbox');
  args.push('about:blank');
  return args;
}

/** the browser stopped at once because it could not make its sandbox here */
export function sandboxRefused(output: string): boolean { return /No usable sandbox/i.test(output); }

/** `DevTools listening on ws://…` in the browser's output: its address */
export function devtoolsUrl(output: string): string | null {
  return /DevTools listening on (ws:\/\/\S+)/.exec(output)?.[1] ?? null;
}

/** what a headless browser says it is, as the browser it is (some sites refuse a "HeadlessChrome") */
export function plainUserAgent(ua: string): string {
  return ua.replace(/HeadlessChrome\//, 'Chrome/');
}
