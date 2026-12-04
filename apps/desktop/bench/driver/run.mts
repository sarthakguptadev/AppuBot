/**
 * Driver bench: what each Cua driver call costs on its own, for one build of the driver, against the computer bench's
 * windows (bench/computer/targets). No app code runs: the calls go straight to the driver, with the arguments the app
 * passes, plus variants of the options that could make them cheaper.
 *
 *   pnpm exec tsx bench/driver/run.mts <label> [--lib <native library>] [--driver <node_modules dir>] [--n 15]
 *                                              [--targets native,web] [--modes onscreen,background] [--only 'a|b']
 *
 * --lib runs the npm package with its native library swapped for another build of the same version (the JS and the
 * Node runtime stay the npm ones). --driver loads @trycua/cua-driver from another node_modules (another version).
 * With CUA_DRIVER_PROFILE set, a build with the timing patch writes one line per call there; each sample keeps its
 * line. Results go to results/<label>-<platform>.json.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer, type ServerResponse } from 'node:http';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, release, tmpdir, totalmem } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const targets = resolve(here, '../computer/targets');
const os = process.platform;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback; };
const label = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'run';
const N = Math.max(1, Number(flag('n', '15')) || 15);
const TARGETS = flag('targets', 'native,web').split(',').filter(Boolean);
const MODES = flag('modes', 'onscreen,background').split(',').filter(Boolean);
const ONLY = flag('only', '').split('|').filter(Boolean);
const LIB = flag('lib', '');
const DRIVER_DIR = flag('driver', '');
const PROFILE = process.env.CUA_DRIVER_PROFILE ?? '';

/* ------------------------------------------------------------------ the driver */

type Result = { text: string; isError: boolean; structuredJson?: string; images: { dataBase64: string; mimeType: string }[] };
type Driver = { callTool(name: string, json: string): Promise<Result>; listToolsJson(): Promise<string>; shutdown(): Promise<void> };

/** The npm package with another native library in its platform package: a copy of the four packages it loads. */
function withLib(lib: string): string {
  const root = mkdtempSync(join(tmpdir(), 'cua-driver-lib-'));
  // pnpm keeps a package's dependencies beside it, in the node_modules folder it sits in
  const main = realpathSync(resolve(fileURLToPath(import.meta.resolve('@trycua/cua-driver')), '../..'));
  const beside = resolve(main, '../..');
  const triple = os === 'win32' ? 'win32-' + arch() + '-msvc' : os === 'darwin' ? 'darwin-' + arch() : 'linux-' + arch() + '-gnu';
  for (const name of ['@trycua/cua-driver', '@trycua/cua-driver-' + triple, '@ubjs/node', '@ubjs/core']) {
    cpSync(realpathSync(join(beside, name)), join(root, 'node_modules', name), { recursive: true, dereference: true });
  }
  const file = os === 'win32' ? 'cua_driver_sdk.dll' : os === 'darwin' ? 'libcua_driver_sdk.dylib' : 'libcua_driver_sdk.so';
  const into = join(root, 'node_modules', '@trycua/cua-driver-' + triple, file);
  rmSync(into);
  copyFileSync(lib, into);
  return join(root, 'node_modules');
}

async function loadDriver(): Promise<{ driver: Driver; version: string }> {
  const dir = LIB ? withLib(resolve(LIB)) : DRIVER_DIR ? resolve(DRIVER_DIR) : '';
  const entry = dir ? pathToFileURL(join(dir, '@trycua/cua-driver/dist/index.js')).href : '@trycua/cua-driver';
  const mod = (await import(entry)) as { CuaDriver: { create(o: unknown): Driver } };
  const pkg = dir ? join(dir, '@trycua/cua-driver/package.json') : resolve(fileURLToPath(import.meta.resolve('@trycua/cua-driver')), '../../package.json');
  const version = (JSON.parse(readFileSync(pkg, 'utf8')) as { version: string }).version;
  return { driver: mod.CuaDriver.create({ embedded: true }), version };
}

/* ------------------------------------------------------------------ bench windows (as bench/computer/run.mts) */

