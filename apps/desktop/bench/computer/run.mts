/**
 * Computer-use benchmark: what one step of a bot costs on this computer, and how often it goes wrong.
 *
 *   pnpm exec tsx bench/computer/run.mts <label> [--n 15] [--targets native,web] [--modes onscreen,background] [--only click,scroll]
 *
 * It starts the app's core with the real computer-use backend and drives ComputerService the way a bot's tool calls
 * do (a look at a window, a click, typing, a key, a scroll, a batch), against bench windows that report what really
 * reached them (targets/). A second window stands for the person at the computer: it reports every time it loses the
 * keyboard focus, the real pointer moves or input meant for the bot's window lands in it.
 *
 * Per step it records the call's time, whether the input arrived (and how long after the call began), whether the
 * person's pointer moved or their window lost the focus, and the driver and helper calls the step made. Results go to
 * results/<label>-<platform>.json; report.mjs turns one or two of them into tables.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { arch, cpus, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import type { ComputerAction } from '@appubot/protocol';
import { createCore } from '../../src/main/core/app';
import { FakeRuntime } from '../../src/main/core/testing/fakeRuntime';
import { createHelperTransport, type HelperTransport } from '../../src/main/core/services/nativeHelper';
import { silentLogger, sleep } from '../../src/main/core/util';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '../..');
const os = process.platform;

/* ------------------------------------------------------------------ arguments */

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback; };
const label = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'run';
const N = Math.max(1, Number(flag('n', '15')) || 15);
const TARGETS = flag('targets', 'native,web').split(',').filter(Boolean) as ('native' | 'web')[];
const MODES = flag('modes', 'onscreen,background').split(',').filter(Boolean) as ('onscreen' | 'background')[];
const ONLY = flag('only', '').split(',').filter(Boolean);
const verbose = argv.includes('--verbose');

/* ------------------------------------------------------------------ bench windows */

interface Ev { t: number; ev: string; [k: string]: unknown }

/** Something that reports what reached it: a bench window's process, or the bench page. */
class Reporter {
  events: Ev[] = [];
  private waiters = new Set<() => void>();
  push(e: Ev): void {
    this.events.push(e);
    for (const w of this.waiters) w();
  }
  /** The first event from index `from` on that passes, waiting up to `ms` for it. */
  async wait(from: number, pass: (e: Ev) => boolean, ms: number): Promise<Ev | undefined> {
    const end = Date.now() + ms;
    for (;;) {
      const hit = this.events.slice(from).find(pass);
      if (hit) return hit;
      const left = end - Date.now();
      if (left <= 0) return undefined;
      await new Promise<void>((done) => {
        const wake = (): void => { clearTimeout(timer); this.waiters.delete(wake); done(); };
        const timer = setTimeout(wake, left);
        this.waiters.add(wake);
      });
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
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        try { this.push(JSON.parse(line) as Ev); } catch { /* not ours */ }
      }
    });
  }
  send(line: string): void { this.proc.stdin!.write(`${line}\n`); }
  stop(): void { this.proc.stdin?.end(); this.proc.kill(); }
}

/** The bench window's place (the bot's), and the person's window, which covers it whole. */
const TARGET_AT = { x: 60, y: 90, w: 620, h: 460 };
const USER_AT = { x: 30, y: 50, w: 900, h: 640 };
/** where the person's pointer rests: on their own window */
const PARK = { x: USER_AT.x + USER_AT.w - 70, y: USER_AT.y + USER_AT.h - 70 };

