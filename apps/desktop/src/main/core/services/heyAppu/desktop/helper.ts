/**
 * Hey Appu's helper on Windows (and, with WS17, Linux): `HeyAppuHelper` over what the desktop offers there, where the
 * Mac has its Swift helper.
 *
 * - The standing tap is uiohook-napi's global hooks (`tap.ts` says what the input means). On Windows a window of a
 *   process running as administrator is out of the hooks' sight: while one is in front the tap reports itself blind
 *   (`elevated`) and every send is refused, so nothing runs that Esc couldn't stop.
 * - Frames: the display (or Private mode's app) captured a few times a second, password fields blacked out before
 *   encoding (`secure.ts`; on Windows from the UI Automation reader, `uia.ts`), held when that can't be done, then
 *   the change gate and pace (`screen.ts`). AppuBot's own windows stay out through their content protection.
 * - Element tables: Cua's walk of the window that gets the input (`table.ts`), read with a picture at full size so a
 *   point on the screen is a pixel of that window's picture.
 * - Sends: Cua's tools, in the background (Background) or for real (Drive). An element line acts on the row walked
 *   again right before (role, name and bounds unchanged). A send made before a stop never goes out.
 * - After each send the focused element is read and reported, tagged with the line that caused it.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import type { HeyAppuAppRef, HeyAppuElementTable, HeyAppuFrameMeta, HeyAppuPlatform, HeyAppuTolerance } from '@appubot/protocol';
import type { Clock, FocusReport, HelperEvent, HeyAppuHelper, SendRefusal, SendRequest, SendResult } from '../contracts';
import type { RunningApp, RunningApps } from '../private';
import { CuaCallError, type CuaCall, type DesktopDisplay, type DesktopHost } from './ports';
import { ChangeGate, FramePace, blackOut, contains, frameSize, keepOnly, lumaGrid, pixelsOf, privateCrop, type Bitmap, type FrameArea, type ScreenRect } from './screen';
import { HoldState, SecureFieldGuard, type FocusedField, type SecureScope } from './secure';
import { buildTable, recheck, sameRows, type DesktopRow, type WalkedNode } from './table';
import { TapArbiter, type Expected, type RawInput } from './tap';
import { UiaError, type UiaReader } from './uia';

/** What the helper reads through the UI Automation reader (a fake in tests). */
export type UiaLike = Pick<UiaReader, 'focus' | 'scan' | 'front' | 'process'>;

export interface DesktopHelperOptions {
  platform: Extract<HeyAppuPlatform, 'windows' | 'linux'>;
  host: DesktopHost;
  /** Cua's driver, once computer use has it running */
  cua: () => Promise<CuaCall | null>;
  /** Windows: the UI Automation reader */
  uia?: UiaLike;
  clock?: Clock;
  /** AppuBot's own processes: never a target, never the front app a scan covers */
  ownPids?: number[];
  /** how often the stream looks (ms; the pace decides what goes out) */
  tickMs?: number;
}

interface CuaWindow { pid: number; windowId: number; bounds: ScreenRect; z: number; title?: string; app?: string }
interface ReadTable { id: string; pid: number; windowId: number; rows: DesktopRow[]; truncated: boolean }

const MAX_EDGE = 1280;
const JPEG_QUALITY = 70;
const TABLES = 8;
/** how long a focus read may take before the frame is held (ms) */
const FOCUS_MS = 300;
const SCAN_MS = 1_500;
/** how often the window in front is read while the tap runs (ms) */
const FRONT_MS = 500;
/** typing goes in pieces of this many characters, with the stop checked between them */
const TYPE_CHUNK = 20;
/** a call Cua's UI Automation turned away untried (another call was in it): tried again this many times, this far apart */
const BUSY_TRIES = 4;
const BUSY_MS = 250;

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** A HeyAppu key as Cua names it here. */
export function cuaKey(key: string, platform: 'windows' | 'linux'): string {
  switch (key) {
    case 'return': return 'enter';
    case 'delete': return 'backspace';
    case 'forwarddelete': return 'delete';
    case 'cmd': return platform === 'windows' ? 'win' : 'super';
    default: return key;
  }
}

const MODS = new Set(['cmd', 'ctrl', 'alt', 'shift', 'fn']);

const isSecureRole = (role: unknown): boolean => typeof role === 'string' && /^password[ _]?text$/i.test(role.trim());

/** Linux: when a process started (ms since 1970), from /proc (its start in clock ticks after boot). */
export function linuxStarted(pid: number, read: (path: string) => string = (p) => readFileSync(p, 'utf8'), ticks = 100): number | undefined {
  try {
    const stat = read(`/proc/${Math.trunc(pid)}/stat`);
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const start = Number(after[19]);
    const boot = Number(/^btime (\d+)$/m.exec(read('/proc/stat'))?.[1]);
    return Number.isFinite(start) && Number.isFinite(boot) ? boot * 1000 + Math.round((start * 1000) / ticks) : undefined;
  } catch {
    return undefined;
  }
}