interface Ev { t: number; ev: string; [k: string]: unknown }
class Reporter {
  events: Ev[] = [];
  push(e: Ev): void { this.events.push(e); }
  async wait(from: number, pass: (e: Ev) => boolean, ms: number): Promise<Ev | undefined> {
    for (const end = Date.now() + ms; ;) {
      const hit = this.events.slice(from).find(pass);
      if (hit || Date.now() >= end) return hit;
      await sleep(4);
    }
  }
}
class WindowProcess extends Reporter {
  readonly proc: ChildProcess;
  constructor(command: string, args: string[]) {
    super();
    this.proc = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
    let buf = '';
    this.proc.stdout!.setEncoding('utf8');
    this.proc.stdout!.on('data', (chunk: string) => {
      buf += chunk;
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.startsWith('{')) try { this.push(JSON.parse(line) as Ev); } catch { /* not ours */ }
      }
    });
  }
  send(line: string): void { this.proc.stdin!.write(line + '\n'); }
  stop(): void { this.proc.stdin?.end(); this.proc.kill(); }
}

const TARGET_AT = { x: 60, y: 90, w: 620, h: 460 };
const USER_AT = { x: 30, y: 50, w: 900, h: 640 };

function nativeWindow(role: 'target' | 'user'): WindowProcess {
  const at = role === 'target' ? TARGET_AT : USER_AT;
  const place = [role, at.x, at.y, at.w, at.h].map(String);
  if (os === 'linux') return new WindowProcess('python3', [join(targets, 'linux_target.py'), ...place]);
  if (os === 'win32') return new WindowProcess('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(targets, 'win_target.ps1'), ...place]);
  // an app bundle, as real apps are
  const contents = join(targets, '.build/Bench.app/Contents');
  const bin = join(contents, 'MacOS/Bench');
  if (!existsSync(bin)) {
    mkdirSync(dirname(bin), { recursive: true });
    writeFileSync(join(contents, 'Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.appubot.bench</string><key>CFBundleName</key><string>Bench</string><key>CFBundleExecutable</key><string>Bench</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/></dict></plist>\n');
    if (spawnSync('swiftc', ['-O', join(targets, 'mac_target.swift'), '-o', bin], { stdio: 'inherit' }).status !== 0) throw new Error('could not build the macOS bench window');
  }
  return new WindowProcess(bin, place);
}

function findBrowser(): string | undefined {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const places = os === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : os === 'win32'
      ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return places.find((p) => existsSync(p));
}

async function webWindow(profile: string): Promise<{ page: Reporter; reset: () => void; front: () => void; stop: () => void } | undefined> {
  const browser = findBrowser();
  if (!browser) return undefined;
  const page = new Reporter();
  const streams = new Set<ServerResponse>();
  const html = readFileSync(join(targets, 'page.html'));
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/ev') {
      let body = '';
      req.on('data', (c: Buffer) => { body += c.toString(); });
      req.on('end', () => { try { page.push(JSON.parse(body) as Ev); } catch { /* ignore */ } res.writeHead(204).end(); });
    } else if (req.url === '/cmd') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(':\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
    } else {
      res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as { port: number }).port;
  const proc = spawn(browser, [
    '--app=http://127.0.0.1:' + port + '/', '--user-data-dir=' + profile, '--window-position=' + TARGET_AT.x + ',' + TARGET_AT.y, '--window-size=' + TARGET_AT.w + ',' + TARGET_AT.h,
    '--no-first-run', '--no-default-browser-check', '--force-renderer-accessibility', '--disable-features=Translate', '--password-store=basic',
    ...(os === 'linux' ? ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] : []),
  ], { stdio: 'ignore' });
  const say = (what: string): void => { for (const s of streams) s.write('data: ' + what + '\n\n'); };
  return { page, reset: () => say('reset'), front: () => say('front'), stop: () => { proc.kill(); for (const s of streams) s.end(); server.close(); } };
}

/* ------------------------------------------------------------------ measuring */

interface Sample { ms: number; ok: boolean; error?: string; bytes?: number; elements?: number; prof?: unknown }
interface Row { target: string; mode: string; call: string; args: Record<string, unknown>; samples: Sample[] }

