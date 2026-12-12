/**
 * The bot browser's pure parts: which browser it runs on and how it starts, keys as DevTools key events, a page's
 * accessibility tree as the lines the bot reads, and the steps the live view names.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeStep, normalizeUrl } from './botBrowser';
import { browserCandidates, downloadPlatform, downloadedBinary, launchArgs, plainUserAgent, sandboxRefused } from './chromium';
import { keyEvent } from './keys';
import { renderSnapshot, shortUrl, signInBlocked, type AXNode } from './snapshot';

describe('which browser', () => {
  it('prefers a named browser, then the real Chrome binary over a wrapper, and only lists what exists', () => {
    const have = new Set(['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/custom/chrome']);
    const list = browserCandidates({ platform: 'linux', arch: 'x64', env: { APPUBOT_BROWSER_PATH: ' /custom/chrome ' }, exists: (p) => have.has(p) });
    expect(list).toEqual(['/custom/chrome', '/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']);
  });

  it('looks in both Applications folders on a Mac and Program Files on Windows', () => {
    const mac = browserCandidates({ platform: 'darwin', arch: 'arm64', env: { HOME: '/Users/sam' }, exists: (p) => p.includes('Microsoft Edge') });
    expect(mac).toEqual([join('/Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'), join('/Users/sam', 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge')]);
    const win = browserCandidates({ platform: 'win32', arch: 'x64', env: { PROGRAMFILES: 'C:\\PF' }, exists: (p) => p.endsWith('chrome.exe') && p.includes('Google') });
    expect(win).toHaveLength(1);
    expect(win[0]).toMatch(/Google.Chrome.Application.chrome\.exe$/);
  });

  it('downloads Chrome for Testing only where Google builds it', () => {
    expect(downloadPlatform('darwin', 'arm64')).toBe('mac-arm64');
    expect(downloadPlatform('darwin', 'x64')).toBe('mac-x64');
    expect(downloadPlatform('win32', 'x64')).toBe('win64');
    expect(downloadPlatform('win32', 'ia32')).toBe('win32');
    expect(downloadPlatform('linux', 'x64')).toBe('linux64');
    expect(downloadPlatform('linux', 'arm64')).toBeNull();
    expect(downloadedBinary('/d', 'linux64')).toMatch(/chrome-linux64.chrome$/);
    expect(downloadedBinary('/d', 'mac-arm64')).toMatch(/Google Chrome for Testing\.app.Contents.MacOS.Google Chrome for Testing$/);
  });
});

describe('starting it', () => {
  it('runs headless on its own profile, without the sandbox only in a container or when asked', () => {
    const plain = launchArgs('/p', { platform: 'linux', container: false });
    expect(plain).toContain('--headless=new');
    expect(plain).toContain('--user-data-dir=/p');
    expect(plain).not.toContain('--no-sandbox');
    expect(plain.at(-1)).toBe('about:blank');
    expect(launchArgs('/p', { platform: 'linux', container: true })).toEqual(expect.arrayContaining(['--no-sandbox', '--disable-dev-shm-usage']));
    expect(launchArgs('/p', { platform: 'linux', container: false, noSandbox: true })).toContain('--no-sandbox');
    expect(launchArgs('/p', { platform: 'darwin', container: false })).toContain('--use-mock-keychain');
  });

  it('drives the browser over its own pipes, never a debugging port another program could reach', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const args = launchArgs('/p', { platform, container: platform === 'linux' });
      expect(args).toContain('--remote-debugging-pipe');
      expect(args.some((a) => a.startsWith('--remote-debugging-port') || a.startsWith('--remote-debugging-address'))).toBe(false);
    }
  });

  it('reads the browser\u2019s first lines', () => {
    expect(sandboxRefused('[0101/1:FATAL:zygote_host_impl_linux.cc] No usable sandbox! ...')).toBe(true);
    expect(sandboxRefused('fine')).toBe(false);
    expect(plainUserAgent('Mozilla/5.0 HeadlessChrome/159.0.0.0 Safari/537.36')).toBe('Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36');
  });
});

describe('keys', () => {
  it('names keys and combinations', () => {
    expect(keyEvent('Enter')).toMatchObject({ key: 'Enter', code: 'Enter', keyCode: 13, text: '\r', modifiers: 0 });
    expect(keyEvent('shift+Tab')).toMatchObject({ key: 'Tab', modifiers: 8 });
    expect(keyEvent('f5')).toMatchObject({ key: 'F5', keyCode: 116 });
    expect(keyEvent('a')).toMatchObject({ key: 'a', code: 'KeyA', keyCode: 65, text: 'a' });
    expect(keyEvent('shift+a')).toMatchObject({ key: 'A', text: 'A' });
    expect(keyEvent('7')).toMatchObject({ code: 'Digit7', keyCode: 55 });
  });

  it('types nothing with a shortcut, and names the edit command on a Mac', () => {
    const linux = keyEvent('ctrl+a', 'linux')!;
    expect(linux.text).toBeUndefined();
    expect(linux.commands).toBeUndefined();
    expect(keyEvent('cmd+v', 'darwin')).toMatchObject({ modifiers: 4, commands: ['paste'] });
  });

  it('refuses what names no key', () => {
    expect(keyEvent('')).toBeNull();
    expect(keyEvent('hyper+a')).toBeNull();
    expect(keyEvent('nokey')).toBeNull();
  });
});

describe('the page as the bot reads it', () => {
  const node = (nodeId: string, role: string, extra: Partial<AXNode> = {}): AXNode => ({ nodeId, role: { value: role }, ...extra });
  const nodes: AXNode[] = [
    node('1', 'RootWebArea', { childIds: ['2', '3', '4', '9'] }),
    node('2', 'heading', { name: { value: 'Sign in' }, properties: [{ name: 'level', value: { value: 1 } }], backendDOMNodeId: 10, parentId: '1' }),
    node('3', 'generic', { childIds: ['5', '6'], parentId: '1' }),
    node('5', 'StaticText', { name: { value: 'Email' }, parentId: '3' }),
    node('6', 'textbox', { name: { value: 'Email' }, value: { value: 'a@b.co' }, properties: [{ name: 'focused', value: { value: true } }, { name: 'required', value: { value: true } }], backendDOMNodeId: 11, parentId: '3' }),
    node('4', 'link', { name: { value: 'Forgot password' }, properties: [{ name: 'url', value: { value: 'https://shop.test/reset?x=1' } }], backendDOMNodeId: 12, parentId: '1' }),
    node('9', 'generic', { childIds: ['7'], parentId: '1' }),
    node('7', 'StaticText', { name: { value: '  No   account?  ' }, parentId: '9' }),
  ];
  const ref = (id: number) => 'e' + id;

  it('gives every element a reference, drops wrappers and repeated labels, and shows links as paths', () => {
    const out = renderSnapshot(nodes, ref, { url: 'https://shop.test/login' });
    expect(out.text).toBe([
      '- heading "Sign in" [level=1] [ref=e10]',
      '- textbox "Email" [ref=e11] [focused] [required] value="a@b.co"',
      '- link "Forgot password" [ref=e12] → /reset?x=1',
      '- text: No account?',
    ].join('\n'));
    expect(out.refs).toBe(3);
    expect(out.truncated).toBe(0);
  });

  it('stops at maxLines and says how many were left out', () => {
    const out = renderSnapshot(nodes, ref, { maxLines: 2 });
    expect(out.truncated).toBe(2);
    expect(out.text.split('\n')).toHaveLength(3);
  });

  it('shortens addresses off the page\u2019s site', () => {
    expect(shortUrl('/a?b#c', 'https://x.test/p')).toBe('/a?b#c');
    expect(shortUrl('https://other.test/a', 'https://x.test/p')).toBe('https://other.test/a');
  });

  it('knows the sign-ins that refuse a browser like this', () => {
    expect(signInBlocked('https://accounts.google.com/v3/signin', 'Couldn\u2019t sign you in. This browser or app may not be secure.')).toBe('Google');
    expect(signInBlocked('https://accounts.google.com/v3/signin', 'Enter your password')).toBeNull();
    expect(signInBlocked('https://example.com', 'This browser or app may not be secure')).toBeNull();
    expect(signInBlocked('not a url', '')).toBeNull();
  });
});

describe('steps', () => {
  it('opens what the bot typed as an address', () => {
    expect(normalizeUrl(' github.com ')).toBe('https://github.com');
    expect(normalizeUrl('localhost:3000/x')).toBe('http://localhost:3000/x');
    expect(normalizeUrl('file:///tmp/a.html')).toBe('file:///tmp/a.html');
    expect(normalizeUrl('about:blank')).toBe('about:blank');
    expect(normalizeUrl('shop.test:8443/cart')).toBe('https://shop.test:8443/cart');
  });

  it('names each step in a few words', () => {
    expect(describeStep({ do: 'open', url: 'github.com/foo' } as never)).toContain('github.com');
    expect(describeStep({ do: 'press', key: 'Enter' } as never)).toContain('Enter');
    expect(describeStep({ do: 'snapshot' } as never)).toBeTruthy();
  });
});
