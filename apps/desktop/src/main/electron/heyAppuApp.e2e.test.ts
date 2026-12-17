/**
 * Hey Appu in the built app on a real Mac (CI's "Hey Appu app on macOS" job sets HEYAPPU_APP_E2E=1; skipped
 * elsewhere): a scratch profile, the talk key pressed for real, a spoken request played into the mic (Chromium's fake
 * capture of a recording made with `say`), and the bench's fixture window to act on. It follows the island (its page,
 * through the DevTools protocol, and pictures of the top of the screen) and Hey Appu's state, and checks that the
 * request is heard, planned with a real model and acted on: first with nothing to plan with (the island asks for a
 * sign-in), then on Claude Code signed in (Automatic's slow path, no key), then on a saved Anthropic key (the fast
 * path). Both models are Haiku on HEYAPPU_E2E_ANTHROPIC_KEY; without it the job stops after the island. Pictures, the
 * island's words and the logs go to HEYAPPU_E2E_OUT.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import WebSocket from 'ws';
import { afterAll, describe, expect, it } from 'vitest';
import { GatewayClient } from '@appubot/client';
import { providerBase, type HeyAppuState } from '@appubot/protocol';

const run = process.platform === 'darwin' && process.env.HEYAPPU_APP_E2E === '1';
const APP_DIR = resolve(__dirname, '../../..');
const OUT = process.env.HEYAPPU_E2E_OUT ?? join(tmpdir(), 'heyappu-app-e2e');
const KEY = process.env.HEYAPPU_E2E_ANTHROPIC_KEY;
const FIXTURE = process.env.FIXTURE_BIN;
/** where the speech models are kept between runs */
const MODELS = process.env.HEYAPPU_E2E_MODELS;
const CDP_PORT = 9339;
/** the request, spoken: the search and its sending both asked for, so the model never stops at the typing */
const SAID = 'Search for weather and press Enter';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const stamp = () => `${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s`;
const notes: string[] = [];
const note = (line: string) => { const l = `${stamp()} ${line}`; notes.push(l); console.log(l); };

async function until<T>(what: string, get: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms: number, every = 250): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(every);
  }
}

/** One page over the DevTools protocol: evaluate in it. */
class Page {
  private seq = 0;
  private waiting = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  private constructor(private ws: WebSocket, readonly url: string, name: string) {
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, any> };
      if (m.id !== undefined) { this.waiting.get(m.id)?.(m); this.waiting.delete(m.id); return; }
      if (m.method === 'Runtime.consoleAPICalled') note(`[${name} ${m.params!.type}] ${(m.params!.args as { value?: unknown; description?: string }[]).map((a) => (typeof a.value === 'string' ? a.value : a.description ?? JSON.stringify(a.value))).join(' ').slice(0, 600)}`);
      else if (m.method === 'Runtime.exceptionThrown') note(`[${name} exception] ${String(m.params!.exceptionDetails?.exception?.description ?? m.params!.exceptionDetails?.text).slice(0, 800)}`);
    });
  }
  static async open(url: string, socket: string, name: string): Promise<Page> {
    const ws = new WebSocket(socket, { perMessageDeflate: false });
    await new Promise<void>((ok, fail) => { ws.once('open', () => ok()); ws.once('error', fail); });
    const page = new Page(ws, url, name);
    await page.send('Runtime.enable');
    return page;
  }
  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = ++this.seq;
    return new Promise((ok, fail) => {
      this.waiting.set(id, (m) => (m.error ? fail(new Error(m.error.message)) : ok(m.result)));
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }) as { result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  close(): void { this.ws.close(); }
}

async function pages(): Promise<{ url: string; webSocketDebuggerUrl: string; type: string }[]> {
  try { return await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json() as never; } catch { return []; }
}

