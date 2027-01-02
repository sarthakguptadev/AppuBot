import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  ready: false,
  sent: [] as { channel: string; payload: unknown }[],
  cloudLinks: [] as string[],
  shown: 0,
  packaged: true,
  handlers: new Set<string>(),
  taken: [] as string[],
  given: [] as string[],
  ran: [] as string[],
  listeners: new Map<string, (...args: unknown[]) => void>(),
}));

vi.mock('node:child_process', async (real) => ({ ...(await real<object>()), execFile: (file: string, args: string[], done: (e: null) => void) => { h.ran.push([file, ...args].join(' ')); done(null); } }));
vi.mock('electron', () => ({
  app: {
    isReady: () => h.ready,
    get isPackaged() { return h.packaged; },
    on: (event: string, fn: (...args: unknown[]) => void) => { h.listeners.set(event, fn); },
    whenReady: () => new Promise(() => undefined),
    isDefaultProtocolClient: (scheme: string) => h.handlers.has(scheme),
    setAsDefaultProtocolClient: (scheme: string) => { h.taken.push(scheme); h.handlers.add(scheme); return true; },
    removeAsDefaultProtocolClient: (scheme: string) => { h.given.push(scheme); h.handlers.delete(scheme); return true; },
  },
}));
vi.mock('./window', () => ({
  mainWindow: () => (h.ready ? { webContents: { isLoading: () => false, send: (channel: string, payload: unknown) => { h.sent.push({ channel, payload }); } } } : null),
  showMainWindow: () => { h.shown++; },
}));
vi.mock('./cloudLinks', () => ({ handleCloudLink: (url: string) => { h.cloudLinks.push(url); return true; } }));

describe('parseCloudLink', async () => {
  const { parseCloudLink } = await import('./deeplinks');
  it('reads the sign-in’s code and state', () => {
    expect(parseCloudLink('appubot://cloud/signed-in?code=abc_DEF-123&state=s1234567')).toEqual({ kind: 'signed-in', code: 'abc_DEF-123', state: 's1234567' });
    expect(parseCloudLink('appubot://cloud/signed-in?error=access_denied&state=s1')).toEqual({ kind: 'signed-in', error: 'access_denied', state: 's1' });
  });
  it('reads the checkout’s return', () => {
    expect(parseCloudLink('appubot://cloud/checkout-done')).toEqual({ kind: 'checkout-done' });
    expect(parseCloudLink('appubot://cloud/invite?token=inv_abcdefghijklmnop')).toEqual({ kind: 'invite' });
    expect(parseCloudLink('appubot://cloud/checkout-done?status=succeeded')).toEqual({ kind: 'checkout-done', status: 'succeeded' });
  });
  it('ignores anything else', () => {
    for (const bad of ['appubot://pair?h=1&p=2&c=3', 'https://cloud/signed-in?code=a&state=b', 'appubot://cloud/signed-in', 'appubot://cloud/signed-in?code=a%20b&state=c', 'appubot://cloud/other', 'appubot://apps/signed-in?code=a&state=b', 'not a url']) {
      expect(parseCloudLink(bad), bad).toBeNull();
    }
  });
});

describe('parseImessageLink', async () => {
  const { parseAppsLink, parseImessageLink } = await import('./deeplinks');
  const state = '0123456789abcdef0123456789abcdef';
  it('reads Photon’s sign-in for a bot’s iMessage, and nothing else', () => {
    expect(parseImessageLink(`appubot://imessage/signed-in?code=ory_ac_Zx9.k~-1&state=${state}`)).toEqual({ code: 'ory_ac_Zx9.k~-1', state });
    expect(parseImessageLink(`appubot://imessage/signed-in?error=access_denied&state=${state}`)).toEqual({ error: 'access_denied', state });
    expect(parseImessageLink(`appubot://apps/signed-in?code=abc&state=${state}`)).toBeNull();
    expect(parseAppsLink(`appubot://imessage/signed-in?code=abc&state=${state}`)).toBeNull();
    expect(parseImessageLink('appubot://imessage/signed-in?code=abc')).toBeNull();
  });
});

