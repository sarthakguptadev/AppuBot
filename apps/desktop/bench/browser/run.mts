/**
 * The bot's own browser, measured the way the computer-use bench measures computer use: the same bench page
 * (../computer/targets/page.html, which reports what reached it), the same steps and the same samples, so the two
 * results files of one runner compare step by step.
 *
 *   pnpm exec tsx bench/browser/run.mts <label> [--n 15] [--sites] [--verbose]
 *
 * Steps go through BotBrowsers.act, as a bot's browser tool calls do: a look (the page as text), a picture, a click,
 * a click into a field, typing, a key, filling a named field, a scroll, and "type and send, then look" in one call.
 * `--sites` also opens a few public sites and reads them, timed from the call to the page's text. Results go to
 * ../computer/results/<label>-browser-<platform>.json; the browser is the one on the computer (APPUBOT_BROWSER_PATH).
 */
import { createServer, type ServerResponse } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserAction, BrowserActResult } from '@appubot/protocol';
import { BotBrowsers } from '../../src/main/core/services/browser/botBrowser';
import { sleep } from '../../src/main/core/util';

const here = dirname(fileURLToPath(import.meta.url));
const computerDir = resolve(here, '../computer');
const os = process.platform;
const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback; };
const label = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'run';
const N = Math.max(1, Number(flag('n', '15')) || 15);
const verbose = argv.includes('--verbose');
const SITES = ['https://example.com', 'https://en.wikipedia.org/wiki/Web_browser', 'https://github.com/sarthakguptadev/AppuBot'];

interface Ev { t: number; ev: string; [k: string]: unknown }
interface Sample { ms: number; ok: boolean; arrivedMs?: number; error?: string }
interface Row { target: string; mode: string; action: string; samples: Sample[] }

const events: Ev[] = [];
const waiters = new Set<() => void>();
async function waitFor(from: number, pass: (e: Ev) => boolean, ms: number): Promise<Ev | undefined> {
  const end = Date.now() + ms;
  for (;;) {
    const hit = events.slice(from).find(pass);
    if (hit) return hit;
    const left = end - Date.now();
    if (left <= 0) return undefined;
    await new Promise<void>((done) => { const wake = (): void => { clearTimeout(timer); waiters.delete(wake); done(); }; const timer = setTimeout(wake, left); waiters.add(wake); });
  }
}

const stats = (xs: number[]): { median: number; p95: number; min: number; max: number } => {
  if (!xs.length) return { median: 0, p95: 0, min: 0, max: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number): number => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]!);
  return { median: at(0.5), p95: at(0.95), min: Math.round(s[0]!), max: Math.round(s.at(-1)!) };
};