function nativeWindow(role: 'target' | 'user'): WindowProcess {
  const at = role === 'target' ? TARGET_AT : USER_AT;
  const place = [role, at.x, at.y, at.w, at.h].map(String);
  if (os === 'linux') return new WindowProcess('python3', [join(here, 'targets/linux_target.py'), ...place]);
  if (os === 'win32') return new WindowProcess('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'targets/win_target.ps1'), ...place]);
  // an app bundle, as real apps are (macOS treats a bare executable's windows differently when activating them)
  const src = join(here, 'targets/mac_target.swift');
  const contents = join(here, 'targets/.build/Bench.app/Contents');
  const bin = join(contents, 'MacOS/Bench');
  if (!existsSync(bin) || statSync(bin).mtimeMs < statSync(src).mtimeMs) {
    mkdirSync(dirname(bin), { recursive: true });
    writeFileSync(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.appubot.bench</string>
<key>CFBundleName</key><string>Bench</string>
<key>CFBundleExecutable</key><string>Bench</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
`);
    const built = spawnSync('swiftc', ['-O', src, '-o', bin], { stdio: 'inherit' });
    if (built.status !== 0) throw new Error('could not build the macOS bench window (swiftc)');
  }
  return new WindowProcess(bin, place);
}

function findBrowser(): string | undefined {
  const named = process.env.CHROME_PATH;
  if (named) return named;
  const places = os === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
    : os === 'win32'
      ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return places.find((p) => existsSync(p));
}

/** The bench page in a browser window of its own, with a small server that hears what the page reports. */
async function webWindow(profile: string): Promise<{ page: Reporter; proc: ChildProcess; reset: () => void; stop: () => void } | undefined> {
  const browser = findBrowser();
  if (!browser) return undefined;
  const page = new Reporter();
  const streams = new Set<ServerResponse>();
  const html = readFileSync(join(here, 'targets/page.html'));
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
    `--app=http://127.0.0.1:${port}/`, `--user-data-dir=${profile}`, `--window-position=${TARGET_AT.x},${TARGET_AT.y}`, `--window-size=${TARGET_AT.w},${TARGET_AT.h}`,
    '--no-first-run', '--no-default-browser-check', '--force-renderer-accessibility', '--disable-features=Translate', '--password-store=basic',
    ...(os === 'linux' ? ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] : []),
  ], { stdio: 'ignore' });
  return {
    page, proc,
    reset: () => { for (const s of streams) s.write('data: reset\n\n'); },
    stop: () => { proc.kill(); for (const s of streams) s.end(); server.close(); },
  };
}

/* ------------------------------------------------------------------ the core, with its calls counted */

interface Call { name: string; ms: number }
const calls: Call[] = [];
type Driver = { callTool(name: string, json: string): Promise<{ text: string; isError: boolean; structuredJson?: string }>; shutdown(): Promise<void> };
let raw: Driver | undefined;

async function importCua(): Promise<unknown> {
  const mod = (await import('@trycua/cua-driver')) as unknown as { CuaDriver: { create(o: unknown): Driver } };
  return {
    CuaDriver: {
      create: (o: unknown) => {
        const driver = mod.CuaDriver.create(o);
        raw = driver;
        return {
          callTool: async (name: string, json: string) => {
            const t = performance.now();
            try { return await driver.callTool(name, json); } finally { calls.push({ name, ms: performance.now() - t }); }
          },
          shutdown: () => driver.shutdown(),
        };
      },
    },
  };
}