/** Cua's UI Automation was busy with another call, and says it sent nothing */
const untried = (e: unknown): boolean => e instanceof CuaCallError && e.code === 'background_unavailable' && /\bbusy\b/.test(e.message) && /No fallback input was sent/.test(e.message);

export class DesktopHeyAppuHelper implements HeyAppuHelper, RunningApps {
  private readonly clock: Clock;
  private readonly platform: 'windows' | 'linux';
  private readonly host: DesktopHost;
  private readonly own: Set<number>;
  private readonly listeners = new Set<(e: HelperEvent) => void>();
  private readonly arbiter = new TapArbiter();
  private readonly guard: SecureFieldGuard;
  private readonly hold = new HoldState();
  private readonly gate = new ChangeGate();
  private readonly pace = new FramePace();
  private unhook?: () => void;
  private tapOn = false;
  private blind?: 'elevated' | 'no-global-input';
  private busy = false;
  private stoppedGen = 0;
  private stream?: { display?: number; private?: HeyAppuAppRef; timer?: ReturnType<typeof setTimeout>; stopped: boolean };
  private frontTimer?: ReturnType<typeof setInterval>;
  private seq = 0;
  private readonly metas: HeyAppuFrameMeta[] = [];
  private readonly tables: ReadTable[] = [];
  /** where each window's full-size picture starts on the screen (system pixels), from its newest walk */
  private readonly origins = new Map<number, { x: number; y: number }>();
  /** the last Cua call made, so the next waits for it */
  private cuaQueue: Promise<unknown> = Promise.resolve();
  private tableSeq = 0;
  /** the newest password bounds (points) per process, for the tables */
  private readonly secureOf = new Map<number, ScreenRect[]>();
  /** the window that gets the input: the newest one in front that isn't AppuBot's */
  private front?: { pid: number; hwnd?: number; elevated: boolean };

  constructor(private readonly opts: DesktopHelperOptions) {
    this.platform = opts.platform;
    this.host = opts.host;
    this.clock = opts.clock ?? { now: () => Date.now() };
    this.own = new Set(opts.ownPids ?? [process.pid]);
    this.guard = new SecureFieldGuard({
      focused: (scope) => this.focusedField(scope),
      scan: async (pid) => {
        const rects = await this.scanFields(pid);
        this.secureOf.set(pid, rects);
        return { rects };
      },
    }, () => this.clock.now(), { focusLimitMs: FOCUS_MS, scanLimitMs: SCAN_MS });
  }

  /* ---------- events ---------- */

