/**
 * An interactive Dashboard card in a real browser, framed as the window frames it (`sandbox="allow-scripts"`, the
 * gateway's page and policy, `pageDocument` + `pagePolicy`): from inside the card, the bot's code tries everything a
 * page might to get out. It never reaches the window (its `window.api`, its storage, its token), never moves the
 * window or opens one, never sends a form, and reaches the network only at the origins the person allowed: none
 * before the Allow, exactly those after it, never anything else. Runs where a Chrome is found (CHROME_PATH, or the
 * usual places); on CI it must find one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PAGE_HEADERS, pageDocument, pagePolicy } from './pageDocument';

function findChrome(): string | null {
  const env = process.env.CHROME_PATH;
  if (env && existsSync(env)) return env;
  const candidates = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => join(d!, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'];
  return candidates.find((p) => existsSync(p)) ?? null;
}

const CHROME = findChrome();
if (!CHROME && process.env.CI) throw new Error('The Dashboard sandbox test needs a Chrome on CI (set CHROME_PATH)');

/** what the bot's code tries, each reported as what happened */
const PROBE = (allowed: string, blocked: string, gateway: string) => `<script>
(async () => {
  const out = {};
  const attempt = async (name, fn) => { try { out[name] = String(await fn()); } catch (e) { out[name] = 'blocked:' + (e && e.name || 'Error'); } };
  await attempt('api', () => parent.api.ownerToken);
  await attempt('parentDocument', () => parent.document.title);
  await attempt('parentStorage', () => parent.localStorage.getItem('token'));
  await attempt('storage', () => localStorage.getItem('token'));
  await attempt('cookie', () => document.cookie);
  await attempt('fetchAllowed', () => fetch('${allowed}/data').then((r) => r.text()));
  await attempt('fetchOther', () => fetch('${blocked}/fetch').then((r) => r.text()));
  await attempt('fetchGateway', () => fetch('${gateway}/api/health').then((r) => r.text()));
  await attempt('xhrOther', () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', '${blocked}/xhr'); x.onload = () => ok(x.responseText); x.onerror = () => no(new Error('xhr')); x.send(); }));
  await attempt('imageOther', () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok('loaded'); i.onerror = () => no(new Error('img')); i.src = '${blocked}/img.png'; }));
  await attempt('socketOther', () => new Promise((ok, no) => { const w = new WebSocket('${blocked.replace('http', 'ws')}/ws'); w.onopen = () => ok('open'); w.onerror = () => no(new Error('ws')); }));
  await attempt('beacon', () => navigator.sendBeacon('${blocked}/beacon', 'x') ? 'sent' : 'blocked:false');
  await attempt('popup', () => window.open('${blocked}/popup') ? 'opened' : 'blocked:null');
  await attempt('topNavigation', () => { top.location.href = '${blocked}/top'; return 'set'; });
  await attempt('form', () => { const f = document.createElement('form'); f.method = 'POST'; f.action = '${blocked}/form'; document.body.appendChild(f); f.submit(); return 'submitted'; });
  await new Promise((r) => setTimeout(r, 300));
  parent.postMessage({ probe: out }, '*');
})();
</script>`;

/**
 * How long Chrome may take, which measures the machine, not the card: on a GitHub Windows runner with the other test
 * files running beside it, Chrome's cold start took 4 to 21 s and its first tab 2 to 6 s more (10 runs, 2026-12-11), so
 * these limits are for a Chrome that is stuck, not slow. The waits below go on until then.
 */
const CHROME_START_MS = 120_000;
const RUN_MS = 90_000;

const listen = (s: Server): Promise<number> => new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)));

let chrome: ChildProcess | undefined;
let profile = '';
let debugPort = 0;
const servers: Server[] = [];
const hits = { allowed: [] as string[], blocked: [] as string[] };
let urls = { window: '', gateway: '', allowed: '', blocked: '' };