describe('directoryLinkSlug', async () => {
  const { directoryLinkSlug } = await import('@appubot/protocol');
  it('reads the directory\u2019s Add to AppuBot link', () => {
    expect(directoryLinkSlug('appubot://directory/add?slug=news-brief')).toBe('news-brief');
    expect(directoryLinkSlug('appubot://directory/add/?slug=job-scout&utm=x')).toBe('job-scout');
    expect(directoryLinkSlug('APPUBOT://Directory/Add?slug=ab')).toBe('ab');
  });
  it('drops anything else: another path, scheme, host or a slug that isn\u2019t one', () => {
    for (const bad of [
      'appubot://directory/add', 'appubot://directory/add?slug=', 'appubot://directory/add?slug=a', 'appubot://directory/add?slug=News',
      'appubot://directory/add?slug=../x', 'appubot://directory/add?slug=a%2Fb', `appubot://directory/add?slug=${'a'.repeat(49)}`,
      'appubot://directory/remove?slug=news-brief', 'appubot://cloud/invite?slug=news-brief', 'https://directory/add?slug=news-brief',
      'https://appu.bot/directory/news-brief', 'not a url',
    ]) expect(directoryLinkSlug(bad), bad).toBeNull();
  });
});

describe('parseAppsLink', async () => {
  const { parseAppsLink } = await import('./deeplinks');
  const state = '0123456789abcdef0123456789abcdef';
  it('reads a Composio sign-in’s code and state, or its refusal', () => {
    expect(parseAppsLink(`appubot://apps/signed-in?code=ac_Zx9.k~-1&state=${state}`)).toEqual({ code: 'ac_Zx9.k~-1', state });
    expect(parseAppsLink(`appubot://apps/signed-in/?state=${state}&code=abc`)).toEqual({ code: 'abc', state });
    expect(parseAppsLink(`appubot://apps/signed-in?error=access_denied&state=${state}`)).toEqual({ error: 'access_denied', state });
    // a refusal with markup in it keeps only plain words
    expect(parseAppsLink('appubot://apps/signed-in?error=%3Cscript%3Ebad')).toEqual({ error: 'scriptbad' });
  });
  it('drops anything that isn’t one', () => {
    for (const bad of [
      'appubot://apps/signed-in',
      'appubot://apps/signed-in?code=abc',
      `appubot://apps/signed-in?code=a%20b&state=${state}`,
      `appubot://apps/signed-in?code=a%3Cb&state=${state}`,
      `appubot://apps/signed-in?code=${'a'.repeat(2001)}&state=${state}`,
      'appubot://apps/signed-in?code=abc&state=short',
      `https://apps/signed-in?code=abc&state=${state}`,
      `appubot://apps/other?code=abc&state=${state}`,
      `appubot://cloud/signed-in?code=abc&state=${state}`,
      'not a url',
    ]) expect(parseAppsLink(bad), bad).toBeNull();
  });
});

describe('parseAppOpenLink', async () => {
  const { parseAppOpenLink, parseAppsLink } = await import('./deeplinks');
  it('reads the app’s slug', () => {
    expect(parseAppOpenLink('appubot://apps/open?app=gmail')).toBe('gmail');
    expect(parseAppOpenLink('appubot://apps/open/?app=microsoft_teams')).toBe('microsoft_teams');
    expect(parseAppOpenLink('appubot://APPS/Open?app=googlecalendar')).toBe('googlecalendar');
    // some platforms fold the host into the path
    expect(parseAppOpenLink('appubot:apps/open?app=gmail')).toBe('gmail');
    expect(parseAppOpenLink('appubot:///apps/open?app=gmail')).toBe('gmail');
  });
  it('drops anything that isn’t one', () => {
    for (const bad of [
      'appubot://apps/open',
      'appubot://apps/open?app=',
      'appubot://apps/open?app=Gmail',
      'appubot://apps/open?app=gmail%2F..',
      'appubot://apps/open?app=g-mail',
      'appubot://apps/open?app=%3Cscript%3E',
      `appubot://apps/open?app=${'a'.repeat(65)}`,
      'appubot://apps/opens?app=gmail',
      'appubot://apps/open/gmail',
      'appubot://cloud/open?app=gmail',
      'appubot://apps/signed-in?app=gmail',
      'https://apps/open?app=gmail',
      'not a url',
    ]) expect(parseAppOpenLink(bad), bad).toBeNull();
  });
  it('leaves a Composio sign-in to parseAppsLink, and is none of its own', () => {
    const state = '0123456789abcdef0123456789abcdef';
    expect(parseAppsLink(`appubot://apps/signed-in?code=abc&state=${state}`)).toEqual({ code: 'abc', state });
    expect(parseAppOpenLink(`appubot://apps/signed-in?code=abc&state=${state}`)).toBeNull();
    expect(parseAppsLink('appubot://apps/open?app=gmail')).toBeNull();
  });
});

