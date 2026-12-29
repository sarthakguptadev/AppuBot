/**
 * A saved item typed into real pages, in Chrome or Chromium on a real X11 desktop (CI's Linux desktop job sets
 * SECRET_FIELD_E2E to the browser; skipped elsewhere): where its text goes, and that it goes nowhere when the field
 * asked for isn't there.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger, sleep } from '../util';
import type { ComputerBackend } from './computerBackend';

const browser = process.env.SECRET_FIELD_E2E;
const SECRET = 'made-up-1234';

const APP = `
import gi, json
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk
w = Gtk.Window(title='Test app'); w.set_default_size(420, 240); w.move(300, 250)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12); box.set_border_width(20)
name = Gtk.Entry(); name.get_accessible().set_name('User name')
pw = Gtk.Entry(); pw.set_visibility(False); pw.get_accessible().set_name('Password')
say = lambda _: print(json.dumps({'name': name.get_text(), 'pw': pw.get_text()}), flush=True)
for x in (name, pw): x.connect('changed', say); box.pack_start(x, False, False, 0)
box.pack_start(Gtk.Label(label='User name and Password'), False, False, 0)
w.add(box); w.show_all(); Gtk.main()
`;

/** a dock along the top of the screen, over the upper edge of the browser's window */
const DOCK = `
import gi
gi.require_version('Gtk', '3.0'); gi.require_version('Gdk', '3.0')
from gi.repository import Gtk, Gdk
w = Gtk.Window(title='Test dock'); w.set_type_hint(Gdk.WindowTypeHint.DOCK); w.set_keep_above(True)
w.set_default_size(Gdk.Screen.get_default().get_width(), 28); w.move(0, 0); w.show_all(); Gtk.main()
`;

const PAGES: Record<string, string> = {
  login: `<h2>Login Page: Username and Password</h2><p>Enter your Username and Password below.</p>
    <label>Username <input id=u></label><p><label>Password <input id=p type=password></label><p><button>Login</button>`,
  late: `<h2>Username and Password</h2><p>Loading</p><div id=form></div>
    <script>setTimeout(()=>{form.innerHTML='<label>Username <input id=u></label><p><label>Password <input id=p type=password></label>'},1200)</script>`,
  steps: `<h2>Password and email</h2><label>Email <input id=u></label><p><button id=next onclick="this.remove();step.innerHTML='<label>Password <input id=p type=password></label>'">Next</button><div id=step></div>`,
  card: `<h2>Card number and Security code</h2><label>Card number <input id=n inputmode=numeric></label><p><label>Security code <input id=c type=password></label><p><label>Name on card <input id=h></label>`,
  // fields in a frame of another site, as a payment form's are
  frame: `<h2>Card number</h2><iframe id=f width=600 height=300></iframe><script>f.src='http://localhost:'+location.port+'/framed'</script>`,
  framed: `<label>Card number <input id=n inputmode=numeric></label><p><label>Security code <input id=c inputmode=numeric></label><p><label>Password <input id=p type=password></label>`,
  // a code's boxes, one character each, which hand the keyboard on
  boxes: `<h2>Enter your code</h2>${[1, 2, 3, 4, 5, 6].map((n) => `<input id=b${n} aria-label="Digit ${n}" size=1 maxlength=1 oninput="this.nextElementSibling?.focus?.()">`).join('')}`,
  bare: `<h2>Password</h2><input id=u><p><input id=p type=password>`,
  change: `<label>New password <input id=p type=password></label><p><label>Repeat it <input id=q type=password></label>`,
  renew: `<label>Current password <input id=p type=password></label><p><label>New password <input id=q type=password></label>`,
  // the field changes as it gets the keyboard: another one has it, or the password shows, by the time text would come
  jumps: `<label>Username <input id=u></label><p><label>Password <input id=p type=password onfocus="u.focus()"></label>`,
  shows: `<label>Username <input id=u></label><p><label>Password <input id=p type=password onfocus="this.type='text'"></label>`,
  // a page that takes the keyboard away in the middle of the password, and one that is busy for a moment then
  takes: `<label>Username <input id=u></label><p><label>Password <input id=p type=password oninput="if(this.value.length===3)u.focus()"></label>`,
  busy: `<label>Username <input id=u></label><p><label>Password <input id=p type=password oninput="if(this.value.length===3)for(const e=Date.now()+900;Date.now()<e;);"></label>`,
  short: `<label>Password <input id=p type=password maxlength=6></label>`,
  had: `<label>Password <input id=p type=password value=old></label>`,
  goes: `<div id=d><label>Password <input id=p type=password oninput="if(this.value.length===12)d.innerHTML='Welcome'"></label></div>`,
  moves: `<label id=first>Username <input id=u></label><p><label>Password <input id=p type=password></label>`,
};