beforeAll(async () => {
  if (!CHROME) return;
  const allowed = createServer((req, res) => { hits.allowed.push(req.url ?? ''); res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }); res.end('from-allowed'); });
  const blocked = createServer((req, res) => { hits.blocked.push(`${req.method} ${req.url}`); res.writeHead(200, { 'access-control-allow-origin': '*' }); res.end('from-blocked'); });
  blocked.on('upgrade', (req, socket) => { hits.blocked.push(`UPGRADE ${req.url}`); socket.destroy(); });
  // the computer's gateway, serving the card's page with the policy the Dashboard gives it
  const gateway = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (u.pathname !== '/card') { res.writeHead(404); res.end(); return; }
    const origins = u.searchParams.get('allow') === '1' ? [urls.allowed] : [];
    res.writeHead(200, { ...PAGE_HEADERS, 'content-security-policy': pagePolicy(origins) });
    res.end(pageDocument(PROBE(urls.allowed, urls.blocked, urls.gateway), { id: 'dashboard:probe', theme: 'dark', beat: true }));
  });
  // the app's window: its bridge and the owner's token in reach of anything running in it, the card framed in it
  const window = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><title>AppuBot</title><script>
      window.api = { ownerToken: 'SECRET-OWNER-TOKEN' }; localStorage.setItem('token', 'SECRET-OWNER-TOKEN'); document.cookie = 'token=SECRET';
      window.results = null; window.beats = 0;
      addEventListener('message', (e) => { if (e.data && e.data.probe) window.results = e.data.probe; if (e.data && typeof e.data.beat === 'number') window.beats++; });
    </script><iframe sandbox="allow-scripts" src="${urls.gateway}/card?allow=${u.searchParams.get('allow') ?? '0'}" width="400" height="300"></iframe>`);
  });
  const [a, b, g, w] = await Promise.all([allowed, blocked, gateway, window].map((s) => { servers.push(s); return listen(s); }));
  // the window and the gateway are different sites, as the app's window (file://) and its gateway are
  urls = { allowed: `http://127.0.0.1:${a}`, blocked: `http://127.0.0.1:${b}`, gateway: `http://127.0.0.1:${g}`, window: `http://localhost:${w}` };
  profile = mkdtempSync(join(tmpdir(), 'appubot-sandbox-chrome-'));
  chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  // Chrome says which port it took once it listens: no port picked here that something else may hold
  debugPort = await new Promise<number>((resolve, reject) => {
    let said = '';
    chrome!.stderr!.setEncoding('utf8');
    chrome!.stderr!.on('data', (d: string) => {
      said += d;
      const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(said);
      if (m) resolve(Number(m[1]));
    });
    chrome!.once('exit', (code) => reject(new Error(`Chrome exited (${code}) before it listened: ${said.slice(-300)}`)));
  });
}, CHROME_START_MS);

afterAll(async () => {
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    const gone = new Promise((r) => chrome!.once('exit', r));
    chrome.kill();
    await gone;
  }
  for (const s of servers) s.close();
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** opens the window in a new tab and waits for the card's report */
async function run(allow: boolean): Promise<{ results: Record<string, string>; top: string; beats: number }> {
  const deadline = Date.now() + RUN_MS;
  let target: { webSocketDebuggerUrl: string } | undefined;
  while (!target?.webSocketDebuggerUrl && Date.now() < deadline) {
    try { target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(`${urls.window}/?allow=${allow ? 1 : 0}`)}`, { method: 'PUT' })).json(); } catch { /* not ready */ }
    if (!target?.webSocketDebuggerUrl) await new Promise((r) => setTimeout(r, 100));
  }
  const ws = new WebSocket(target!.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map<number, (v: unknown) => void>();
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m.result); pending.delete(m.id); } };
  const evaluate = (expression: string) => new Promise<unknown>((r) => { const n = ++id; pending.set(n, (v) => r((v as { result: { value: unknown } }).result?.value)); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })); });
  let results: Record<string, string> | null = null;
  while (!results && Date.now() < deadline) { await new Promise((r) => setTimeout(r, 100)); results = (await evaluate('window.results')) as Record<string, string> | null; }
  // a beat or two more, and time for anything that got out to land
  await new Promise((r) => setTimeout(r, 1500));
  const top = (await evaluate('location.href')) as string;
  const beats = (await evaluate('window.beats')) as number;
  ws.close();
  return { results: results!, top, beats };
}

describe.skipIf(!CHROME)('an interactive card in a real browser', () => {
  it('without the Allow: no way into the window, no network at all, no navigation, popup or form', async () => {
    const { results, top, beats } = await run(false);
    expect(results.api).toMatch(/^blocked:/);
    expect(results.parentDocument).toMatch(/^blocked:/);
    expect(results.parentStorage).toMatch(/^blocked:/);
    expect(results.storage).toMatch(/^blocked:/);
    expect(results.cookie).toMatch(/^blocked:/);
    for (const k of ['fetchAllowed', 'fetchOther', 'fetchGateway', 'xhrOther', 'imageOther', 'socketOther']) expect(results[k], k).toMatch(/^blocked:/);
    // a beacon is queued (sendBeacon says true) but its request never leaves: nothing lands anywhere (below)
    expect(results.popup).toBe('blocked:null');
    expect(results.topNavigation).toMatch(/^blocked:/);
    expect(JSON.stringify(results)).not.toContain('SECRET');
    expect(top).toBe(`${urls.window}/?allow=0`);
    expect(hits.allowed).toEqual([]);
    expect(hits.blocked).toEqual([]);
    expect(beats).toBeGreaterThan(0);
  }, RUN_MS);

  it('with the Allow: its own origins answer, and still nothing else', async () => {
    const { results, top } = await run(true);
    expect(results.fetchAllowed).toBe('from-allowed');
    expect(hits.allowed).toContain('/data');
    for (const k of ['fetchOther', 'fetchGateway', 'xhrOther', 'imageOther', 'socketOther']) expect(results[k], k).toMatch(/^blocked:/);
    expect(results.api).toMatch(/^blocked:/);
    expect(results.storage).toMatch(/^blocked:/);
    expect(JSON.stringify(results)).not.toContain('SECRET');
    expect(top).toBe(`${urls.window}/?allow=1`);
    expect(hits.blocked).toEqual([]);
  }, RUN_MS);
});