  on(listener: (event: HelperEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: HelperEvent): void {
    for (const l of this.listeners) {
      try { l(e); } catch { /* a listener's own failure */ }
    }
  }

  /* ---------- the tap ---------- */

  async startTap(tolerance: HeyAppuTolerance): Promise<void> {
    this.arbiter.use(tolerance);
    if (this.unhook) return;
    const can = await this.host.hooks.available();
    if (!can.ok) {
      this.setTap(false, 'no-global-input');
      return;
    }
    this.unhook = await this.host.hooks.start((e) => this.input(e));
    this.setTap(true);
    if (this.platform === 'windows' && this.opts.uia) {
      this.frontTimer = setInterval(() => { void this.readFront(); }, FRONT_MS);
      await this.readFront();
    }
  }

  async stopTap(): Promise<void> {
    this.busy = false;
    if (this.frontTimer) clearInterval(this.frontTimer);
    this.frontTimer = undefined;
    const off = this.unhook;
    this.unhook = undefined;
    off?.();
    if (this.tapOn) this.setTap(false);
  }

  private setTap(on: boolean, reason?: 'elevated' | 'no-global-input'): void {
    const blind = on ? undefined : reason;
    if (this.tapOn === on && this.blind === blind) return;
    this.tapOn = on;
    this.blind = blind;
    this.emit({ kind: 'tap', on, ...(reason && !on ? { reason } : {}) });
  }

  private input(e: RawInput): void {
    const d = this.arbiter.observe(e, this.busy);
    if (d.kind === 'escape') this.emit({ kind: 'escape', count: d.count, at: this.clock.now() });
    else if (d.kind === 'takeover') this.emit({ kind: 'takeover', input: d.input, at: this.clock.now() });
  }

  /**
   * The window in front that isn't AppuBot's. Windows: from the reader, and an administrator's window there blinds
   * the tap until it's gone. Linux: the top of Cua's window list.
   */
  private async readFront(): Promise<void> {
    if (this.platform === 'linux') {
      const top = (await this.windows().catch(() => [])).find((w) => !this.own.has(w.pid));
      if (top) this.front = { pid: top.pid, hwnd: top.windowId, elevated: false };
      return;
    }
    const uia = this.opts.uia;
    if (!uia || !this.unhook) return;
    const f = await uia.front(FOCUS_MS).catch(() => undefined);
    if (!f) return;
    if (!this.own.has(f.pid)) this.front = { pid: f.pid, hwnd: f.hwnd, elevated: f.elevated };
    if (!this.unhook) return;
    if (f.elevated) this.setTap(false, 'elevated');
    else this.setTap(true);
  }

  /* ---------- the frame stream ---------- */

  async startStream(target: { displayId?: number; private?: HeyAppuAppRef; seeAppu: boolean }): Promise<void> {
    const same = this.stream && !this.stream.stopped && this.stream.display === target.displayId && this.stream.private?.pid === target.private?.pid;
    if (same) return;
    await this.stopStream();
    const pointer = this.host.screen.pointer();
    const display = target.displayId ?? this.host.screen.displays().find((d) => contains(d.bounds, pointer))?.id;
    this.stream = { ...(display !== undefined ? { display } : {}), ...(target.private ? { private: target.private } : {}), stopped: false };
    this.gate.reset();
    this.pace.reset();
    this.guard.reset();
    this.metas.length = 0;
    await this.readFront();
    const s = this.stream;
    const loop = async (): Promise<void> => {
      if (s.stopped) return;
      const started = this.clock.now();
      try { await this.tick(s); } catch { /* the next tick tries again */ }
      if (s.stopped) return;
      s.timer = setTimeout(() => { void loop(); }, Math.max(20, (this.opts.tickMs ?? 250) - (this.clock.now() - started)));
    };
    void loop();
  }

  async stopStream(): Promise<void> {
    const s = this.stream;
    this.stream = undefined;
    if (!s) return;
    s.stopped = true;
    if (s.timer) clearTimeout(s.timer);
  }

  private display(s: { display?: number }): DesktopDisplay | undefined {
    const all = this.host.screen.displays();
    return all.find((d) => d.id === s.display) ?? all[0];
  }

  /** One look at the screen: a frame out, a hold, or nothing new. */
  async tick(s: { display?: number; private?: HeyAppuAppRef; stopped: boolean }): Promise<void> {
    const display = this.display(s);
    if (!display) return;
    let area: ScreenRect = display.bounds;
    let keep: ScreenRect[] | undefined;
    if (s.private) {
      const windows = (await this.windows()).filter((w) => w.pid === s.private!.pid).map((w) => this.host.screen.toPoints(w.bounds));
      const crop = privateCrop(windows, display.bounds);
      if (!crop) { this.held('no-window'); return; }
      area = crop;
      keep = windows;
    }
    if (this.platform === 'linux' && !s.private) await this.readFront();
    const scope: SecureScope = s.private ? { kind: 'app', pid: s.private.pid } : { kind: 'screen', ...(this.front ? { front: this.front.pid } : {}) };
    const verdict = await this.guard.verdict(scope);
    if ('hold' in verdict) { this.held(verdict.hold); return; }
    const full = frameSize(display.bounds.width, display.bounds.height, display.scaleFactor, MAX_EDGE);
    const captured = this.clock.now();
    const shot = await this.host.screen.capture(display.id, full);
    if (!shot || s.stopped) return;
    let bitmap: Bitmap = shot;
    const fullArea: FrameArea = { ...pick(display.bounds), pixelsWide: shot.width, pixelsHigh: shot.height };
    if (s.private) {
      const px = pixelsOf(fullArea, area);
      if (!px) { this.held('no-window'); return; }
      bitmap = cut(shot, px);
    }
    const frameArea: FrameArea = s.private
      ? { x: area.x, y: area.y, width: (bitmap.width * display.bounds.width) / shot.width, height: (bitmap.height * display.bounds.height) / shot.height, pixelsWide: bitmap.width, pixelsHigh: bitmap.height }
      : fullArea;
    if (keep) keepOnly(bitmap, keep.map((w) => pixelsOf(frameArea, w)).filter((r): r is NonNullable<typeof r> => !!r));
    const secure = verdict.mask.map((r) => pixelsOf(frameArea, r, 2)).filter((r): r is NonNullable<typeof r> => !!r).slice(0, 64);
    blackOut(bitmap, secure);
    const changed = this.gate.feed(lumaGrid(bitmap), bitmap.width, bitmap.height);
    const now = this.clock.now();
    const go = this.pace.decide(!!changed, now);
    if (go === 'no') return;
    if (this.hold.sent()) this.emit({ kind: 'released', at: now });
    this.pace.sent(now);
    const jpeg = this.host.screen.encode(bitmap, JPEG_QUALITY);
    const meta: HeyAppuFrameMeta = {
      seq: ++this.seq,
      width: bitmap.width,
      height: bitmap.height,
      capturedAt: captured,
      displayId: display.id,
      origin: { x: frameArea.x, y: frameArea.y },
      scale: frameArea.width / bitmap.width,
      ...(changed ? { changedRect: changed } : {}),
      windows: keep ? keep.length : 0,
      ...(secure.length ? { masked: secure.length, secure } : {}),
      ...(s.private ? { private: true } : {}),
    };
    this.metas.push(meta);
    if (this.metas.length > TABLES) this.metas.shift();
    this.emit({ kind: 'frame', frame: { meta, jpeg } });
  }

  private held(reason: Parameters<HoldState['hold']>[0]): void {
    const change = this.hold.hold(reason, this.clock.now());
    if (change) this.emit({ kind: 'held', reason: change.reason, since: change.since });
  }

  /* ---------- password fields ---------- */

  private async focusedField(scope: SecureScope): Promise<FocusedField> {
    // X11: the keyboard is in the window in front, whose app's password fields the scan finds; with no front known, hold
    if (this.platform === 'linux') return scope.kind === 'app' || scope.front !== undefined ? { kind: 'none' } : { kind: 'unknown' };
    const uia = this.opts.uia;
    if (!uia) return { kind: 'no-access' };
    try {
      const f = await uia.focus(FOCUS_MS);
      if (scope.kind === 'app' && f.pid !== scope.pid) return { kind: 'none' };
      if (!f.secure) return { kind: 'none' };
      return f.rect ? { kind: 'secure', rect: this.host.screen.toPoints(f.rect) } : { kind: 'no-bounds' };
    } catch (e) {
      if (e instanceof UiaError) {
        if (e.code === 'none') return { kind: 'none' };
        if (e.code === 'timeout') return { kind: 'hung' };
        if (e.code === 'no-reader') return { kind: 'no-access' };
      }
      return { kind: 'unknown' };
    }
  }

  private async scanFields(pid: number): Promise<ScreenRect[]> {
    if (this.platform === 'linux') return this.atspiFields(pid);
    const uia = this.opts.uia;
    if (!uia) throw new Error('no reader of password fields here');
    return (await uia.scan(pid, SCAN_MS)).map((r) => this.host.screen.toPoints(r));
  }

  /** Linux: the password fields (AT-SPI's own role for them) in every window the app shows, from Cua's walk. */
  private async atspiFields(pid: number): Promise<ScreenRect[]> {
    const call = await this.cua();
    const out: ScreenRect[] = [];
    for (const w of (await this.windows()).filter((x) => x.pid === pid)) {
      const r = await call('get_window_state', { pid, window_id: w.windowId, full_output: true, max_elements: 3_000, include_screenshot: false });
      if (!Array.isArray(r.structured?.elements)) throw new Error('the window could not be read');
      if (r.structured.truncated === true) throw new Error('the window was not read to the end');
      for (const e of r.structured.elements) {
        const o = obj(e);
        const f = obj(o?.frame);
        if (!o || !isSecureRole(o.role)) continue;
        const x = num(f?.x), y = num(f?.y), width = num(f?.w), height = num(f?.h);
        if (x === undefined || y === undefined || !width || !height) throw new Error('a password field has no bounds');
        out.push(this.host.screen.toPoints({ x, y, width, height }));
      }
    }
    return out;
  }

  /** When a process started (ms since 1970): Windows from the reader, Linux from /proc. */
  private async startedAt(pid: number): Promise<number | undefined> {
    if (this.platform === 'linux') return linuxStarted(pid);
    return (await this.opts.uia?.process(pid, FOCUS_MS).catch(() => undefined))?.started;
  }

  /* ---------- windows and tables ---------- */

  /** Cua's call, tried again when it was turned away before anything was sent. */
  private async cuaOnce(): Promise<CuaCall> {
    const call = await this.opts.cua();
    if (!call) throw new Error('computer use is not running');
    return async (name, args) => {
      for (let i = 1; ; i++) {
        try {
          return await call(name, args);
        } catch (e) {
          if (i >= BUSY_TRIES || !untried(e)) throw e;
          await new Promise((r) => setTimeout(r, BUSY_MS));
        }
      }
    };
  }

  /**
   * Cua, one call at a time: on Windows its UI Automation takes one call at once and turns the rest away as busy
   * (the stream's window list would turn away a send).
   */
  private async cua(): Promise<CuaCall> {
    const once = await this.cuaOnce();
    return (name, args) => this.queued(() => once(name, args));
  }

  /** Cua held for calls nothing may come between: a walk's tokens go stale at the window's next walk. */
  private async cuaHeld<T>(fn: (call: CuaCall) => Promise<T>): Promise<T> {
    const once = await this.cuaOnce();
    return this.queued(() => fn(once));
  }

  private queued<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.cuaQueue.then(fn);
    this.cuaQueue = run.catch(() => undefined);
    return run;
  }