describe.runIf(process.platform === 'linux' && !!browser)('a saved item on real pages', () => {
  let core: Core;
  let server: Server;
  let chrome: ChildProcess;
  const root = mkdtempSync(join(tmpdir(), 'appubot-secret-'));
  let values: Record<string, string> = {};
  let framed: Record<string, string> = {};
  let go = '';
  let visit = 0;
  let move = false;
  let at = { pid: 0, windowId: 0 };

  const open = async (page: string): Promise<void> => {
    values = {};
    framed = {};
    go = `${page}?${++visit}`;
    for (let i = 0; i < 100 && values.page !== go; i++) await sleep(50);
    expect(values.page).toBe(go);
    await sleep(300);
  };
  const fill = (field: 'username' | 'password' | 'number' | 'cvc' | 'otp', aim: { label?: string; element?: string } = {}) =>
    core.services.computer.typeSecret({ type: 'type', text: SECRET, ...at, ...aim }, 'thr_bot', field);
  const held = async (): Promise<Record<string, string>> => { await sleep(300); const { page: _, ...rest } = { ...(go.startsWith('frame') ? framed : {}), ...values }; return Object.fromEntries(Object.entries(rest).filter(([, v]) => v)); };

  beforeAll(async () => {
    server = createServer((q, r) => {
      const url = new URL(q.url!, 'http://x');
      if (url.pathname === '/values') {
        if (url.searchParams.get('page') === 'framed') { framed = Object.fromEntries(url.searchParams); r.end(''); return; }
        // (a report of the page before may still come in once this one is reached)
        if (go && values.page === go && url.searchParams.get('page') !== go) { r.end(''); return; }
        values = Object.fromEntries(url.searchParams);
        r.end(move ? 'move' : go && go !== values.page ? go : '');
        move = false;
        return;
      }
      if (url.pathname === '/asks' && !q.headers.authorization) { values = { page: go }; r.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }).end(); return; }
      r.setHeader('content-type', 'text/html');
      const page = url.pathname.slice(1);
      r.end(`<!doctype html><title>Test page</title><body style="font:16px sans-serif;margin:40px"><div id=above></div>${PAGES[page] ?? ''}
        <script>setInterval(async()=>{const q=new URLSearchParams({page:location.pathname.slice(1)+location.search});for(const i of document.querySelectorAll('input'))q.set(i.id,i.value);
        const to=await(await fetch('/values?'+q)).text();if(to==='move')above.style.height=(p.getBoundingClientRect().top-u.getBoundingClientRect().top)+'px';else if(to)location.href='/'+to},60)</script>`);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    core = createCore({
      paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => new FakeRuntime(hooks),
      openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
      version: '0.0.0-test', hostName: 'test', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
      helperTransport: () => null,
    });
    await core.start();
    core.services.settings.update({ computer: { ...core.services.settings.get().computer, enabled: true, background: false } });
    await core.services.computer.whenReady();
    chrome = spawn(browser!, ['--no-sandbox', '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--force-renderer-accessibility', `--user-data-dir=${join(root, 'profile')}`, '--window-size=1000,700', '--window-position=0,0', `http://127.0.0.1:${(server.address() as AddressInfo).port}/login`], { stdio: 'ignore' });
    const cua = (await core.services.computer.cuaCall())!;
    for (let i = 0; i < 150 && !(at.windowId && values.page); i++) {
      const ws = ((await cua('list_windows', { on_screen_only: true })).structured?.windows ?? []) as { pid?: number; window_id?: number; title?: string }[];
      const w = ws.find((x) => x.title?.startsWith('Test page'));
      if (w) at = { pid: w.pid!, windowId: w.window_id! };
      await sleep(200);
    }
    expect(at.windowId).toBeGreaterThan(0);
    // (a browser that has just started lists its page's fields only some seconds after the page is up)
    const listed = async () => JSON.stringify(await cua('get_window_state', { pid: at.pid, window_id: at.windowId, include_screenshot: false }));
    for (let i = 0; i < 100 && !/password text/i.test(await listed()); i++) await sleep(200);
  }, 90_000);

  afterAll(async () => {
    chrome?.kill();
    await core?.stop();
    server?.close();
    await sleep(500);
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('types a username and a password into their own fields, past a heading with both words', async () => {
    await open('login');
    expect(await fill('username', { label: 'Username' })).toEqual({ ok: true });
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
    expect(await held()).toEqual({ u: SECRET, p: SECRET });
  }, 60_000);

  it('finds the password field by itself when no field is named, wherever the keyboard was', async () => {
    await open('login');
    expect(await fill('username', { label: 'Username' })).toEqual({ ok: true });
    expect(await fill('password')).toEqual({ ok: true });
    expect(await held()).toEqual({ u: SECRET, p: SECRET });
    await open('bare');
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
    expect(await held()).toEqual({ p: SECRET });
  }, 60_000);

  it('types past the list of suggestions the browser shows over the next field', async () => {
    for (let i = 0; i < 4; i++) {
      await open('login');
      expect(await fill('username', { label: 'Username' })).toEqual({ ok: true });
      await sleep(i * 250);
      expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
      expect(await held()).toEqual({ u: SECRET, p: SECRET });
    }
  }, 90_000);

  it('types into a window with a dock over its edge, still only into the right field', async () => {
    const dock = spawn('python3', ['-c', DOCK], { stdio: 'ignore' });
    try {
      const cua = (await core.services.computer.cuaCall())!;
      const windows = async () => ((await cua('list_windows', { on_screen_only: true })).structured?.windows ?? []) as { title?: string; window_id?: number; z_index?: number; bounds?: { y: number } }[];
      for (let i = 0; i < 50 && !(await windows()).some((w) => w.title === 'Test dock'); i++) await sleep(100);
      const all = await windows();
      const [bar, page] = [all.find((w) => w.title === 'Test dock')!, all.find((w) => w.window_id === at.windowId)!];
      expect(bar.z_index!).toBeGreaterThan(page.z_index!);
      expect(page.bounds!.y).toBeLessThan(28);
      await open('login');
      expect(await fill('password', { label: 'Username' })).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
      expect(await fill('username', { label: 'Username' })).toEqual({ ok: true });
      expect(await fill('password')).toEqual({ ok: true });
      expect(await held()).toEqual({ u: SECRET, p: SECRET });
    } finally {
      dock.kill();
    }
  }, 60_000);

  it('goes by the number the bot read, and refuses the number of another field', async () => {
    await open('login');
    let text = '';
    for (let i = 0; i < 20 && !text.includes('password text "Password"'); i++) {
      if (i) await sleep(250);
      text = (await core.services.computer.act({ type: 'window', ...at }, 'thr_bot', 'window')).text ?? '';
    }
    const number = (row: RegExp): string => row.exec(text)![1]!;
    expect(await fill('password', { element: number(/\[(\d+)\] entry "Username"/) })).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
    expect(await fill('username', { element: number(/\[(\d+)\] entry "Username"/) })).toEqual({ ok: true });
    expect(await fill('password', { element: number(/\[(\d+)\] password text "Password"/) })).toEqual({ ok: true });
    expect(await held()).toEqual({ u: SECRET, p: SECRET });
  }, 60_000);

  it('waits for fields a page is still bringing up', async () => {
    await open('late');
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
    expect(await held()).toEqual({ p: SECRET });
  }, 60_000);

  it('types nothing before the step with the password field, and into it after', async () => {
    await open('steps');
    for (const aim of [{}, { label: 'Password' }, { label: 'Email' }]) expect(await fill('password', aim)).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
    expect(await held()).toEqual({});
    expect(await core.services.computer.act({ type: 'window', ...at }, 'thr_bot')).toMatchObject({ ok: true });
    expect(await core.services.computer.act({ type: 'click', ...at, label: 'Next' }, 'thr_bot')).toMatchObject({ ok: true });
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
    expect(await held()).toEqual({ p: SECRET });
  }, 90_000);

  it('types a card into the fields it names, and asks for a name', async () => {
    await open('card');
    expect(await fill('number')).toMatchObject({ ok: false, text: expect.stringContaining('Name the field') });
    expect(await held()).toEqual({});
    expect(await fill('number', { label: 'Card number' })).toEqual({ ok: true });
    expect(await fill('cvc', { label: 'Security code' })).toEqual({ ok: true });
    expect(await held()).toEqual({ n: SECRET, c: SECRET });
  }, 60_000);

  it('types into the fields of a frame from another site', async () => {
    await open('frame');
    expect(await fill('number', { label: 'Card number' })).toEqual({ ok: true });
    expect(await fill('cvc', { label: 'Security code' })).toEqual({ ok: true });
    expect(await fill('password', { label: 'Card number' })).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
    expect(await fill('password')).toEqual({ ok: true });
    expect(await held()).toEqual({ n: SECRET, c: SECRET, p: SECRET });
  }, 60_000);

  it('types a code across boxes that hand the keyboard on', async () => {
    await open('boxes');
    expect(await fill('otp', { label: 'Digit 1' })).toEqual({ ok: true });
    expect(await held()).toEqual(Object.fromEntries([...SECRET.slice(0, 6)].map((c, i) => [`b${i + 1}`, c])));
  }, 60_000);

  it('asks which password field when there are two', async () => {
    await open('change');
    expect(await fill('password')).toMatchObject({ ok: false, text: expect.stringContaining('name the password field') });
    expect(await held()).toEqual({});
    expect(await fill('password', { label: 'Repeat it' })).toEqual({ ok: true });
    expect(await held()).toEqual({ q: SECRET });
    await open('renew');
    const which = await fill('password', { label: 'Password' });
    expect(which).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
    expect(which.text).toContain('"Current password", "New password"');
    expect(await held()).toEqual({});
    expect(await fill('password', { label: 'New password' })).toEqual({ ok: true });
    expect(await held()).toEqual({ q: SECRET });
  }, 60_000);

  it.each(['jumps', 'shows'])('types nothing when the field is not the one with the keyboard, or not a password field, once clicked (%s)', async (page) => {
    await open(page);
    const r = await fill('password', { label: 'Password' });
    expect(r).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
    expect(r.text).not.toContain(SECRET);
    expect(await held()).toEqual({});
  }, 60_000);

  it('says a password was typed only when all of it is in the field, however long the page takes', async () => {
    await open('busy');
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
    expect(await held()).toEqual({ p: SECRET });
    await open('takes');
    const r = await fill('password', { label: 'Password' });
    expect(r).toMatchObject({ ok: false, text: expect.stringContaining('part of it may have been typed') });
    expect(r.text).not.toContain(SECRET);
    // of a few characters at a time, what is left of the first ones is all that another field got
    expect(await held()).toEqual({ p: SECRET.slice(0, 3), u: SECRET.slice(3, 4) });
  }, 60_000);

  it('types past what a field already holds, and says so when a field is too short or its page has gone on', async () => {
    await open('had');
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
    expect((await held()).p).toHaveLength(SECRET.length + 3);
    await open('short');
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true, text: expect.stringContaining('only the beginning') });
    expect(await held()).toEqual({ p: SECRET.slice(0, 6) });
    await open('goes');
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true, text: expect.stringContaining('could not be checked') });
  }, 60_000);

  it('types nothing when the page has moved since it was looked at, and another field is there now', async () => {
    await open('moves');
    const { backend } = core.services.computer as unknown as { backend: ComputerBackend };
    const act = backend.act.bind(backend);
    const late = vi.spyOn(backend, 'act').mockImplementation(async (a, o) => { move = true; await sleep(500); return act(a, o); });
    try {
      const r = await fill('password', { label: 'Password' });
      expect(r).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
    } finally { late.mockRestore(); }
    expect(await held()).toEqual({});
  }, 60_000);

  it("types into the browser's own sign-in prompt, where there is no page yet", async () => {
    await open('asks');
    expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
  }, 60_000);

  it("types into an app's own password field, and into no other", async () => {
    const app = spawn('python3', ['-c', APP], { stdio: ['ignore', 'pipe', 'ignore'] });
    let shown: Record<string, string> = {};
    createInterface({ input: app.stdout! }).on('line', (l) => { shown = JSON.parse(l) as Record<string, string>; });
    const page = at;
    try {
      const cua = (await core.services.computer.cuaCall())!;
      for (let i = 0; i < 75 && at === page; i++) {
        await sleep(200);
        const ws = ((await cua('list_windows', { on_screen_only: true })).structured?.windows ?? []) as { pid?: number; window_id?: number; title?: string }[];
        const w = ws.find((x) => x.title === 'Test app');
        if (w) at = { pid: w.pid!, windowId: w.window_id! };
      }
      expect(at).not.toBe(page);
      expect(await fill('password', { label: 'User name' })).toMatchObject({ ok: false, text: expect.stringContaining('nothing was typed') });
      expect(await fill('password', { label: 'Password' })).toEqual({ ok: true });
      await sleep(300);
      expect(shown).toEqual({ name: '', pw: SECRET });
    } finally { at = page; app.kill(); }
  }, 60_000);
});
