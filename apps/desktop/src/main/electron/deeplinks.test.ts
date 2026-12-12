import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  ready: false,
  sent: [] as { channel: string; payload: unknown }[],
  cloudLinks: [] as string[],
  shown: 0,
  fetched: [] as string[],
  answer: null as null | (() => Promise<unknown>),
}));

vi.mock('electron', () => ({ app: { isReady: () => h.ready, on: () => undefined, whenReady: () => new Promise(() => undefined), setAsDefaultProtocolClient: () => true } }));
vi.mock('./window', () => ({
  mainWindow: () => (h.ready ? { webContents: { isLoading: () => false, send: (channel: string, payload: unknown) => { h.sent.push({ channel, payload }); } } } : null),
  showMainWindow: () => { h.shown++; },
}));
vi.mock('./cloudLinks', () => ({ handleCloudLink: (url: string) => { h.cloudLinks.push(url); return true; } }));
vi.mock('./directory', () => ({ directoryBotForLink: (slug: string) => { h.fetched.push(slug); return h.answer ? h.answer() : Promise.resolve({ name: 'News Brief' }); } }));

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
  beforeEach(() => { h.ready = true; h.sent.length = 0; h.cloudLinks.length = 0; h.shown = 0; h.fetched.length = 0; h.answer = null; });

  it('opens a directory bot\u2019s preview: the slug at once, then its file', async () => {
    handle('appubot://directory/add?slug=news-brief', () => undefined);
    expect(h.shown).toBe(1);
    expect(h.fetched).toEqual(['news-brief']);
    expect(h.sent).toEqual([{ channel: 'appubot:botFile', payload: { slug: 'news-brief' } }]);
    await Promise.resolve();
    expect(h.sent[1]).toEqual({ channel: 'appubot:botFile', payload: { slug: 'news-brief', file: { name: 'News Brief' } } });
    expect(h.cloudLinks).toEqual([]);
  });

  it('tells the window when the directory bot couldn\u2019t be fetched or read', async () => {
    h.answer = () => Promise.reject(new Error('HTTP 404'));
    handle('appubot://directory/add?slug=gone', () => undefined);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.at(-1)).toEqual({ channel: 'appubot:botFile', payload: { slug: 'gone', failed: true } });
  });

  it('drops a directory link with a slug that isn\u2019t one, fetching nothing', () => {
    for (const bad of ['appubot://directory/add?slug=../../etc', 'appubot://directory/add?slug=https://evil.example/x', 'appubot://directory/add', 'appubot://directory/remove?slug=news-brief']) handle(bad, () => undefined);
    expect(h.fetched).toEqual([]);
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