  private async windows(): Promise<CuaWindow[]> {
    const r = await (await this.cua())('list_windows', { on_screen_only: true });
    const list = Array.isArray(r.structured?.windows) ? r.structured.windows : [];
    const out: CuaWindow[] = [];
    for (const w of list) {
      const o = obj(w);
      const b = obj(o?.bounds);
      const pid = num(o?.pid), windowId = num(o?.window_id);
      const x = num(b?.x), y = num(b?.y), width = num(b?.width), height = num(b?.height);
      if (pid === undefined || windowId === undefined || x === undefined || y === undefined || !width || !height || width < 8 || height < 8) continue;
      if (o?.is_on_screen === false) continue;
      out.push({ pid, windowId, bounds: { x, y, width, height }, z: num(o?.z_index) ?? 0, ...(typeof o?.title === 'string' ? { title: o.title } : {}), ...(typeof o?.app_name === 'string' ? { app: o.app_name } : {}) });
    }
    return out.sort((a, b) => b.z - a.z);
  }

  /** The window of an app that gets the input: its top one on screen. */
  private async windowOf(pid: number): Promise<CuaWindow | undefined> {
    const all = await this.windows();
    if (this.front?.pid === pid && this.front.hwnd !== undefined) {
      const hit = all.find((w) => w.windowId === this.front!.hwnd);
      if (hit) return hit;
    }
    return all.find((w) => w.pid === pid);
  }