describe('handling a link', async () => {
  const { handle } = await import('./deeplinks');
  const state = '0123456789abcdef0123456789abcdef';
  beforeEach(() => { h.ready = true; h.sent.length = 0; h.cloudLinks.length = 0; h.shown = 0; });

  it('opens the Marketplace on the bot or skill a site Add names', () => {
    handle('appubot://marketplace/add?bot=news-brief', () => undefined);
    handle('appubot://marketplace/add?skill=pdf', () => undefined);
    handle('appubot://directory/add?slug=job-scout', () => undefined);
    expect(h.shown).toBe(3);
    expect(h.sent).toEqual([
      { channel: 'appubot:navigate', payload: { to: 'marketplace', id: 'bot:news-brief' } },
      { channel: 'appubot:navigate', payload: { to: 'marketplace', id: 'skill:pdf' } },
      { channel: 'appubot:navigate', payload: { to: 'marketplace', id: 'bot:job-scout' } },
    ]);
    expect(h.cloudLinks).toEqual([]);
  });

  it('drops a Marketplace link with a slug that isn\u2019t one', () => {
    for (const bad of ['appubot://marketplace/add?bot=../../etc', 'appubot://marketplace/add?skill=https://evil.example/x', 'appubot://marketplace/add', 'appubot://directory/add?slug=../x', 'appubot://marketplace/remove?bot=news-brief']) handle(bad, () => undefined);
    expect(h.sent).toEqual([]);
  });

  it('hands a Composio sign-in to the window, which finishes it on the cloud computer', () => {
    handle(`appubot://apps/signed-in?code=abc&state=${state}`, () => undefined);
    expect(h.shown).toBe(1);
    expect(h.sent).toEqual([{ channel: 'appubot:appsSignedIn', payload: { code: 'abc', state } }]);
    // never the core's cloud links
    expect(h.cloudLinks).toEqual([]);
  });

  it('opens Connect apps on the app an app’s page asked for', () => {
    handle('appubot://apps/open?app=microsoft_teams', () => undefined);
    expect(h.shown).toBe(1);
    expect(h.sent).toEqual([{ channel: 'appubot:navigate', payload: { to: 'apps', id: 'microsoft_teams' } }]);
    expect(h.cloudLinks).toEqual([]);
  });

  it('opens nothing for an app link with a bad slug', () => {
    handle('appubot://apps/open?app=../x', () => undefined);
    expect(h.sent).toEqual([]);
    expect(h.cloudLinks).toEqual([]);
  });

  it('sends a malformed one nowhere', () => {
    handle('appubot://apps/signed-in?code=a%3Cb', () => undefined);
    expect(h.sent).toEqual([]);
    expect(h.cloudLinks).toEqual([]);
  });

  it('still takes the cloud’s own links to the core and Settings › Cloud', () => {
    handle('appubot://cloud/checkout-done', () => undefined);
    expect(h.cloudLinks).toEqual(['appubot://cloud/checkout-done']);
    expect(h.sent).toEqual([{ channel: 'appubot:navigate', payload: { to: 'settings', id: 'cloud' } }]);
  });
});

describe('which scheme a build answers', async () => {
  const { schemePlan, asAppLink, ownLink } = await import('./deeplinks');
  it('the installed app takes appubot on every OS', () => {
    for (const os of ['darwin', 'win32', 'linux'] as const) expect(schemePlan(true, os)).toEqual({ scheme: 'appubot', claim: true });
  });
  it('a dev build never takes appubot: it answers appubot-dev and gives appubot back', () => {
    expect(schemePlan(false, 'darwin')).toEqual({ scheme: 'appubot-dev', claim: true, release: 'appubot' });
    expect(schemePlan(false, 'win32')).toEqual({ scheme: 'appubot-dev', claim: true, release: 'appubot' });
    // Linux's handler is the installed app's .desktop entry, never the dev build
    expect(schemePlan(false, 'linux')).toEqual({ scheme: 'appubot-dev', claim: false });
  });
  it('reads a link in its own scheme as the appubot link it stands for, and no other', () => {
    expect(asAppLink('appubot://apps/open?app=gmail', 'appubot')).toBe('appubot://apps/open?app=gmail');
    expect(asAppLink('appubot-dev://apps/open?app=gmail', 'appubot-dev')).toBe('appubot://apps/open?app=gmail');
    expect(asAppLink('AppuBot-Dev://marketplace/add?bot=news-brief', 'appubot-dev')).toBe('appubot://marketplace/add?bot=news-brief');
    expect(asAppLink('appubot-dev://apps/open?app=gmail', 'appubot')).toBeNull();
    expect(asAppLink('appubot://apps/open?app=gmail', 'appubot-dev')).toBeNull();
    expect(asAppLink('https://appu.bot/apps/gmail', 'appubot')).toBeNull();
  });
  it('asks a browser to come back in its own scheme, which it then reads as the same link', () => {
    expect(ownLink('appubot://cloud/signed-in', 'appubot')).toBe('appubot://cloud/signed-in');
    expect(ownLink('appubot://cloud/signed-in', 'appubot-dev')).toBe('appubot-dev://cloud/signed-in');
    expect(asAppLink(`${ownLink('appubot://cloud/signed-in', 'appubot-dev')}?code=c&state=s`, 'appubot-dev')).toBe('appubot://cloud/signed-in?code=c&state=s');
  });
});