/** A recording of `text` as 16 kHz mono WAV, with a second of quiet before and six after (it loops: one request a hold). */
function speech(text: string, dir: string): string {
  const aiff = join(dir, 'said.aiff');
  const raw = join(dir, 'said-raw.wav');
  execFileSync('say', ['-o', aiff, text]);
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, raw]);
  const wav = readFileSync(raw);
  let at = 12;
  let pcm: Buffer | undefined;
  while (at + 8 <= wav.length) {
    const id = wav.toString('ascii', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === 'data') { pcm = wav.subarray(at + 8, at + 8 + size); break; }
    at += 8 + size + (size % 2);
  }
  if (!pcm) throw new Error('no audio in the recording');
  const body = Buffer.concat([Buffer.alloc(32_000), pcm, Buffer.alloc(192_000)]);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + body.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(body.length, 40);
  const out = join(dir, 'said.wav');
  writeFileSync(out, Buffer.concat([head, body]));
  return out;
}

/** A picture of the top middle of the main screen, where the island is. */
function picture(name: string): void {
  try { execFileSync('screencapture', ['-x', join(OUT, `${name}.png`)]); } catch (e) { note(`no picture ${name}: ${String(e)}`); }
}

describe.runIf(run)('Hey Appu in the app on a real Mac', () => {
  let app: ChildProcess | undefined;
  let fixture: ChildProcess | undefined;
  let client: GatewayClient | undefined;
  const opened: Page[] = [];

  afterAll(() => {
    client?.close();
    for (const p of opened) p.close();
    app?.kill();
    fixture?.kill();
    writeFileSync(join(OUT, 'timeline.txt'), notes.join('\n') + '\n');
  });

  it('hears a spoken request on the talk key, shows it on the island, plans it with a real model and acts', async () => {
    mkdirSync(OUT, { recursive: true });
    const data = mkdtempSync(join(tmpdir(), 'heyappu-app-'));
    if (MODELS) { mkdirSync(MODELS, { recursive: true }); symlinkSync(MODELS, join(data, 'voice-models')); }
    const wav = speech(SAID, OUT);
    /** what the fixture saw happen to it */
    const acted: { ev: string; value?: string }[] = [];
    note(`speech: ${wav}`);

    if (FIXTURE) {
      fixture = spawn(FIXTURE, ['heyappu', '500', '300', '620', '460'], { stdio: ['pipe', 'pipe', 'inherit'] });
      createInterface({ input: fixture.stdout! }).on('line', (l) => {
        note(`fixture: ${l}`);
        try { acted.push(JSON.parse(l) as { ev: string; value?: string }); } catch { /* not an event */ }
      });
    }

    // Claude Code as a person has it, signed in: the CLI the runner installed, behind a stand-in for its sign-in (it
    // says signed in once `on` exists) whose turns go on the e2e key. Every `claude -p` line is logged.
    const realClaude = (() => { try { return execFileSync('which', ['claude']).toString().trim(); } catch { return ''; } })();
    const claudeAgent = KEY && realClaude ? { dir: join(data, 'claude-agent'), on: join(data, 'claude-agent', 'on'), log: join(data, 'claude-agent', 'runs.log') } : undefined;
    if (claudeAgent) {
      mkdirSync(claudeAgent.dir, { recursive: true });
      writeFileSync(join(claudeAgent.dir, 'key'), KEY!, { mode: 0o600 });
      writeFileSync(join(claudeAgent.dir, 'claude'), [
        '#!/bin/bash',
        `D=${JSON.stringify(claudeAgent.dir)}`,
        'if [ "$1" = auth ] && [ "$2" = status ]; then',
        '  if [ -f "$D/on" ]; then echo \'{"loggedIn":true,"authMethod":"claude.ai","email":"e2e@example.com","subscriptionType":"pro"}\'; exit 0; fi',
        '  echo \'{"loggedIn":false}\'; echo "Not logged in. Run claude login." >&2; exit 1',
        'fi',
        'if [ "$1" = -p ]; then',
        '  case "$*" in *"--tools  --strict-mcp-config"*) how=locked;; *) how=open;; esac',
        '  echo "-p --model $9 $how" >> "$D/runs.log"',
        `  ANTHROPIC_API_KEY="$(cat "$D/key")" exec ${JSON.stringify(realClaude)} "$@"`,
        'fi',
        `exec ${JSON.stringify(realClaude)} "$@"`,
        '',
      ].join('\n'), { mode: 0o755 });
      note(`claude: ${realClaude}, behind ${claudeAgent.dir}/claude`);
    }

    const electron = (await import('electron')).default as unknown as string;
    const log = createWriteStream(join(OUT, 'app-stdout.log'));
    app = spawn(electron, [
      APP_DIR, `--remote-debugging-port=${CDP_PORT}`, '--use-mock-keychain',
      // looped: the request comes round again within a few seconds of whenever the island opens the mic. The audio
      // service runs in the browser process, as its sandbox can't read the recording (the fake input is silent then)
      '--disable-features=AudioServiceSandbox,AudioServiceOutOfProcess',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`,
    ], { env: { ...process.env, ...(claudeAgent ? { CLAUDE_CODE_EXECUTABLE: join(claudeAgent.dir, 'claude') } : {}), APPUBOT_DATA_DIR: data, APPUBOT_BOTS_ROOT: join(data, 'bots'), ELECTRON_ENABLE_LOGGING: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    app.stdout!.pipe(log);
    app.stderr!.pipe(log);
    app.on('exit', (code, sig) => note(`app exited ${code ?? sig}`));

    const main = await until('the main window', async () => (await pages()).find((p) => p.type === 'page' && /^(file|http)/.test(p.url) && !p.url.includes('view=')), 60_000, 500);
    const mainPage = await Page.open(main.url, main.webSocketDebuggerUrl, 'main');
    opened.push(mainPage);
    note(`main window: ${main.url}`);
    const gw = await until('the gateway', () => mainPage.eval<{ url: string; token: string } | null>('window.appubot?.getGateway?.() ?? null').catch(() => null), 30_000, 500);
    client = new GatewayClient({ baseUrl: gw.url, token: gw.token, device: { id: 'heyappu-e2e', name: 'e2e', platform: 'cli' }, WebSocketImpl: WebSocket as never, callTimeoutMs: 30_000 });
    let connected = false;
    client.onState((s) => { connected = s === 'connected'; });
    client.connect();
    await until('the gateway connection', () => connected, 30_000);

    const states: HeyAppuState[] = [];
    client.on('heyAppu.state', (s) => {
      const last = states.at(-1);
      states.push(s);
      if (!last || last.status !== s.status || last.heard !== s.heard || last.result?.status !== s.result?.status || last.steps.length !== s.steps.length) {
        note(`state: ${s.status}${s.heard ? ` heard="${s.heard}"` : ''}${s.request ? ` request="${s.request.text}"` : ''}${s.steps.length ? ` steps=${s.steps.map((x) => `${x.label}:${x.state}`).join(' | ')}` : ''}${s.result ? ` result=${s.result.status} ${s.result.message ?? ''}` : ''}${s.fallback ? ` fallback=${s.fallback}` : ''}`);
      }
    });

    /** the real model's key, saved as a person would (after the check that nothing can plan without it) */
    const setKey = async (): Promise<void> => {
      if (!KEY) return;
      const agents = await client!.call('providers.list', {});
      const claude = agents.find((a) => providerBase(a.id) === 'claude-code');
      note(`claude agent: ${claude ? `${claude.id} installed=${claude.installed} enabled=${claude.enabled}` : 'none'}`);
      if (claude) {
        const set = await client!.call('providers.setKeys', { id: claude.id, methodId: 'anthropic-api-key', values: { ANTHROPIC_API_KEY: KEY } });
        note(`key set: ${JSON.stringify(set)}`);
      }
    };
    // seeAppu: AppuBot's windows are left out of screen pictures otherwise, the island too, and the pictures here are its proof
    // it stays off here: the person turns it on from the island below
    await client.call('settings.update', { heyAppu: { enabled: false, seeAppu: true, consent: [{ company: 'Anthropic', at: Date.now() }] } } as never);

    const status = await client.call('voice.status', {});
    note(`voice: ${JSON.stringify(status).slice(0, 400)}`);
    await client.call('settings.update', { voice: { sttModel: 'parakeet-tdt-0.6b-v3' } } as never);
    await client.call('voice.models.download', { id: 'parakeet-tdt-0.6b-v3' } as never).catch((e: unknown) => note(`download: ${String(e)}`));
    await until('the speech model', async () => {
      const m = (await client!.call('voice.status', {})).models.find((x) => x.id === 'parakeet-tdt-0.6b-v3');
      return m?.phase === 'ready';
    }, 600_000, 2000).catch((e) => note(String(e)));

    const glance = await until('the island page', async () => (await pages()).find((p) => p.url.includes('view=glance')), 30_000, 500);
    const island = await Page.open(glance.url, glance.webSocketDebuggerUrl, 'island');
    opened.push(island);
    note(`island: ${glance.url}`);

    // a new person finds Hey Appu on the island: the pointer on it opens the panel, Turn on, then the first run there
    const tap = (selector: string, text: RegExp) => island.eval<string>(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => ${text}.test(x.textContent ?? '')); if (!b) return 'none'; b.click(); return 'tapped'; })()`);
    await island.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 280, y: 12 });
    note(`turn on: ${await until('the Turn on row', async () => { const r = await tap('.ha-offer button', /turn on/i); return r === 'tapped' ? r : null; }, 15_000, 300)}`);
    await until('Hey Appu on', () => states.some((s) => s.enabled), 15_000, 200);
    note('hey appu on, from the island');
    const intro = await until('the first run', async () => { const t = await island.eval<string>(`document.querySelector('.ha-intro')?.innerText ?? ''`); return t.trim() ? t : null; }, 15_000, 300);
    note(`first run: "${intro.replace(/\s+/g, ' ')}"`);
    await sleep(1200);
    picture('0-first-run');
    note(`island page: ${await island.eval<string>(`JSON.stringify({ clip: getComputedStyle(document.querySelector('.glance-island')).clipPath, focus: document.hasFocus() })`).catch((e) => String(e))}`);
    note(`first run done: ${await tap('.ha-intro-try button', /done/i)}`);
    await island.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 280, y: 600 });
    await sleep(1500);

    note(`hey appu: ${JSON.stringify(await client.call('heyAppu.get', {}).catch((e: unknown) => String(e))).slice(0, 300)}`);
    const look = () => island.eval<string>(`JSON.stringify({ html: document.body.innerHTML.length, island: document.querySelector('.glance-island')?.getBoundingClientRect() ?? null, clip: document.querySelector('.glance-island') ? getComputedStyle(document.querySelector('.glance-island')).clipPath : null, visible: document.visibilityState, focus: document.hasFocus() })`).catch((e) => String(e));
    note(`island page: ${await look()}`);
    const keys = await until('the talk key', async () => {
      const k = await mainPage.eval<{ talk: string | null; talkRegistered: boolean } | null>('window.appubot.heyAppuKeys()');
      return k?.talk ? k : null;
    }, 20_000, 500);
    note(`keys: ${JSON.stringify(keys)}`);
    const parts = keys.talk!.split('+');
    const mods = parts.slice(0, -1).map((m) => ({ Control: 'control', Alt: 'option', Option: 'option', Command: 'command', Shift: 'shift' })[m]).filter(Boolean);

    // the free agent (OpenCode) installs itself on a new computer, and Automatic would plan on it; switched off here so
    // the first press finds nothing at all to plan with
    const freeAgent = await until('OpenCode installed', async () => (await client!.call('providers.list', {})).find((a) => a.id === 'opencode' && a.installed), 90_000, 1000).catch((e: unknown) => { note(String(e)); return undefined; });
    if (freeAgent) {
      await client.call('providers.upsert', { id: freeAgent.id, name: freeAgent.name, command: freeAgent.command, enabled: false }).then(() => note('opencode switched off'), (e: unknown) => note(`opencode: ${String(e)}`));
    }

    // nothing can plan yet (no key, no sign-in): a press says so on the island with its one tap, in pictures of the
    // screen too, and the tap starts the sign-in
    const check = await client.call('heyAppu.check', {});
    note(`can plan: ${JSON.stringify(check)}`);
    let signInLine: string | null = null;
    let signInStarted = false;
    if (!check.planner) {
      client.on('cloudAccount.updated', (v) => { if ((v as { signingIn?: boolean }).signingIn) signInStarted = true; });
      // the pointer rests on the island, its panel open, as the key is pressed
      const openBottom = async () => Number(/inset\(0px [\d.]+px ([\d.]+)px/.exec(await island.eval<string>(`getComputedStyle(document.querySelector('.glance-island')).clipPath`))?.[1] ?? 680);
      await until('the open panel', async () => {
        await island.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 280, y: 12 });
        return (await openBottom()) < 560;
      }, 10_000, 300).catch((e: unknown) => note(String(e)));
      await sleep(500);
      note(`panel open: ${await island.eval<string>(`getComputedStyle(document.querySelector('.glance-island')).clipPath`).catch((e) => String(e))}`);
      execFileSync('osascript', ['-e', `tell application "System Events" to key code 49 using {${mods.map((m) => `${m} down`).join(', ')}}`]);
      signInLine = await until('the sign-in line', async () => {
        const t = await island.eval<string>(`document.querySelector('.ha-session .ha-note')?.innerText ?? ''`);
        return /sign in/i.test(t) ? t.replace(/\s+/g, ' ') : null;
      }, 20_000, 200).catch((e: unknown) => { note(String(e)); return null; });
      note(`blocker: "${signInLine}"`);
      // how the island settles around the line: its clip, the session's height and opacity, the panel still leaving
      for (let i = 0; i < 6; i++) {
        await sleep(400);
        note(`island: ${await island.eval<string>(`JSON.stringify({ clip: getComputedStyle(document.querySelector('.glance-island')).clipPath, session: (() => { const s = document.querySelector('.ha-session'); return s ? { h: s.offsetHeight, opacity: getComputedStyle(s).opacity } : null; })(), panels: document.querySelectorAll('.glance-panel').length, focus: document.hasFocus(), visible: document.visibilityState })`).catch((e) => String(e))}`);
        if (i === 1 || i === 5) picture(`0-sign-in-${i}`);
      }
      note(`sign in: ${await tap('.ha-session .ha-note button', /sign in/i)}`);
      await until('the sign-in to start', () => signInStarted, 10_000, 200).then(() => note('sign-in started'), (e: unknown) => note(String(e)));
      await sleep(1500);
      picture('0-sign-in-tapped');
      await island.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 280, y: 600 });
      note(`close: ${await island.eval<string>(`(() => { const b = document.querySelector('.ha-stop'); if (!b) return 'none'; b.click(); return 'tapped'; })()`)}`);
      await sleep(1000);
    }

    // what the island's microphone gives, on its own, before the key: the loudest second of five (dBFS) and the device
    note(`mic probe: ${await island.eval<string>(`(async () => {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const ac = new AudioContext(); await ac.resume();
      const a = ac.createAnalyser(); a.fftSize = 2048; ac.createMediaStreamSource(s).connect(a);
      const buf = new Float32Array(a.fftSize); let loud = -Infinity;
      const end = Date.now() + 5000;
      while (Date.now() < end) { await new Promise((r) => setTimeout(r, 50)); a.getFloatTimeDomainData(buf); let sum = 0; for (const v of buf) sum += v * v; loud = Math.max(loud, 10 * Math.log10(sum / buf.length + 1e-12)); }
      const label = s.getAudioTracks()[0]?.label; s.getTracks().forEach((t) => t.stop()); const state = ac.state; await ac.close();
      return JSON.stringify({ loudestDb: Math.round(loud), label, state });
    })()`).catch((e) => String(e))}`);
    // the person's own app is in front as they press the key (the fixture window), and stays there
    const front = () => { try { return execFileSync('osascript', ['-e', 'tell application "System Events" to get name of first process whose frontmost is true']).toString().trim(); } catch (e) { return String(e).slice(0, 80); } };
    /**
     * One request: the fixture in front, the talk key held 7 s (its modifiers go down, Space is pressed, and they stay
     * down well past the request's end; their coming up ends the turn, not its quiet), Allow tapped on the island when a
     * step asks, and the run's end. Returns the run's states and what the fixture saw.
     */
    const talk = async (tag: string): Promise<{ states: HeyAppuState[]; acted: typeof acted }> => {
      const fromState = states.length;
      // the fixture's search box empty again, as the person would find it
      fixture?.stdin?.write('reset\n');
      await sleep(300);
      const fromActed = acted.length;
      if (fixture?.pid) {
        try { execFileSync('osascript', ['-e', `tell application "System Events" to set frontmost of (first process whose unix id is ${fixture.pid}) to true`]); } catch (e) { note(`could not bring the fixture forward: ${String(e).slice(0, 200)}`); }
      }
      await sleep(800);
      note(`[${tag}] in front: ${front()}`);
      picture(`${tag}-0-rest`);
      await sleep(1500);
      note(`[${tag}] holding ${keys.talk}`);
      execFileSync('osascript', ['-e', 'tell application "System Events"', '-e', `key down {${mods.join(', ')}}`, '-e', 'key code 49', '-e', 'end tell']);
      let up = false;
      const letGo = () => {
        if (up) return;
        up = true;
        try { execFileSync('osascript', ['-e', `tell application "System Events" to key up {${mods.join(', ')}}`]); } catch (e) { note(`key up: ${String(e).slice(0, 200)}`); }
      };
      const heldFor = until('listening', () => states.slice(fromState).some((s) => s.status === 'listening'), 20_000, 100)
        .then(() => sleep(7000))
        .then(() => { note(`[${tag}] letting go of ${keys.talk}`); letGo(); }, (e: unknown) => { note(String(e)); letGo(); });
      let shots = 0;
      const allowed = new Set<string>();
      const allow = setInterval(() => {
        const c = states.at(-1)?.confirm;
        if (!c || allowed.has(c.confirmId)) return;
        allowed.add(c.confirmId);
        void island.eval<string>(`(() => { const b = [...document.querySelectorAll('.ha-confirm button')].find((x) => /allow/i.test(x.textContent ?? '')); if (!b) return 'no Allow on the island'; b.click(); return 'tapped Allow'; })()`)
          .then((r) => note(`confirm "${c.summary}": ${r}`), (e: unknown) => note(`confirm: ${String(e)}`));
      }, 150);
      // a picture a second while it listens and works, whatever the words
      const pictures = setInterval(() => { if (shots < 12) picture(`${tag}-${++shots}-island`); }, 1000);
      const watch = setInterval(() => {
        void island.eval<string>('document.body.innerText').then((t) => {
          const w = t.replace(/\s+/g, ' ').trim();
          if (!words.has(w)) { words.add(w); note(`island: "${w}"`); }
        }).catch(() => undefined);
      }, 200);
      try {
        await heldFor;
        // the run's own result: a state after it started (thinking or working) that has one
        await until('a result', () => {
          const after = states.slice(fromState);
          const at = after.findIndex((s) => s.status === 'thinking' || s.status === 'working');
          return at >= 0 && after.slice(at).find((s) => s.result);
        }, 150_000, 500).catch((e) => note(String(e)));
      } finally {
        letGo();
        clearInterval(watch);
        clearInterval(pictures);
        clearInterval(allow);
      }
      note(`[${tag}] in front: ${front()}`);
      note(`island page: ${await look()}`);
      picture(`${tag}-9-end`);
      await sleep(500);
      return { states: states.slice(fromState), acted: acted.slice(fromActed) };
    };
    const words = new Set<string>();

    // first on the agent he already has, signed in: Claude Code (no key saved, no AppuBot plan), planning Slow
    let viaAgent: Awaited<ReturnType<typeof talk>> | undefined;
    let agentCheck: { planner: { label: string; company: string; slow?: boolean } | null } | undefined;
    if (claudeAgent) {
      writeFileSync(claudeAgent.on, '');
      const agents = await client.call('providers.refresh', { ids: ['claude-code'] }).catch((e: unknown) => { note(`refresh: ${String(e)}`); return []; });
      const claude = agents.find((a) => a.id === 'claude-code');
      note(`claude agent: ${claude ? `installed=${claude.installed} enabled=${claude.enabled} auth=${JSON.stringify(claude.auth ?? claude.authStatus)}` : 'none'}`);
      agentCheck = await client.call('heyAppu.check', {});
      note(`can plan: ${JSON.stringify(agentCheck)}`);
      viaAgent = await talk('agent');
      note(`claude -p runs: ${existsSync(claudeAgent.log) ? readFileSync(claudeAgent.log, 'utf8').trim().split('\n').length : 0}`);
    }
    // then on the person's own Anthropic key (Haiku), the fast path
    await setKey();
    const viaKey = await talk('key');

    const logs = join(data, 'logs');
    if (existsSync(logs)) for (const f of readdirSync(logs)) writeFileSync(join(OUT, `main-${f}`), readFileSync(join(logs, f)));

    expect(intro, 'the first run showed on the island').toMatch(/Hold|Say/);
    if (!check.planner) {
      expect(signInLine, 'the island said nothing can plan, with its sign-in').toMatch(/sign in/i);
      expect(signInStarted, 'the sign-in tap started the sign-in').toBe(true);
    }
    const statuses = states.map((s) => s.status);
    expect(statuses, notes.join('\n')).toContain('listening');
    // held 7 s, past the request's end and the quiet that would end an unwatched turn: only the keys coming up (main
    // asked) ended it
    expect(notes.some((n) => /talk keys up \{"how":"asked"/.test(n)), 'the keys coming up ended the turn').toBe(true);
    expect(notes.some((n) => /the turn is over/.test(n)), 'the quiet did not end a held turn').toBe(false);
    expect([...words].some((w) => w.length > 0), 'the island showed words').toBe(true);
    expect(states.some((s) => /weather/i.test(s.heard ?? s.request?.text ?? '')), 'the request was heard').toBe(true);
    if (!KEY) return;
    const acts = (run: { acted: typeof acted }, what: string) => {
      if (!FIXTURE) return;
      expect(run.acted.some((a) => a.ev === 'search' && /weather/i.test(a.value ?? '')), `${what}: the fixture’s search box got the words`).toBe(true);
      expect(run.acted.some((a) => a.ev === 'search_submit' && /weather/i.test(a.value ?? '')), `${what}: the search was sent`).toBe(true);
    };
    if (claudeAgent) {
      // with no key and no AppuBot plan, Automatic planned on the signed-in Claude Code, Slow, with no sign-in asked
      expect(agentCheck?.planner, 'Claude Code can plan').toMatchObject({ company: 'Anthropic', slow: true });
      expect(readFileSync(claudeAgent.log, 'utf8'), 'Claude Code planned, locked down').toMatch(/^-p --model \S+ locked$/m);
      expect(viaAgent!.states.some((s) => s.slow && s.screenTo === 'Anthropic'), 'the island said Slow').toBe(true);
      expect(viaAgent!.states.some((s) => s.result?.fix === 'sign-in'), 'no sign-in was asked').toBe(false);
      expect(viaAgent!.states.at(-1)?.result?.status, notes.join('\n')).toBe('done');
      acts(viaAgent!, 'on Claude Code');
    }
    expect(viaKey.states.at(-1)?.result?.status, notes.join('\n')).toBe('done');
    expect(viaKey.states.at(-1)?.slow, 'the key plans fast').toBeFalsy();
    acts(viaKey, 'on the key');
  }, 900_000);
});