  private async frontApp(): Promise<HeyAppuAppRef | undefined> {
    await this.readFront();
    const pid = this.front?.pid ?? (await this.windows()).find((w) => !this.own.has(w.pid))?.pid;
    if (pid === undefined) return undefined;
    const w = await this.windowOf(pid);
    const started = await this.startedAt(pid);
    return { pid, name: (w?.app ?? w?.title ?? '').slice(0, 120), ...(started ? { startedAt: started } : {}) };
  }

  /** One walk of a window, with a picture at full size (it sets the pixel space Cua aims pointer lines in). */
  private async walk(win: CuaWindow, area: FrameArea, held?: CuaCall): Promise<{ rows: DesktopRow[]; truncated: boolean }> {
    const r = await (held ?? await this.cua())('get_window_state', {
      pid: win.pid, window_id: win.windowId, full_output: true, max_elements: 3_000, max_image_dimension: 0,
    });
    const elements = Array.isArray(r.structured?.elements) ? r.structured.elements : [];
    let origin: { x: number; y: number } | undefined;
    const nodes: WalkedNode[] = [];
    for (const e of elements) {
      const o = obj(e);
      if (!o) continue;
      const f = obj(o.frame), sf = obj(o.screenshot_frame);
      const fx = num(f?.x), fy = num(f?.y), fw = num(f?.w), fh = num(f?.h);
      if (!origin && fx !== undefined && fy !== undefined && num(sf?.x) !== undefined && num(sf?.y) !== undefined) origin = { x: fx - num(sf!.x)!, y: fy - num(sf!.y)! };
      nodes.push({
        ...(num(o.element_index) !== undefined ? { index: num(o.element_index) } : {}),
        ...(typeof o.element_token === 'string' ? { token: o.element_token } : {}),
        ...(typeof o.role === 'string' ? { role: o.role } : {}),
        ...(typeof o.label === 'string' ? { label: o.label } : {}),
        ...(o.value !== undefined ? { value: o.value } : {}),
        ...(typeof o.enabled === 'boolean' ? { enabled: o.enabled } : {}),
        ...(num(o.parent_index) !== undefined ? { parent: num(o.parent_index) } : {}),
        ...(Array.isArray(o.actions) ? { actions: o.actions.filter((a): a is string => typeof a === 'string') } : {}),
        ...(o.in_web_content === true ? { web: true } : {}),
        ...(fx !== undefined && fy !== undefined && fw !== undefined && fh !== undefined ? { rect: this.host.screen.toPoints({ x: fx, y: fy, width: fw, height: fh }) } : {}),
      });
    }
    this.origins.set(win.windowId, origin ?? { x: win.bounds.x, y: win.bounds.y });
    if (this.origins.size > 32) this.origins.delete(this.origins.keys().next().value!);
    const secure = this.secureOf.get(win.pid) ?? [];
    const table = buildTable({ nodes, platform: this.platform, area, secure });
    return { rows: table.rows, truncated: table.truncated || r.structured?.truncated === true };
  }

  private areaOf(meta: HeyAppuFrameMeta): FrameArea {
    return { x: meta.origin.x, y: meta.origin.y, width: meta.width * meta.scale, height: meta.height * meta.scale, pixelsWide: meta.width, pixelsHigh: meta.height };
  }

  async elements(app: HeyAppuAppRef | undefined, frameSeq: number, previous?: HeyAppuElementTable): Promise<HeyAppuElementTable> {
    const meta = this.metas.find((m) => m.seq === frameSeq) ?? this.metas[this.metas.length - 1];
    if (!meta) throw new Error('no frame to read a table for');
    const shared = this.stream?.private;
    if (shared && app && app.pid !== shared.pid) throw new Error('Private mode reads only the shared app');
    const target = shared ?? app ?? await this.frontApp();
    if (!target) throw new Error('no app to read');
    const win = await this.windowOf(target.pid);
    if (!win) throw new Error('that app shows no window');
    const read = await this.walk(win, this.areaOf(meta));
    const before = this.tables[this.tables.length - 1];
    const id = `w${++this.tableSeq}`;
    this.tables.push({ id, pid: win.pid, windowId: win.windowId, rows: read.rows, truncated: read.truncated });
    if (this.tables.length > TABLES) this.tables.shift();
    const unchanged = !!previous && previous.app.pid === target.pid && before?.pid === win.pid && before.truncated === read.truncated && sameRows(before.rows, read.rows);
    return {
      id, frameSeq, app: target, rows: read.rows.map((r) => r.row),
      ...(read.truncated ? { truncated: true } : {}),
      ...(unchanged ? { unchanged: true } : {}),
    };
  }