describe('registering the scheme', async () => {
  const { registerDeepLinks } = await import('./deeplinks');
  const platform = process.platform;
  const setPlatform = (os: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: os, configurable: true });
  beforeEach(() => {
    h.ready = true; h.sent.length = 0; h.shown = 0; h.taken.length = 0; h.given.length = 0; h.handlers.clear(); h.listeners.clear();
  });
  afterEach(() => { setPlatform(platform); h.packaged = true; });

  it('the installed app takes appubot when it isn\u2019t the handler, and leaves it when it is', () => {
    setPlatform('darwin');
    registerDeepLinks(() => undefined);
    expect(h.taken).toEqual(['appubot']);
    registerDeepLinks(() => undefined);
    expect(h.taken).toEqual(['appubot']);
    expect(h.given).toEqual([]);
  });

  for (const os of ['darwin', 'win32', 'linux'] as const) {
    it(`a dev build on ${os} never takes appubot`, () => {
      setPlatform(os);
      h.packaged = false;
      registerDeepLinks(() => undefined);
      expect(h.taken).not.toContain('appubot');
      expect(h.taken).toEqual(os === 'linux' ? [] : ['appubot-dev']);
    });
  }

  it('a dev build gives back the appubot an older dev build took', () => {
    setPlatform('darwin');
    h.packaged = false;
    h.handlers.add('appubot');
    registerDeepLinks(() => undefined);
    expect(h.given).toEqual(['appubot']);
    expect(h.handlers.has('appubot')).toBe(false);
  });

  it('a dev build opens appubot-dev links and drops the installed app\u2019s', () => {
    setPlatform('darwin');
    h.packaged = false;
    registerDeepLinks(() => undefined);
    const openUrl = h.listeners.get('open-url')!;
    openUrl({ preventDefault: () => undefined }, 'appubot://apps/open?app=gmail');
    expect(h.sent).toEqual([]);
    openUrl({ preventDefault: () => undefined }, 'appubot-dev://apps/open?app=gmail');
    expect(h.sent).toEqual([{ channel: 'appubot:navigate', payload: { to: 'apps', id: 'gmail' } }]);
  });

  it('the installed app opens a link a second instance was started with (Windows, Linux)', () => {
    setPlatform('win32');
    registerDeepLinks(() => undefined);
    h.listeners.get('second-instance')!({}, ['AppuBot.exe', '--flag', 'appubot://marketplace/add?skill=pdf']);
    h.listeners.get('second-instance')!({}, ['AppuBot.exe', 'appubot-dev://marketplace/add?skill=pdf']);
    expect(h.sent).toEqual([{ channel: 'appubot:navigate', payload: { to: 'marketplace', id: 'skill:pdf' } }]);
  });
});

describe('an AppImage', async () => {
  const { appImageEntry, claimForAppImage } = await import('./deeplinks');
  it('writes the entry that hands its links back to it, and again once it has moved', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const data = mkdtempSync(join(tmpdir(), 'appimage-'));
    const entry = () => readFileSync(join(data, 'applications/appubot-appimage.desktop'), 'utf8');
    claimForAppImage('/home/me/AppuBot-x86_64.AppImage', () => undefined, data);
    expect(entry()).toContain('Exec=/home/me/AppuBot-x86_64.AppImage %u\n');
    expect(entry()).toContain('MimeType=x-scheme-handler/appubot;\n');
    expect(h.ran).toEqual([`update-desktop-database ${join(data, 'applications')}`, 'xdg-mime default appubot-appimage.desktop x-scheme-handler/appubot']);
    claimForAppImage('/home/me/My apps/AppuBot.AppImage', () => undefined, data);
    expect(entry()).toContain('Exec="/home/me/My apps/AppuBot.AppImage" %u\n');
    rmSync(data, { recursive: true });
  });
  it('leaves a plain path without quotes, which xdg-open would take for part of the name', () => {
    expect(appImageEntry('/home/me/Apps/AppuBot-2027.102.2+x86_64.AppImage')).toContain('Exec=/home/me/Apps/AppuBot-2027.102.2+x86_64.AppImage %u\n');
  });
  it('quotes what a path may have in it', () => {
    expect(appImageEntry('/a/100%/$b "c"')).toContain('Exec="/a/100%%/\\\\$b \\\\"c\\\\"" %u');
  });
});