const stats = (values: number[]): { median: number; p95: number; min: number } => {
  const s = [...values].sort((a, b) => a - b);
  const pick = (q: number): number => (s.length ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]! : NaN);
  return { median: Math.round(pick(0.5) * 10) / 10, p95: Math.round(pick(0.95) * 10) / 10, min: Math.round((s[0] ?? NaN) * 10) / 10 };
};

let profSeen = 0;
function profLines(): unknown[] {
  if (!PROFILE || !existsSync(PROFILE)) return [];
  const lines = readFileSync(PROFILE, 'utf8').split('\n').filter(Boolean);
  const fresh = lines.slice(profSeen);
  profSeen = lines.length;
  return fresh.map((l) => { try { return JSON.parse(l); } catch { return l; } });
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'driver-bench-'));
  const { driver, version } = await loadDriver();
  const raw = async (name: string, args: Record<string, unknown> = {}): Promise<Result> => driver.callTool(name, JSON.stringify(args));
  const probe = async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T | undefined> => {
    const r = await raw(name, args);
    try { return r.structuredJson ? (JSON.parse(r.structuredJson) as T) : undefined; } catch { return undefined; }
  };
  // the app hides the driver's own cursor overlay on Windows and Linux; so does the bench
  if (os !== 'darwin') await raw('set_agent_cursor_enabled', { enabled: false }).catch(() => undefined);
  const listed = JSON.parse(await driver.listToolsJson()) as { name: string }[] | { tools: { name: string }[] };
  const toolNames = (Array.isArray(listed) ? listed : listed.tools).map((t) => t.name).sort();
  console.log('cua-driver ' + version + (LIB ? ' with ' + LIB : '') + ', ' + toolNames.length + ' tools');

  interface Win { pid: number; window_id: number; title?: string; bounds?: { x: number; y: number; width: number; height: number } }
  const findWindow = async (pid: number | undefined, title: string): Promise<Win> => {
    for (let i = 0; i < 120; i++) {
      const all = (await probe<{ windows?: Win[] }>('list_windows', {}))?.windows ?? [];
      const hit = all.find((w) => (w.title ?? '').includes(title)) ?? (pid ? all.find((w) => w.pid === pid) : undefined);
      if (hit) return hit;
      await sleep(250);
    }
    throw new Error('no window "' + title + '" came up');
  };

  const user = nativeWindow('user');
  const stops: (() => void)[] = [() => user.stop()];
  const rows: Row[] = [];
  const outputs: { target: string; text: string; structured?: string }[] = [];
  try {
    if (!(await user.wait(0, (e) => e.ev === 'ready', 30_000))) throw new Error("the person's bench window did not start");
    const userWin = await findWindow(user.proc.pid, 'Bench User');
    const userInFront = async (): Promise<void> => {
      const from = user.events.length;
      user.send('front');
      if (!(await user.wait(from, (e) => e.ev === 'focus' && e.on === true, 400))) {
        await raw('bring_to_front', { pid: userWin.pid, window_id: userWin.window_id });
        await user.wait(from, (e) => e.ev === 'focus' && e.on === true, 1500);
      }
      await sleep(60);
    };

    for (const kind of TARGETS) {
      let page: Reporter; let reset: () => void; let front: () => void; let pid: number | undefined; let title: string;
      if (kind === 'native') {
        const w = nativeWindow('target');
        stops.push(() => w.stop());
        page = w; reset = () => w.send('reset'); front = () => w.send('front'); pid = w.proc.pid; title = 'Bench Target';
      } else {
        const w = await webWindow(join(root, 'browser'));
        if (!w) { console.log('no browser: skipping the web page'); continue; }
        stops.push(w.stop);
        page = w.page; reset = w.reset; front = w.front; pid = undefined; title = 'Bench Page';
      }
      if (!(await page.wait(0, (e) => e.ev === 'ready', 60_000))) throw new Error('the ' + kind + ' bench window did not start');
      const win = await findWindow(pid, title);
      const at = { pid: win.pid, window_id: win.window_id };
      console.log(kind + ': pid ' + at.pid + ', window ' + at.window_id);
      // a first full read, so a browser has its accessibility tree up before anything is timed
      for (let i = 0; i < 3; i++) await raw('get_window_state', { ...at, max_elements: 300, full_output: true });
      // what a tree read returns, so builds can be checked to return the same
      const shown = await raw('get_window_state', { ...at, max_elements: 300, include_screenshot: false, full_output: true });
      outputs.push({ target: kind, text: shown.text, structured: shown.structuredJson });

      for (const mode of MODES) {
        const toFront = async (): Promise<void> => {
          const from = page.events.length;
          if (kind === 'native') front(); else await raw('bring_to_front', at);
          await page.wait(from, (e) => e.ev === 'focus' && e.on === true, 400);
          await sleep(60);
        };
        const ready = async (): Promise<void> => { if (mode === 'background') await userInFront(); else await toFront(); };
        const fresh = async (): Promise<void> => {
          const from = page.events.length;
          reset();
          await page.wait(from, (e) => e.ev === 'reset', 3000);
          await sleep(40);
        };
        type Elem = { element_token?: string; label?: string; role?: string; screenshot_frame?: { x: number; y: number; w: number; h: number } };
        const look = async (): Promise<{ elements: Elem[]; bounds?: Win['bounds']; scale: number }> => {
          const st = await probe<{ elements?: Elem[]; screenshot_width?: number; window_bounds?: Win['bounds'] }>('get_window_state', { ...at, max_elements: 300, full_output: true });
          const bounds = st?.window_bounds ?? win.bounds;
          return { elements: st?.elements ?? [], bounds, scale: bounds && st?.screenshot_width ? bounds.width / st.screenshot_width : 1 };
        };
        const named = (els: Elem[], name: string): Elem | undefined => els.find((e) => e.label === name && e.element_token);
        const centre = (e: Elem | undefined): { x: number; y: number } | undefined => e?.screenshot_frame ? { x: Math.round(e.screenshot_frame.x + e.screenshot_frame.w / 2), y: Math.round(e.screenshot_frame.y + e.screenshot_frame.h / 2) } : undefined;

        /** One call measured N times: args may depend on a fresh look; arrived is what the window must report. */
        const measure = async (call: string, name: string, args: (setup: Awaited<ReturnType<typeof look>>) => Record<string, unknown> | undefined, o: { arrived?: (e: Ev) => boolean; prepare?: () => Promise<void>; needsLook?: boolean } = {}): Promise<void> => {
          if (ONLY.length && !ONLY.includes(name)) return;
          const row: Row = { target: kind, mode, call: name, args: {}, samples: [] };
          rows.push(row);
          for (let i = 0; i < N; i++) {
            if (o.arrived || o.prepare) await fresh();
            if (o.prepare) await o.prepare();
            const setup = o.needsLook ? await look() : { elements: [], scale: 1 };
            await ready();
            const a = args(setup);
            if (!a) { row.samples.push({ ms: NaN, ok: false, error: 'no target for the call' }); continue; }
            row.args = a;
            const from = page.events.length;
            profLines();
            const t = performance.now();
            let r: Result | undefined; let error: string | undefined;
            try { r = await raw(call, a); } catch (e) { error = String(e); }
            const ms = performance.now() - t;
            const prof = profLines();
            let ok = !!r && !r.isError;
            if (!ok) error = error ?? r?.text?.slice(0, 300);
            if (ok && o.arrived && !(await page.wait(from, o.arrived, 1500))) { ok = false; error = 'the input never arrived'; }
            let elements: number | undefined;
            try { elements = r?.structuredJson ? (JSON.parse(r.structuredJson) as { elements?: unknown[] }).elements?.length : undefined; } catch { /* none */ }
            const bytes = r ? r.text.length + (r.structuredJson?.length ?? 0) + r.images.reduce((n, im) => n + im.dataBase64.length, 0) : undefined;
            row.samples.push({ ms, ok, ...(error ? { error } : {}), bytes, ...(elements !== undefined ? { elements } : {}), ...(prof.length ? { prof } : {}) });
          }
          const ok = row.samples.filter((s) => s.ok);
          const st = stats(ok.map((s) => s.ms));
          console.log('  ' + kind + ' ' + mode + ' ' + name + ': median ' + st.median + ' ms, p95 ' + st.p95 + ', failed ' + (row.samples.length - ok.length) + '/' + row.samples.length + (ok.length < row.samples.length ? ' (' + row.samples.find((s) => !s.ok)?.error + ')' : ''));
        };

        const DIM = 2048;
        // reads: the app's calls, then the same read with options that could make it cheaper
        await measure('get_window_state', 'look', () => ({ ...at, max_elements: 300, max_image_dimension: DIM, full_output: true }));
        await measure('get_window_state', 'look: tree only', () => ({ ...at, max_elements: 300, include_screenshot: false, full_output: true }));
        await measure('get_window_state', 'look: picture only', () => ({ ...at, include_accessibility_tree: false, display_only: true, max_image_dimension: DIM }));
        await measure('get_window_state', 'look: picture, registered', () => ({ ...at, include_accessibility_tree: false, max_image_dimension: DIM }));
        await measure('get_window_state', 'look: elements only', () => ({ ...at, max_elements: 300, max_image_dimension: DIM, tree_format: 'elements' }));
        await measure('get_window_state', 'look: markdown', () => ({ ...at, max_elements: 300, max_image_dimension: DIM }));
        await measure('get_window_state', 'look: since latest', () => ({ ...at, max_elements: 300, max_image_dimension: DIM, since: 'latest' }));
        await measure('get_window_state', 'look: depth 8', () => ({ ...at, max_elements: 300, max_depth: 8, max_image_dimension: DIM, full_output: true }));
        await measure('get_window_state', 'look: 1024 px', () => ({ ...at, max_elements: 300, max_image_dimension: 1024, full_output: true }));
        if (kind === 'native' && mode === 'onscreen') {
          await measure('list_windows', 'list windows on screen', () => ({ on_screen_only: true }));
          await measure('list_windows', 'list windows of pid', () => ({ pid: at.pid }));
          await measure('list_windows', 'list windows', () => ({}));
          await measure('get_desktop_state', 'desktop picture', () => ({ max_image_dimension: DIM }));
          await measure('get_cursor_position', 'cursor position', () => ({}));
          if (toolNames.includes('get_foreground_window')) await measure('get_foreground_window', 'foreground window', () => ({}));
        }
        if (kind !== 'native' || os === 'darwin') continue;

        // input on the native window, with the arguments the app passes on this system
        const text = 'hello bench 12345678';
        const typed = (e: Ev): boolean => e.ev === 'text' && e.value === text;
        const clicked = (e: Ev): boolean => e.ev === 'click';
        const scrolled = (e: Ev): boolean => e.ev === 'scroll' && Number(e.pos) > 0;
        const entered = (e: Ev): boolean => e.ev === 'enter';
        const fieldFocus = async (): Promise<void> => {
          const s = await look();
          const f = named(s.elements, 'Field');
          if (f) await raw('click', { element_token: f.element_token, delivery_mode: 'background' }).catch(() => undefined);
          await page.wait(0, (e) => e.ev === 'field' && e.on === true, 300);
        };
        const desktop = (s: Awaited<ReturnType<typeof look>>, e: Elem | undefined): { x: number; y: number } | undefined => {
          const c = centre(e);
          return c && s.bounds ? { x: Math.round(s.bounds.x + c.x * s.scale), y: Math.round(s.bounds.y + c.y * s.scale) } : undefined;
        };
        if (os === 'win32') {
          await measure('click', 'click button by element', (s) => ({ element_token: named(s.elements, 'Press')?.element_token, delivery_mode: 'background' }), { arrived: clicked, needsLook: true });
          await measure('click', 'click field by element', (s) => ({ element_token: named(s.elements, 'Field')?.element_token, delivery_mode: 'background' }), { arrived: (e) => e.ev === 'field' && e.on === true, needsLook: true });
          await measure('click', 'click button at point, background', (s) => { const c = centre(named(s.elements, 'Press')); return c && { ...c, button: 'left', count: 1, ...at, delivery_mode: 'background' }; }, { arrived: clicked, needsLook: true });
          if (mode === 'onscreen') await measure('click', 'click button at point, foreground', (s) => { const c = centre(named(s.elements, 'Press')); return c && { ...c, button: 'left', count: 1, ...at, delivery_mode: 'foreground' }; }, { arrived: clicked, needsLook: true });
          await measure('scroll', 'scroll at point, background', (s) => { const c = centre(named(s.elements, 'Row 3')); return c && { ...c, direction: 'down', amount: 5, ...at, delivery_mode: 'background' }; }, { arrived: scrolled, needsLook: true });
          await measure('scroll', 'scroll list by element', (s) => ({ element_token: named(s.elements, 'Rows')?.element_token, direction: 'down', amount: 1, by: 'page', delivery_mode: 'background' }), { arrived: scrolled, needsLook: true });
          await measure('type_text', 'type 20 characters, 5 ms apart', () => ({ text, ...at, delivery_mode: 'background', delay_ms: 5 }), { arrived: typed, prepare: fieldFocus });
          await measure('type_text', 'type 20 characters, default pace', () => ({ text, ...at, delivery_mode: 'background' }), { arrived: typed, prepare: fieldFocus });
          await measure('type_text', 'type into field by element', (s) => ({ text, element_token: named(s.elements, 'Field')?.element_token, ...at, delivery_mode: 'background' }), { arrived: typed, needsLook: true });
          await measure('set_value', 'set field value', (s) => ({ element_token: named(s.elements, 'Field')?.element_token, value: text }), { arrived: typed, needsLook: true });
          await measure('press_key', 'press Return', () => ({ key: 'Return', ...at, delivery_mode: 'background' }), { arrived: entered, prepare: fieldFocus });
        } else {
          await measure('click', 'click button at point, background', (s) => { const c = centre(named(s.elements, 'Press')); return c && { ...c, button: 'left', count: 1, ...at, delivery_mode: 'background' }; }, { arrived: clicked, needsLook: true });
          await measure('click', 'click button by element', (s) => ({ element_token: named(s.elements, 'Press')?.element_token, delivery_mode: 'background' }), { arrived: clicked, needsLook: true });
          await measure('type_text', 'type into field by element', (s) => ({ text, element_token: named(s.elements, 'Field')?.element_token, delivery_mode: 'background' }), { arrived: typed, needsLook: true });
          if (mode === 'onscreen') {
            await measure('click', 'click button on the desktop', (s) => { const d = desktop(s, named(s.elements, 'Press')); return d && { ...d, button: 'left', count: 1, scope: 'desktop' }; }, { arrived: clicked, needsLook: true });
            const deskFocus = async (): Promise<void> => { const s = await look(); const d = desktop(s, named(s.elements, 'Field')); if (d) await raw('click', { ...d, button: 'left', count: 1, scope: 'desktop' }); await page.wait(0, (e) => e.ev === 'field' && e.on === true, 300); };
            await measure('type_text', 'type 20 characters on the desktop', () => ({ text, scope: 'desktop' }), { arrived: typed, prepare: deskFocus });
            await measure('press_key', 'press Return on the desktop', () => ({ key: 'Return', scope: 'desktop' }), { arrived: entered, prepare: deskFocus });
          }
        }
      }
    }
  } finally {
    for (const s of stops.reverse()) { try { s(); } catch { /* gone */ } }
  }

  const out = {
    label, when: new Date().toISOString(), n: N, driver: 'cua-driver ' + version, lib: LIB ? basename(LIB) : undefined, tools: toolNames,
    machine: { platform: os, arch: arch(), release: release(), cpu: cpus()[0]?.model, cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), session: process.env.XDG_SESSION_TYPE },
    rows: rows.map((r) => {
      const ok = r.samples.filter((s) => s.ok);
      return { target: r.target, mode: r.mode, call: r.call, args: r.args, n: r.samples.length, failed: r.samples.length - ok.length, ...stats(ok.map((s) => s.ms)), errors: [...new Set(r.samples.filter((s) => !s.ok).map((s) => s.error))], samples: r.samples };
    }),
    outputs,
  };
  mkdirSync(join(here, 'results'), { recursive: true });
  const file = join(here, 'results', label + '-' + os + '.json');
  writeFileSync(file, JSON.stringify(out, null, 1));
  console.log('wrote ' + file);
  await driver.shutdown().catch(() => undefined);
  process.exit(0);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