  /* ---------- sending ---------- */

  async send(request: SendRequest): Promise<SendResult> {
    const refused = (why: SendRefusal): SendResult => ({ ok: false, route: 'none', refused: why, at: this.clock.now() });
    if (request.mode !== 'background' && request.mode !== 'drive') return refused('unsupported');
    if (request.gen < this.stoppedGen) return refused('stopped');
    // nothing goes out that Esc couldn't stop
    if (!this.tapOn) return refused('unsupported');
    const shared = this.stream?.private;
    if (shared && request.app && request.app.pid !== shared.pid) return refused('off-target');
    const line = request.cmd.line;
    if (line.verb === 'open') return shared ? refused('off-target') : this.open(line.target, request);
    const app = shared ?? request.app ?? await this.frontApp();
    if (!app || this.own.has(app.pid)) return refused('no-target');
    if (this.platform === 'windows' && (await this.opts.uia?.process(app.pid, FOCUS_MS).catch(() => undefined))?.elevated) return refused('unsupported');
    const win = await this.windowOf(app.pid);
    if (!win) return refused('no-target');
    const drive = request.mode === 'drive';
    if (drive && shared) {
      const blocked = await this.privateBlocks(request, shared.pid);
      if (blocked) return refused(blocked);
    }
    this.busy = true;
    const expect = drive ? this.arbiter.expect(this.expected(request)) : undefined;
    try {
      const out = await this.deliver(request, win, drive);
      if (out.ok) void this.reportFocus(request.cmd.id);
      return out;
    } catch (e) {
      if (e instanceof CuaCallError && e.code === 'background_unavailable') return refused('background-focus');
      if (e instanceof CuaCallError && (e.code === 'stale_element_token' || /stale/i.test(e.message))) return refused('stale-element');
      throw e;
    } finally {
      if (expect) this.arbiter.settled(expect, Date.now());
    }
  }

  /** What a Drive line posts, so the tap doesn't take it for the person's input. */
  private expected(request: SendRequest): Expected {
    const line = request.cmd.line;
    const pointer = this.host.screen.pointer();
    const points = [pointer, ...(request.at ? [request.at] : []), ...(request.to ? [request.to] : [])];
    const keys = line.verb === 'type' || line.verb === 'elType' || line.verb === 'press';
    const escape = line.verb === 'press' && line.keys.includes('escape');
    const pointing = line.verb === 'click' || line.verb === 'double' || line.verb === 'drag' || line.verb === 'scroll' || line.verb === 'elPress' || line.verb === 'elFocus';
    return {
      keys, escape, points: pointing ? points : [], ...(line.verb === 'drag' && request.at && request.to ? { path: [request.at, request.to] } : {}),
      until: Date.now() + 60_000,
    };
  }

  /** Private Drive: a pointer line must land on the shared app's window, and keys go only while it is in front. */
  private async privateBlocks(request: SendRequest, pid: number): Promise<SendRefusal | undefined> {
    const all = await this.windows();
    const top = (p: { x: number; y: number }) => all.find((w) => contains(this.host.screen.toPoints(w.bounds), p));
    for (const p of [request.at, request.to]) if (p && top(p)?.pid !== pid) return 'off-target';
    const v = request.cmd.line.verb;
    if ((v === 'type' || v === 'press') && all[0]?.pid !== pid) return 'background-focus';
    return undefined;
  }

  /** the table a line was written against: the newest one read */
  private table(): ReadTable | undefined {
    return this.tables[this.tables.length - 1];
  }

  /** The window walked again right before acting on a row of it: the row as it is now, or why it isn't the one shown. */
  private async fresh(win: CuaWindow, request: SendRequest, held: CuaCall): Promise<{ row: DesktopRow } | { refused: SendRefusal }> {
    const line = request.cmd.line;
    if (line.verb !== 'elPress' && line.verb !== 'elType' && line.verb !== 'elFocus') return { refused: 'unsupported' };
    const shown = this.table();
    const was = shown?.rows.find((r) => r.row.n === line.el);
    if (!shown || !was || shown.pid !== win.pid || (request.element && request.element.n !== line.el)) return { refused: 'stale-element' };
    const meta = this.metas[this.metas.length - 1];
    if (!meta) return { refused: 'stale-element' };
    const now = await this.walk(win, this.areaOf(meta), held);
    const again = recheck(was, now.rows);
    if ('changed' in again) return { refused: 'stale-element' };
    if (!again.row.row.enabled) return { refused: 'disabled' };
    return again;
  }