async function main(): Promise<void> {
  const streams = new Set<ServerResponse>();
  const html = readFileSync(join(computerDir, 'targets/page.html'));
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/ev') {
      let body = '';
      req.on('data', (c: Buffer) => { body += c.toString(); });
      req.on('end', () => { try { events.push(JSON.parse(body) as Ev); for (const w of waiters) w(); } catch { /* ignore */ } res.writeHead(204).end(); });
    } else if (req.url === '/cmd') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(':\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
    } else res.writeHead(200, { 'content-type': 'text/html' }).end(html);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

  const root = mkdtempSync(join(tmpdir(), 'browser-bench-'));
  const bot = { id: 'bench', name: 'Bench', workspace: join(root, 'Bench'), computerUse: true };
  const quiet = { info: (m: string) => { if (verbose) console.log(m); }, warn: (m: string) => console.log(m), error: (m: string) => console.log(m) };
  const ctx = { deps: {}, paths: { dataDir: root }, log: quiet, s: { bots: { get: () => bot }, chat: { appendPart: () => ({ messageId: 'm', partIndex: 0 }) } }, bus: { on: () => () => undefined } };
  const svc = new BotBrowsers(ctx as never);
  const act = (a: BrowserAction): Promise<BrowserActResult> => svc.act(bot.id, undefined, a);
  const rows: Row[] = [];
  const row = (action: string, mode = 'own browser'): Row => { const r: Row = { target: 'web', mode, action, samples: [] }; rows.push(r); return r; };
  let refs: Record<string, string> = {};
  const readRefs = (text: string): void => {
    refs = {};
    for (const line of text.split('\n')) { const m = /- \w+ "([^"]+)".*\[ref=(e\d+)\]/.exec(line); if (m && !refs[m[1]!]) refs[m[1]!] = m[2]!; }
  };
  const measure = async (into: Row, run: () => Promise<BrowserActResult>, arrived?: (e: Ev) => boolean, also?: (e: Ev) => boolean): Promise<BrowserActResult | undefined> => {
    const from = events.length;
    const t0 = Date.now();
    const p0 = performance.now();
    let r: BrowserActResult;
    try { r = await run(); } catch (e) { r = { ok: false, text: String(e) }; }
    const ms = performance.now() - p0;
    const hit = arrived ? await waitFor(from, arrived, 1500) : undefined;
    const second = also ? await waitFor(from, also, 1500) : undefined;
    const ok = r.ok && (!arrived || !!hit) && (!also || !!second);
    const s: Sample = { ms, ok, ...(hit ? { arrivedMs: Math.max(0, Math.round(hit.t - t0)) } : {}), ...(ok ? {} : { error: (r.ok ? 'the input never arrived' : r.text).slice(0, 300) }) };
    into.samples.push(s);
    if (verbose) console.log(`  ${into.action} ${Math.round(ms)}ms ${ok ? 'ok' : 'FAILED ' + s.error}`);
    return r;
  };
  /** the field empty and the list at its top, and the page read again (as the computer-use bench looks before a step) */
  const fresh = async (): Promise<void> => {
    const from = events.length;
    for (const s of streams) s.write('data: reset\n\n');
    await waitFor(from, (e) => e.ev === 'reset', 3000);
    await sleep(60);
    const r = await act({ do: 'snapshot' });
    if (!r.ok) throw new Error('could not read the bench page: ' + r.text);
    readRefs(r.text);
  };

  try {
    const t = performance.now();
    const opened = await act({ do: 'open', url });
    if (!opened.ok) throw new Error('the browser did not open the bench page: ' + opened.text);
    const start = Math.round(performance.now() - t);
    if (!(await waitFor(0, (e) => e.ev === 'ready', 30_000))) throw new Error('the bench page did not start');
    console.log(`browser started and opened the page in ${start} ms`);
    await fresh();

    { const r = row('look'); for (let i = 0; i < N; i++) await measure(r, () => act({ do: 'snapshot' })); }
    { const r = row('screenshot'); for (let i = 0; i < N; i++) await measure(r, () => act({ do: 'screenshot' })); }
    { const r = row('click'); for (let i = 0; i < N; i++) { await fresh(); await measure(r, () => act({ do: 'click', ref: refs.Press! }), (e) => e.ev === 'click'); } }
    {
      const field = row('click a field');
      const typed = row('type');
      const key = row('key');
      for (let i = 0; i < N; i++) {
        const text = `bench ${i} quick fox`;
        await fresh();
        await measure(field, () => act({ do: 'click', ref: refs.Field! }), (e) => e.ev === 'field' && e.on === true);
        await measure(typed, () => act({ do: 'type', ref: refs.Field!, text }), (e) => e.ev === 'text' && e.value === text);
        await measure(key, () => act({ do: 'press', key: 'Enter' }), (e) => e.ev === 'enter');
      }
    }
    {
      const r = row('type into a named field');
      for (let i = 0; i < N; i++) { const text = `named ${i} lazy dog`; await fresh(); await measure(r, () => act({ do: 'fill', fields: [{ ref: refs.Field!, value: text }] }), (e) => e.ev === 'text' && e.value === text); }
    }
    {
      const r = row('scroll');
      for (let i = 0; i < N; i++) { await fresh(); await measure(r, () => act({ do: 'scroll', ref: refs['Row 3']!, direction: 'down', amount: 5 }), (e) => e.ev === 'scroll' && Number(e.pos) > 0); }
    }
    {
      // the computer-use bench's "batch: click, type, Enter, look": one call here, its answer is the page after
      const r = row('batch: click, type, Enter, look');
      for (let i = 0; i < N; i++) { const text = `batch ${i} brown`; await fresh(); await measure(r, () => act({ do: 'type', ref: refs.Field!, text, submit: true }), (e) => e.ev === 'text' && e.value === text, (e) => e.ev === 'enter'); }
    }
    if (argv.includes('--sites')) {
      for (const site of SITES) {
        const r = row('open and read ' + new URL(site).hostname, 'site');
        for (let i = 0; i < Math.min(N, 5); i++) await measure(r, () => act({ do: 'open', url: site }));
      }
    }
  } finally {
    await svc.shutdown().catch(() => undefined);
    for (const s of streams) s.end();
    server.close();
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* a folder Windows still holds */ }
  }

  const out = {
    label, when: new Date().toISOString(), n: N,
    machine: { platform: os, arch: arch(), release: release(), cpu: cpus()[0]?.model ?? '', cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30) },
    driver: 'bot browser', browser: svc.binaryPath ?? '',
    rows: rows.map((r) => ({
      target: r.target, mode: r.mode, action: r.action, n: r.samples.length,
      ...stats(r.samples.map((s) => s.ms)),
      failed: r.samples.filter((s) => !s.ok).length,
      arrived: stats(r.samples.flatMap((s) => (s.arrivedMs === undefined ? [] : [s.arrivedMs]))),
      pointerMoved: 0, focusLost: 0, stray: 0,
      errors: [...new Set(r.samples.flatMap((s) => (s.error ? [s.error] : [])))].slice(0, 3),
      ms: r.samples.map((s) => Math.round(s.ms)),
    })),
  };
  mkdirSync(join(computerDir, 'results'), { recursive: true });
  const file = join(computerDir, 'results', `${label}-browser-${os}.json`);
  writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`\n${file}\n`);
  console.log('action | median | p95 | failed');
  for (const r of out.rows) console.log(`${r.action} | ${r.median} ms | ${r.p95} ms | ${r.failed}/${r.n}`);
  if (out.rows.some((r) => r.mode !== 'site' && r.failed)) process.exitCode = 1;
}

main().then(() => process.exit(process.exitCode ?? 0), (e) => { console.error(e); process.exit(1); });