function countedHelper(path: string): HelperTransport | null {
  const h = createHelperTransport(path, silentLogger);
  if (!h) return null;
  return {
    request: async <T,>(cmd: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T> => {
      const t = performance.now();
      try { return await h.request<T>(cmd, params, timeoutMs); } finally { calls.push({ name: `helper:${cmd}`, ms: performance.now() - t }); }
    },
    onEvent: (fn) => h.onEvent(fn),
    close: () => h.close(),
  };
}

/** A driver call of the bench's own (finding windows, putting the person's window back): never counted. */
async function probe<T>(name: string, args: Record<string, unknown> = {}): Promise<T | undefined> {
  const r = await raw!.callTool(name, JSON.stringify(args));
  try { return r.structuredJson ? (JSON.parse(r.structuredJson) as T) : undefined; } catch { return undefined; }
}

interface Win { pid: number; window_id: number; title?: string; app_name?: string }
async function findWindow(pid: number | undefined, title: string, tries = 80): Promise<Win> {
  for (let i = 0; i < tries; i++) {
    const all = (await probe<{ windows?: Win[] }>('list_windows', {}))?.windows ?? [];
    const hit = all.find((w) => (w.title ?? '').includes(title)) ?? (pid ? all.find((w) => w.pid === pid) : undefined);
    if (hit) return hit;
    await sleep(250);
  }
  throw new Error(`no window "${title}" came up`);
}

/* ------------------------------------------------------------------ pictures */

/** Does a PNG show the bench window's magenta band? (Is the picture the bot got really of its window?) */
function showsBand(base64: string): boolean | undefined {
  try {
    const png = Buffer.from(base64, 'base64');
    if (png.readUInt32BE(0) !== 0x89504e47) return undefined;
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const depth = png[24];
    const channels = ({ 2: 3, 6: 4 } as Record<number, number>)[png[25]!];
    if (depth !== 8 || !channels) return undefined;
    const data: Buffer[] = [];
    for (let at = 8; at < png.length;) {
      const size = png.readUInt32BE(at);
      if (png.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(png.subarray(at + 8, at + 8 + size));
      at += 12 + size;
    }
    const packed = inflateSync(Buffer.concat(data));
    const stride = width * channels;
    let prev = Buffer.alloc(stride);
    // the band is near the top: the upper third is enough
    for (let y = 0; y < Math.min(height, Math.ceil(height / 3)); y++) {
      const start = y * (stride + 1);
      const filter = packed[start]!;
      const row = Buffer.from(packed.subarray(start + 1, start + 1 + stride));
      for (let i = 0; i < stride; i++) {
        const a = i >= channels ? row[i - channels]! : 0;
        const b = prev[i]!;
        const c = i >= channels ? prev[i - channels]! : 0;
        const p = a + b - c;
        const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
        row[i] = (row[i]! + (filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth : 0)) & 255;
      }
      let run = 0;
      for (let x = 0; x < width; x += 4) {
        const at = x * channels;
        run = row[at]! > 200 && row[at + 1]! < 90 && row[at + 2]! > 200 ? run + 1 : 0;
        if (run >= 12) return true;
      }
      prev = row;
    }
    return false;
  } catch { return undefined; }
}

/* ------------------------------------------------------------------ measuring */

interface Sample {
  ms: number; ok: boolean; arrivedMs?: number; pointerMoved: boolean; focusLost: boolean; stray: boolean; calls: Call[]; error?: string;
  /** a look only: does the picture show the bot's own window? */
  picture?: boolean;
  /** a click on a field that sent nothing until there was something to type, which then went into that field */
  held?: boolean;
}
interface Row { target: string; mode: string; action: string; samples: Sample[] }

const stats = (values: number[]): { median: number; p95: number } => {
  const s = [...values].sort((a, b) => a - b);
  const pick = (q: number): number => (s.length ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]! : NaN);
  return { median: Math.round(pick(0.5)), p95: Math.round(pick(0.95)) };
};
const share = (n: number, of: number): string => (of ? `${Math.round((100 * n) / of)}%` : '-');

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'appubot-computer-bench-'));
  const helperPath = resolve(desktop, '../../native/appubot-helper/.build/release/appubot-helper');
  const helper = os === 'darwin' ? countedHelper(helperPath) : null;
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-bench', hostName: 'bench', log: silentLogger, validate: false, port: 0, host: '127.0.0.1', quiet: true,
    importCua, helperTransport: () => helper,
    // nobody is at the keyboard: a step that needs the front never waits for the person to pause
    systemIdleMs: () => 60_000,
  });
  await core.start();
  const computer = core.services.computer;
  await computer.init();
  const status = computer.status();
  if (!status.available) throw new Error('no computer-use backend started on this computer');
  console.log(`backend ${status.backend}, permissions ${JSON.stringify(status.permissions)}, screen ${JSON.stringify(status.screen)}`);
  const THREAD = 'thr_bench';

  const user = nativeWindow('user');
  const stops: (() => void)[] = [() => user.stop()];
  const rows: Row[] = [];
  try {
    if (!(await user.wait(0, (e) => e.ev === 'ready', 30_000))) throw new Error("the person's bench window did not start");
    const userWin = await findWindow(user.proc.pid, 'Bench User');

    /** Background mode's start: the person's window in front with the focus, their pointer resting on it. */
    const userInFront = async (): Promise<void> => {
      const focused = (): boolean => user.events.findLast((e) => e.ev === 'focus')?.on === true;
      const from = user.events.length;
      // it raises itself (it may be focused and still under the bot's window); the driver only when that is refused
      user.send('front');
      if (!focused() && !(await user.wait(from, (e) => e.ev === 'focus' && e.on === true, 400))) {
        await probe('bring_to_front', { pid: userWin.pid, window_id: userWin.window_id });
        await user.wait(from, (e) => e.ev === 'focus' && e.on === true, 2000);
      }
      user.send(`park ${PARK.x} ${PARK.y}`);
      await sleep(80);
    };

    for (const kind of TARGETS) {
      let page: Reporter;
      let reset: () => void;
      let pid: number | undefined;
      let title: string;
      if (kind === 'native') {
        const w = nativeWindow('target');
        stops.push(() => w.stop());
        page = w; reset = () => w.send('reset'); pid = w.proc.pid; title = 'Bench Target';
      } else {
        const w = await webWindow(join(root, 'browser'));
        if (!w) { console.log('no browser found (CHROME_PATH): skipping the web page'); continue; }
        stops.push(w.stop);
        page = w.page; reset = w.reset; pid = undefined; title = 'Bench Page';
      }
      if (!(await page.wait(0, (e) => e.ev === 'ready', 60_000))) throw new Error(`the ${kind} bench window did not start`);
      const win = await findWindow(pid, title);
      const at = { pid: win.pid, windowId: win.window_id };
      console.log(`${kind}: pid ${at.pid}, window ${at.windowId}`);

      for (const mode of MODES) {
        core.services.settings.update({ computer: { ...core.services.settings.get().computer, enabled: true, background: mode === 'background', liveView: false, agentCursor: false } });
        const row = (action: string): Row => { const r: Row = { target: kind, mode, action, samples: [] }; rows.push(r); return r; };
        const wanted = (action: string): boolean => !ONLY.length || ONLY.includes(action);

        /** One measured call: `run` is the bot's tool call, `arrived` what the bench window must report for it. */
        const measure = async (into: Row, run: () => Promise<{ ok: boolean; text?: string; frame?: { data: string; mimeType: string } }>, arrived?: (e: Ev) => boolean, also?: (e: Ev) => boolean, never?: (e: Ev) => boolean): Promise<void> => {
          if (mode === 'background') await userInFront();
          const fromUser = user.events.length;
          const fromPage = page.events.length;
          calls.length = 0;
          const t0 = Date.now();
          const p0 = performance.now();
          let r: { ok: boolean; text?: string; frame?: { data: string; mimeType: string } };
          try { r = await run(); } catch (e) { r = { ok: false, text: String(e) }; }
          const ms = performance.now() - p0;
          const made = [...calls];
          const hit = arrived ? await page.wait(fromPage, arrived, 1500) : undefined;
          const second = also ? await page.wait(fromPage, also, 1500) : undefined;
          // the person's window reports on a 4 ms timer: let its last readings in
          await sleep(40);
          const seen = user.events.slice(fromUser);
          const wrong = never ? page.events.slice(fromPage).find(never) : undefined;
          const ok = r.ok && (!arrived || !!hit) && (!also || !!second) && !wrong;
          const sample: Sample = {
            ms, ok, calls: made,
            ...(hit ? { arrivedMs: Math.max(0, Math.round(hit.t - t0)) } : {}),
            pointerMoved: seen.some((e) => e.ev === 'cursor'),
            focusLost: seen.some((e) => e.ev === 'focus' && e.on === false),
            stray: seen.some((e) => e.ev === 'stray'),
            ...(ok ? {} : { error: (!r.ok ? r.text ?? 'failed' : wrong ? `it did something else: "${wrong.ev}" reached the window` : 'the input never arrived').slice(0, 300) }),
            ...(into.action === 'look' && r.frame?.mimeType === 'image/png' ? { picture: showsBand(r.frame.data) } : {}),
          };
          into.samples.push(sample);
          if (verbose) {
            console.log(`  ${into.action} ${Math.round(ms)}ms ${sample.ok ? 'ok' : `FAILED ${sample.error}`}${sample.pointerMoved ? ' pointer-moved' : ''}${sample.focusLost ? ' focus-lost' : ''}${sample.stray ? ' stray-input' : ''} [${made.map((c) => `${c.name} ${Math.round(c.ms)}`).join(', ')}]`);
            // a slow or failed step: which windows were on top when it ended
            if (!sample.ok || ms > 1500) {
              const top = ((await probe<{ windows?: (Win & { z_index?: number; layer?: number })[] }>('list_windows', { on_screen_only: true }))?.windows ?? [])
                .sort((a, b) => (b.z_index ?? 0) - (a.z_index ?? 0)).slice(0, 4);
              console.log(`    on top: ${top.map((w) => `${w.app_name ?? '?'} "${w.title ?? ''}" pid ${w.pid} layer ${w.layer ?? '?'} z ${w.z_index ?? '?'}`).join(' | ')}`);
            }
          }
        };

        const look = (): Promise<{ ok: boolean; text?: string; frame?: { data: string; mimeType: string } }> => computer.act({ type: 'window', ...at }, THREAD);
        /** A fresh start for a step: the field empty, the list at its top, and the bot's look at the window. */
        const fresh = async (): Promise<void> => {
          const from = page.events.length;
          reset();
          await page.wait(from, (e) => e.ev === 'reset', 3000);
          await sleep(60);
          // Windows: a browser doesn't redraw a page behind other windows, and its list of elements keeps the rows
          // where they were before the reset (a step would aim at a row that is no longer there). The look waits
          // until the list has the rows back at the top; a page that stays behind gets shown once for it (the person
          // takes the front again before the step is measured).
          for (let i = 0; kind === 'web' && os === 'win32' && i < 15; i++) {
            const st = await probe<{ screenshot_height?: number; elements?: { label?: string; screenshot_frame?: { y: number; h: number } }[] }>('get_window_state', { pid: at.pid, window_id: at.windowId, tree_format: 'elements', max_elements: 300 });
            const row = st?.elements?.find((e) => e.label === 'Row 3')?.screenshot_frame;
            if (row && row.y >= 0 && row.y + row.h <= (st?.screenshot_height ?? 0)) break;
            if (i === 1) await probe('bring_to_front', { pid: at.pid, window_id: at.windowId });
            await sleep(200);
          }
          const r = await look();
          if (!r.ok) throw new Error(`could not look at the ${kind} bench window: ${r.text}`);
        };
        const act = (a: Partial<ComputerAction> & { type: ComputerAction['type'] }) => () => computer.act({ ...at, ...a } as ComputerAction, THREAD);

        console.log(`${kind} / ${mode}`);
        await fresh();
        if (wanted('look')) { const r = row('look'); for (let i = 0; i < N; i++) await measure(r, look); }
        if (wanted('screenshot') && kind === TARGETS[0]) { const r = row('screenshot'); for (let i = 0; i < N; i++) await measure(r, () => computer.act({ type: 'screenshot' }, THREAD)); }
        if (wanted('click')) {
          const r = row('click');
          for (let i = 0; i < N; i++) { await fresh(); await measure(r, act({ type: 'click', label: 'Press' }), (e) => e.ev === 'click'); }
        }
        if (wanted('type')) {
          const field = row('click a field');
          const typed = row('type');
          const key = row('key');
          for (let i = 0; i < N; i++) {
            const text = `bench ${i} quick fox`;
            await fresh();
            // a click on a field gives it the keyboard; it must not act like Enter
            await measure(field, act({ type: 'click', label: 'Field' }), (e) => e.ev === 'field' && e.on === true, undefined, (e) => e.ev === 'enter');
            await measure(typed, act({ type: 'type', text }), (e) => e.ev === 'text' && e.value === text);
            // Behind the person's windows a field can't be handed the keyboard without taking it from them, so a
            // backend may hold the click back until there is something to type: it counts by where the typing went.
            const clicked = field.samples.at(-1)!;
            if (mode === 'background' && !clicked.ok && clicked.error === 'the input never arrived' && typed.samples.at(-1)!.ok) {
              clicked.ok = true;
              clicked.held = true;
              delete clicked.error;
              if (verbose) console.log('  click a field: held until the typing, which went into the field');
            }
            await measure(key, act({ type: 'key', key: 'enter' }), (e) => e.ev === 'enter');
          }
        }
        if (wanted('type into')) {
          const r = row('type into a named field');
          for (let i = 0; i < N; i++) {
            const text = `named ${i} lazy dog`;
            await fresh();
            await measure(r, act({ type: 'type', label: 'Field', text }), (e) => e.ev === 'text' && e.value === text);
          }
        }
        if (wanted('scroll')) {
          const r = row('scroll');
          for (let i = 0; i < N; i++) {
            await fresh();
            await measure(r, act({ type: 'scroll', label: 'Row 3', detail: JSON.stringify({ direction: 'down', amount: 5 }) }), (e) => e.ev === 'scroll' && Number(e.pos) > 0);
            // as a bot does next: a look at what it scrolled to
            await look().catch(() => undefined);
          }
        }
        if (wanted('batch')) {
          const r = row('batch: click, type, Enter, look');
          for (let i = 0; i < N; i++) {
            const text = `batch ${i} brown`;
            await fresh();
            await measure(r, () => computer.batch([{ type: 'click', ...at, label: 'Field' }, { type: 'type', text }, { type: 'key', key: 'enter' }], 'window', THREAD),
              (e) => e.ev === 'text' && e.value === text, (e) => e.ev === 'enter');
          }
        }
      }
      stops.pop()!();
      await sleep(500);
    }
  } finally {
    for (const stop of stops.reverse()) { try { stop(); } catch { /* ignore */ } }
    await core.stop().catch(() => undefined);
    // Windows keeps a folder a program just left locked for a moment; a leftover temp folder must not hide a result
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (e) { console.log(`could not remove ${root}: ${e instanceof Error ? e.message : String(e)}`); }
  }

  const cua = JSON.parse(readFileSync(join(desktop, 'node_modules/@trycua/cua-driver/package.json'), 'utf8')) as { version: string };
  const out = {
    label, when: new Date().toISOString(), n: N,
    machine: { platform: os, arch: arch(), release: release(), cpu: cpus()[0]?.model ?? '', cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), session: process.env.XDG_SESSION_TYPE ?? '' },
    driver: `cua-driver ${cua.version}`, backend: status.backend, permissions: status.permissions,
    rows: rows.map((r) => {
      const n = r.samples.length;
      const good = r.samples.filter((s) => s.ok);
      const names = [...new Set(r.samples.flatMap((s) => s.calls.map((c) => c.name)))];
      const pictures = r.samples.filter((s) => s.picture !== undefined);
      return {
        target: r.target, mode: r.mode, action: r.action, n,
        ...stats(r.samples.map((s) => s.ms)),
        failed: n - good.length,
        arrived: stats(r.samples.flatMap((s) => (s.arrivedMs === undefined ? [] : [s.arrivedMs]))),
        pointerMoved: r.samples.filter((s) => s.pointerMoved).length,
        focusLost: r.samples.filter((s) => s.focusLost).length,
        stray: r.samples.filter((s) => s.stray).length,
        ...(r.samples.some((s) => s.held) ? { held: r.samples.filter((s) => s.held).length } : {}),
        ...(pictures.length ? { wrongPicture: pictures.filter((s) => s.picture === false).length } : {}),
        callsPerStep: Math.round((10 * r.samples.reduce((sum, s) => sum + s.calls.length, 0)) / (n || 1)) / 10,
        calls: Object.fromEntries(names.map((name) => {
          const all = r.samples.flatMap((s) => s.calls.filter((c) => c.name === name).map((c) => c.ms));
          return [name, { perStep: Math.round((10 * all.length) / (n || 1)) / 10, median: stats(all).median }];
        })),
        errors: [...new Set(r.samples.flatMap((s) => (s.error ? [s.error] : [])))].slice(0, 3),
        ms: r.samples.map((s) => Math.round(s.ms)),
      };
    }),
  };
  mkdirSync(join(here, 'results'), { recursive: true });
  const file = join(here, 'results', `${label}-${os}.json`);
  writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`\n${file}\n`);
  console.log('target | mode | action | median | p95 | failed | pointer moved | focus lost | calls');
  for (const r of out.rows) console.log(`${r.target} | ${r.mode} | ${r.action} | ${r.median} ms | ${r.p95} ms | ${share(r.failed, r.n)} | ${share(r.pointerMoved, r.n)} | ${share(r.focusLost, r.n)} | ${r.callsPerStep}`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