  /** A point on the screen as a pixel of the window's full-size picture (Cua's window space). */
  private async windowPx(win: CuaWindow, p: { x: number; y: number }): Promise<{ x: number; y: number }> {
    if (!this.origins.has(win.windowId)) {
      const meta = this.metas[this.metas.length - 1];
      if (meta) await this.walk(win, this.areaOf(meta));
    }
    const px = this.host.screen.toPixels(p);
    const o = this.origins.get(win.windowId) ?? { x: win.bounds.x, y: win.bounds.y };
    return { x: Math.round(px.x - o.x), y: Math.round(px.y - o.y) };
  }

  private async deliver(request: SendRequest, win: CuaWindow, drive: boolean): Promise<SendResult> {
    const call = await this.cua();
    const line = request.cmd.line;
    const mode = drive ? 'foreground' : 'background';
    const at = { pid: win.pid, window_id: win.windowId, delivery_mode: mode };
    const ok = (route: SendResult['route']): SendResult => ({ ok: true, route, at: this.clock.now() });
    const refused = (why: SendRefusal): SendResult => ({ ok: false, route: 'none', refused: why, at: this.clock.now() });
    const live = (): boolean => request.gen >= this.stoppedGen;
    const route = drive ? 'real' : 'posted';
    switch (line.verb) {
      case 'click':
      case 'double': {
        if (!request.at) return refused('unsupported');
        const px = await this.windowPx(win, request.at);
        if (!live()) return refused('stopped');
        const button = line.verb === 'click' ? line.button : 'left';
        const count = line.verb === 'click' ? line.count : 2;
        await call('click', { ...px, ...at, ...(button !== 'left' ? { button } : {}), ...(count > 1 ? { count } : {}) });
        return ok(route);
      }
      case 'drag': {
        if (!request.at || !request.to) return refused('unsupported');
        const from = await this.windowPx(win, request.at), to = await this.windowPx(win, request.to);
        if (!live()) return refused('stopped');
        await call('drag', { from_x: from.x, from_y: from.y, to_x: to.x, to_y: to.y, ...at });
        return ok(route);
      }
      case 'scroll': {
        if (!request.at) return refused('unsupported');
        const px = await this.windowPx(win, request.at);
        for (const [n, dir] of [[line.dy, line.dy > 0 ? 'down' : 'up'], [line.dx, line.dx > 0 ? 'right' : 'left']] as const) {
          let left = Math.min(Math.abs(n), 400);
          while (left > 0) {
            if (!live()) return refused('stopped');
            const amount = Math.min(left, 50);
            await call('scroll', { ...px, ...at, direction: dir, amount, by: 'line' });
            left -= amount;
          }
        }
        return ok(route);
      }
      case 'type': {
        if (request.axOnly) {
          return this.cuaHeld(async (held) => {
            const field = await this.focusedRow(win, request, held);
            if (!field || field.row.value) return refused('unsupported');
            if (!live()) return refused('stopped');
            await held('type_text', { text: line.text, element_token: field.token });
            return ok('ax');
          });
        }
        for (const chunk of chunks(line.text, TYPE_CHUNK)) {
          if (!live()) return refused('stopped');
          await call('type_text', { text: chunk, ...at, ...(this.platform === 'windows' ? { delay_ms: 5 } : {}) });
        }
        return ok(route);
      }
      case 'press': {
        const mods = line.keys.filter((k) => MODS.has(k)).map((k) => cuaKey(k, this.platform));
        const keys = line.keys.filter((k) => !MODS.has(k));
        if (keys.length !== 1) return refused('unsupported');
        if (!live()) return refused('stopped');
        await call('press_key', { key: cuaKey(keys[0]!, this.platform), ...(mods.length ? { modifiers: mods } : {}), ...at });
        return ok(route);
      }
      case 'elPress':
      case 'elFocus':
      case 'elType':
        return this.cuaHeld(async (held) => {
          const got = await this.fresh(win, request, held);
          if ('refused' in got) return refused(got.refused);
          if (!live()) return refused('stopped');
          if (line.verb === 'elType') await held('type_text', { text: line.text, element_token: got.row.token, ...(drive ? { delivery_mode: 'foreground' } : {}) });
          else await held('click', { element_token: got.row.token, ...(drive ? { delivery_mode: 'foreground' } : {}) });
          return ok(drive ? 'real' : 'ax');
        });
      default:
        return refused('unsupported');
    }
  }

  /** The row of the focused text field in the window, from the reader's focus and a fresh walk. */
  private async focusedRow(win: CuaWindow, request: SendRequest, held: CuaCall): Promise<DesktopRow | undefined> {
    const uia = this.opts.uia;
    if (!uia) return undefined;
    const f = await uia.focus(FOCUS_MS).catch(() => undefined);
    if (!f || f.secure || f.pid !== win.pid || !f.rect) return undefined;
    const meta = this.metas[this.metas.length - 1];
    if (!meta) return undefined;
    const rect = this.host.screen.toPoints(f.rect);
    const now = await this.walk(win, this.areaOf(meta), held);
    void request;
    return now.rows.find((r) => (r.row.role === 'textfield' || r.row.role === 'searchfield' || r.row.role === 'combobox')
      && Math.abs(r.rect.x - rect.x) <= 1.5 && Math.abs(r.rect.y - rect.y) <= 1.5 && Math.abs(r.rect.width - rect.width) <= 1.5 && Math.abs(r.rect.height - rect.height) <= 1.5);
  }

  /** `open`: a web or mail address, a folder or file path, or an app by name. Drive brings it forward. */
  private async open(target: string, request: SendRequest): Promise<SendResult> {
    const now = () => this.clock.now();
    if (request.gen < this.stoppedGen) return { ok: false, route: 'none', refused: 'stopped', at: now() };
    const web = /^(https?:|mailto:)/i.test(target);
    const path = /^([a-z]:[\\/]|[\\/~])/i.test(target);
    // Linux: Cua takes a folder or file as the name of what to open, its whole path
    const args: Record<string, unknown> = web ? { urls: [target] }
      : this.platform === 'linux' ? { name: path ? target.replace(/^~(?=\/|$)/, homedir()) : target }
      : path ? { path: target } : { name: target };
    try {
      await (await this.cua())('launch_app', args);
      return { ok: true, route: request.mode === 'drive' ? 'real' : 'posted', at: now() };
    } catch (e) {
      if (e instanceof CuaCallError) return { ok: false, route: 'none', refused: 'not-found', at: now() };
      throw e;
    }
  }

  /** After a line: the focused element, tagged with the line that caused it (the gate's focus floors read it). */
  private async reportFocus(cmdId: string): Promise<void> {
    const uia = this.opts.uia;
    if (!uia) return;
    const f = await uia.focus(FOCUS_MS).catch(() => undefined);
    if (!f) return;
    const started = (await uia.process(f.pid, FOCUS_MS).catch(() => undefined))?.started;
    const w = (await this.windows().catch(() => [])).find((x) => x.pid === f.pid);
    const report: FocusReport = {
      cmdId, at: this.clock.now(),
      app: { pid: f.pid, name: (w?.app ?? w?.title ?? '').slice(0, 120), ...(started ? { startedAt: started } : {}) },
      role: f.role.slice(0, 48), name: f.secure ? '' : f.name.slice(0, 120), secure: f.secure,
      ...(f.dialog ? { dialog: f.dialog.slice(0, 300) } : {}),
    };
    this.emit({ kind: 'focus', report });
  }

  async release(gen: number): Promise<void> {
    this.busy = false;
    this.stoppedGen = Math.max(this.stoppedGen, gen);
  }

  async copyImage(jpeg: Uint8Array): Promise<void> {
    await this.host.screen.copyImage(jpeg);
  }

  /** Private mode's apps: each running app with its windows on screen now. */
  async runningApps(): Promise<RunningApp[]> {
    const call = await this.cua();
    const [apps, windows] = await Promise.all([call('list_apps', {}), this.windows()]);
    const shown = new Map<number, number>();
    for (const w of windows) shown.set(w.pid, (shown.get(w.pid) ?? 0) + 1);
    const out: RunningApp[] = [];
    for (const a of Array.isArray(apps.structured?.apps) ? apps.structured.apps : []) {
      const o = obj(a);
      const pid = num(o?.pid);
      if (!o || pid === undefined || pid <= 0 || o.running === false || this.own.has(pid)) continue;
      const started = await this.startedAt(pid);
      const name = typeof o.name === 'string' ? o.name : '';
      const id = typeof o.bundle_id === 'string' && o.bundle_id ? o.bundle_id : name;
      out.push({ pid, name: name.slice(0, 120), ...(id ? { bundleId: id.slice(0, 255) } : {}), ...(started ? { startedAt: started } : {}), windows: shown.get(pid) ?? 0 });
    }
    return out;
  }

  close(): void {
    void this.stopStream();
    void this.stopTap();
    this.listeners.clear();
  }
}

const pick = (r: ScreenRect) => ({ x: r.x, y: r.y, width: r.width, height: r.height });

/** A part of a bitmap, as its own bitmap. */
function cut(b: Bitmap, r: { x: number; y: number; w: number; h: number }): Bitmap {
  const data = new Uint8Array(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) data.set(b.data.subarray((r.y + y) * b.stride + r.x * 4, (r.y + y) * b.stride + (r.x + r.w) * 4), y * r.w * 4);
  return { width: r.w, height: r.h, stride: r.w * 4, data };
}

/** Text in pieces of at most `n` characters (whole code points), so a stop lands between pieces. */
export function chunks(text: string, n: number): string[] {
  const all = Array.from(text);
  const out: string[] = [];
  for (let i = 0; i < all.length; i += n) out.push(all.slice(i, i + n).join(''));
  return out;
}
