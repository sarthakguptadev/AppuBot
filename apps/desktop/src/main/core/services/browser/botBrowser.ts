/**
 * Every bot's own browser: a Chromium per bot, apart from the person's windows, with a profile of its own that keeps
 * the bot's sign-ins between tasks (`<data>/browsers/profiles/<bot id>`), driven over the DevTools protocol.
 *
 * - The bot's browser tools (`browser.act`) start it on their first step: open a page, read it as a snapshot whose
 *   elements carry references, click, type, fill a form, pick from a list, press keys, scroll, wait, switch tabs, take
 *   a picture, upload a file of the bot's folder. Downloads land in the bot's folder (`Downloads`). One bot's steps run
 *   one at a time (its threads share its browser).
 * - Live view: a device watching a bot's browser (`browser.watch`) gets its page's pictures as the page draws them
 *   (`browser.frame`) and its state (`browser.state`), only while it watches. Take control (`browser.control`) is for
 *   the person to sign in or solve a captcha: their input (`browser.input`) goes to the page, and the bot's steps wait
 *   until they hand it back (then the bot is told the page may have changed and gets a fresh snapshot instead).
 * - A site that refuses this browser at its sign-in (Google does with any browser driven like this) is noticed in the
 *   snapshot; the bot can move that task to the person's own browser through computer use (`handoff`), which posts a
 *   note in the chat.
 * - A browser unused for IDLE_MS (no step, nobody watching or in control) closes; its profile stays. At most
 *   MAX_OPEN run at once: the one used longest ago that nobody uses closes for a new one. A deleted bot's profile goes.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isPurchaseLabel, type BotBrowserSummary, type BrowserAction, type BrowserActResult, type BrowserTab, type BrowserView, type LiveInput } from '@appubot/protocol';
import type { CoreCtx } from '../../context';
import type { Watcher } from '../liveView';
import { errMsg, RpcError } from '../../util';
import { t } from '../../i18n';
import { Cdp } from './cdp';
import { browserCandidates, devtoolsUrl, downloadPlatform, ensureDownloaded, launchArgs, plainUserAgent, sandboxRefused } from './chromium';
import { keyEvent } from './keys';
import { renderSnapshot, signInBlocked, type AXNode } from './snapshot';

export const IDLE_MS = 15 * 60_000;
const SWEEP_MS = 60_000;
/** how long a bot's step waits for the person to hand its browser back */
export const CONTROL_WAIT_MS = 10 * 60_000;
/** the longest a page may take to load before the step answers anyway */
const LOAD_MS = 20_000;
/** after a step, what the page gets to react before it is read */
const SETTLE_MS = 120;
/** a watching device whose socket holds this much gets no new picture */
const FRAME_BACKLOG = 1_500_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A step's own trouble, said to the bot as it is. */
class StepError extends Error {}

interface Page {
  targetId: string;
  sessionId: string;
  url: string;
  title: string;
  /** reference → the element's backend node id, and back; never reused in this tab */
  refs: Map<string, number>;
  byNode: Map<number, string>;
  nextRef: number;
  loading: boolean;
  wake: Set<() => void>;
  /** a dialog the page showed since the last look (it was answered OK) */
  dialog?: string;
  /** set up for the bot's steps (its events on) */
  ready: Promise<void>;
}

interface Download { guid: string; name: string; path: string; state: 'inProgress' | 'completed' | 'canceled'; seen: boolean }

/** what the page tells the step about an element it is about to fill */
interface FieldKind { kind: 'select' | 'checkbox' | 'radio' | 'text' | 'file' | 'other'; checked?: boolean }

const FIELD_KIND = String.raw`function () {
  const el = this, tag = (el.tagName || '').toLowerCase();
  if (tag === 'select') return { kind: 'select' };
  if (tag === 'input') {
    const type = (el.type || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') return { kind: type, checked: el.checked };
    if (type === 'file') return { kind: 'file' };
    return { kind: 'text' };
  }
  if (tag === 'textarea' || el.isContentEditable) return { kind: 'text' };
  const role = el.getAttribute && el.getAttribute('role');
  if (role === 'checkbox' || role === 'switch') return { kind: 'checkbox', checked: el.getAttribute('aria-checked') === 'true' };
  if (role === 'radio') return { kind: 'radio', checked: el.getAttribute('aria-checked') === 'true' };
  if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return { kind: 'text' };
  return { kind: 'other' };
}`;

const SELECT_ALL = String.raw`function () {
  const el = this;
  el.focus();
  if (typeof el.select === 'function' && 'value' in el) { el.select(); return true; }
  if (el.isContentEditable) {
    const r = document.createRange(); r.selectNodeContents(el);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true;
  }
  return false;
}`;

const PICK_OPTIONS = String.raw`function (values) {
  const el = this;
  if ((el.tagName || '').toLowerCase() !== 'select') return { error: 'not-a-list' };
  const want = values.map((v) => String(v).trim().toLowerCase());
  const opts = Array.from(el.options);
  const picked = [];
  for (const o of opts) {
    const hit = want.includes(o.value.trim().toLowerCase()) || want.includes(o.label.trim().toLowerCase()) || want.includes(o.text.trim().toLowerCase());
    const take = hit && (el.multiple || picked.length === 0);
    o.selected = take;
    if (take) picked.push(o.label || o.text);
  }
  if (!picked.length) return { error: 'no-match', options: opts.slice(0, 40).map((o) => o.label || o.text) };
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { picked };
}`;

const FILE_INPUT = String.raw`function () {
  const el = this;
  if (el.matches && el.matches('input[type=file]')) return el;
  if (el.control && el.control.matches && el.control.matches('input[type=file]')) return el.control;
  return (el.querySelector && el.querySelector('input[type=file]')) || (el.closest && el.closest('form') && el.closest('form').querySelector('input[type=file]')) || null;
}`;

/** a step in a few words, for the live view */
export function describeStep(a: BrowserAction): string {
  switch (a.do) {
    case 'open': return t('main.browser.step.open', { url: hostOf(a.url) });
    case 'go': return a.to === 'back' ? t('main.browser.step.back') : a.to === 'forward' ? t('main.browser.step.forward') : t('main.browser.step.reload');
    case 'click': return t('main.browser.step.click');
    case 'hover': return t('main.browser.step.hover');
    case 'type': case 'fill': return t('main.browser.step.type');
    case 'select': return t('main.browser.step.select');
    case 'press': return t('main.browser.step.press', { key: a.key });
    case 'scroll': return t('main.browser.step.scroll');
    case 'wait': return t('main.browser.step.wait');
    case 'tabs': return t('main.browser.step.tabs');
    case 'upload': return t('main.browser.step.upload');
    default: return t('main.browser.step.look');
  }
}
function hostOf(url: string): string { try { return new URL(normalizeUrl(url)).hostname || url; } catch { return url; } }

/** an address that is a page to watch: not a blank tab or the browser's own pages */
export function isPage(url: string): boolean { return !!url && !/^(about|chrome|chrome-error|devtools|edge):/i.test(url); }

/** what the bot typed as an address, as one the browser opens ("github.com" → https://github.com) */
export function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(s)) return 'http://' + s;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return s;
  return 'https://' + s;
}

/** One bot's browser. */
export class BotBrowser {
  state: BrowserView['state'] = 'off';
  why?: string;
  private proc?: ChildProcess;
  private cdp?: Cdp;
  private pages = new Map<string, Page>();
  private order: string[] = [];
  private active?: string;
  private ua?: string;
  private downloads: Download[] = [];
  control: { key: number; name: string; since: number } | null = null;
  private controlWaiters = new Set<() => void>();
  readonly watchers = new Map<number, Watcher>();
  busy = false;
  last?: string;
  lastUsed = Date.now();
  private queue: Promise<unknown> = Promise.resolve();
  private starting?: Promise<void>;
  private casting?: string;
  private frameSeq = 0;
  private frameSize = { width: 1280, height: 800 };
  private lastFrame?: { data: string; width: number; height: number };
  private pageWaiters = new Set<() => void>();

  constructor(private host: BotBrowsers, readonly botId: string) {}

  /* ------------------------------------------------------------------ starting and stopping */

  get running(): boolean { return this.state === 'on' && !!this.cdp && !this.cdp.closed; }

  start(): Promise<void> {
    if (this.running) return Promise.resolve();
    this.starting ??= this.launch().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private async launch(): Promise<void> {
    this.setState('starting');
    let proc: ChildProcess | undefined;
    try {
      const bin = await this.host.binary();
      await this.host.makeRoom(this);
      const profile = this.host.profileDir(this.botId);
      mkdirSync(profile, { recursive: true });
      // a browser of ours that stopped without closing leaves its lock; no other program uses this folder
      for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) rmSync(join(profile, f), { force: true });
      let url: string;
      try {
        ({ proc, url } = await this.spawn(bin, profile));
      } catch (e) {
        if (!(e instanceof SandboxRefused) || this.host.noSandbox) throw e;
        // this Linux lets no browser without an AppArmor profile of its own make a sandbox: start it without one
        this.host.noSandbox = true;
        this.host.ctx.log.warn('bot browser: the sandbox is refused here; starting without it');
        ({ proc, url } = await this.spawn(bin, profile));
      }
      const p = proc;
      const cdp = await Cdp.open(url);
      this.proc = proc;
      this.cdp = cdp;
      p.once('exit', () => this.ended());
      cdp.onClose(() => this.ended());
      this.listen(cdp);
      const ver = await cdp.send<{ userAgent: string }>('Browser.getVersion');
      this.ua = plainUserAgent(ver.userAgent);
      const folder = this.host.downloadsDir(this.botId);
      if (folder) {
        mkdirSync(folder, { recursive: true });
        await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder, eventsEnabled: true });
      }
      await cdp.send('Target.setDiscoverTargets', { discover: true });
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      if (!this.pages.size) await this.waitPage(5000);
      if (!this.pages.size) await cdp.send('Target.createTarget', { url: 'about:blank' });
      await this.waitPage(5000);
      this.why = undefined;
      this.setState('on');
      this.host.ctx.log.info('bot browser: ' + this.botId + "'s browser is up");
    } catch (e) {
      proc?.kill();
      this.cdp?.close();
      this.cdp = undefined;
      this.proc = undefined;
      const unavailable = e instanceof Unavailable;
      this.why = unavailable ? e.message : t('main.browser.couldntStart', { error: errMsg(e) });
      this.host.ctx.log.warn('bot browser: ' + this.botId + "'s browser could not start", errMsg(e));
      this.setState(unavailable ? 'unavailable' : 'off');
    }
  }

  /** starts the browser's process; answers it with its DevTools address once it listens */
  private spawn(bin: string, profile: string): Promise<{ proc: ChildProcess; url: string }> {
    const p = spawn(bin, launchArgs(profile, { platform: process.platform, container: this.host.container, noSandbox: this.host.noSandbox }), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    return new Promise((done, fail) => {
      let out = '';
      const timer = setTimeout(() => { p.kill(); fail(new Error('the browser did not start in time: ' + out.slice(-300).trim())); }, 45_000);
      p.stderr!.setEncoding('utf8');
      p.stderr!.on('data', (d: string) => {
        out = (out + d).slice(-20_000);
        // it goes on to crash, which can take its crash reporter long: start again without the sandbox at once
        if (sandboxRefused(out)) { clearTimeout(timer); p.kill('SIGKILL'); fail(new SandboxRefused()); return; }
        const url = devtoolsUrl(out);
        if (url) { clearTimeout(timer); done({ proc: p, url }); }
      });
      p.once('error', (e) => { clearTimeout(timer); fail(e); });
      p.once('exit', (code) => {
        clearTimeout(timer);
        fail(sandboxRefused(out) ? new SandboxRefused() : new Error('the browser stopped as it started (' + code + '): ' + out.slice(-300).trim()));
      });
    });
  }

  private waitPage(ms: number): Promise<void> {
    if (this.pages.size) return Promise.resolve();
    return new Promise((done) => {
      const timer = setTimeout(() => { this.pageWaiters.delete(wake); done(); }, ms);
      const wake = () => { clearTimeout(timer); this.pageWaiters.delete(wake); done(); };
      this.pageWaiters.add(wake);
    });
  }

  /** the process or its connection went: everything of this run goes with it */
  private ended(): void {
    if (!this.cdp && !this.proc) return;
    this.cdp?.close();
    this.cdp = undefined;
    if (this.proc && this.proc.exitCode === null) this.proc.kill();
    this.proc = undefined;
    this.pages.clear();
    this.order = [];
    this.active = undefined;
    this.casting = undefined;
    this.lastFrame = undefined;
    if (this.state !== 'unavailable') this.setState('off');
  }

  /** Closes the browser (its profile stays). */
  async stop(): Promise<void> {
    await this.starting?.catch(() => undefined);
    const cdp = this.cdp;
    const proc = this.proc;
    if (cdp && !cdp.closed) await cdp.send('Browser.close', {}, undefined, 5000).catch(() => undefined);
    if (proc && proc.exitCode === null) {
      await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]);
      if (proc.exitCode === null) proc.kill('SIGKILL');
    }
    this.ended();
    this.control = null;
    this.wakeControl();
  }

  /* ------------------------------------------------------------------ the browser's events */

  private listen(cdp: Cdp): void {
    cdp.on('Target.attachedToTarget', (p) => {
      const info = p.targetInfo as { targetId: string; type: string; url: string; title: string; openerId?: string };
      const sessionId = p.sessionId as string;
      if (info.type !== 'page') { void cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => undefined); return; }
      const page: Page = { targetId: info.targetId, sessionId, url: info.url, title: info.title, refs: new Map(), byNode: new Map(), nextRef: 1, loading: false, wake: new Set(), ready: Promise.resolve() };
      this.pages.set(info.targetId, page);
      this.order.push(info.targetId);
      // a page it opened (a link to a new tab, a sign-in popup) is where the bot goes next, as in anyone's browser
      if (!this.active || info.openerId) this.setActive(info.targetId);
      // the page waits for us before its first request: it says it is the browser it is, then goes on (sent in
      // order without waiting: a paused page answers only once it runs)
      const ua = this.ua ? cdp.send('Network.setUserAgentOverride', { userAgent: this.ua }, sessionId) : undefined;
      const run = cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId);
      page.ready = Promise.all([ua, run, cdp.send('Page.enable', {}, sessionId)]).then(() => undefined, () => undefined);
      for (const w of [...this.pageWaiters]) w();
      this.changed();
    });
    const gone = (targetId: string) => {
      if (!this.pages.delete(targetId)) return;
      this.order = this.order.filter((id) => id !== targetId);
      if (this.active === targetId) this.setActive(this.order[this.order.length - 1]);
      this.changed();
    };
    cdp.on('Target.detachedFromTarget', (p) => { if (p.targetId) gone(p.targetId as string); });
    cdp.on('Target.targetDestroyed', (p) => gone(p.targetId as string));
    cdp.on('Target.targetInfoChanged', (p) => {
      const info = p.targetInfo as { targetId: string; url: string; title: string };
      const page = this.pages.get(info.targetId);
      if (!page || (page.url === info.url && page.title === info.title)) return;
      page.url = info.url;
      page.title = info.title;
      this.changed();
    });
    const pageOf = (sid: string | undefined) => [...this.pages.values()].find((x) => x.sessionId === sid);
    cdp.on('Page.frameStartedLoading', (p, sid) => { const page = pageOf(sid); if (page && p.frameId === page.targetId) page.loading = true; });
    cdp.on('Page.frameStoppedLoading', (p, sid) => {
      const page = pageOf(sid);
      if (!page || p.frameId !== page.targetId) return;
      page.loading = false;
      for (const w of [...page.wake]) w();
    });
    cdp.on('Page.frameNavigated', (p, sid) => {
      const page = pageOf(sid);
      const frame = p.frame as { id: string; parentId?: string };
      // a new document: the old one's elements are gone (their references never come back for other ones)
      if (page && !frame.parentId) { page.refs.clear(); page.byNode.clear(); }
    });
    cdp.on('Page.javascriptDialogOpening', (p, sid) => {
      const page = pageOf(sid);
      if (page) page.dialog = String(p.type) + ': ' + String(p.message ?? '').slice(0, 300);
      void cdp.send('Page.handleJavaScriptDialog', { accept: true, ...(p.type === 'prompt' ? { promptText: String(p.defaultPrompt ?? '') } : {}) }, sid).catch(() => undefined);
    });
    cdp.on('Page.screencastFrame', (p, sid) => {
      void cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }, sid).catch(() => undefined);
      if (sid !== this.casting) return;
      const m = p.metadata as { deviceWidth: number; deviceHeight: number };
      this.frameSize = { width: m.deviceWidth, height: m.deviceHeight };
      this.lastFrame = { data: p.data as string, width: m.deviceWidth, height: m.deviceHeight };
      for (const w of this.watchers.values()) this.sendFrame(w);
    });
    cdp.on('Browser.downloadWillBegin', (p) => {
      const folder = this.host.downloadsDir(this.botId) ?? '';
      const name = String(p.suggestedFilename || 'download');
      this.downloads.push({ guid: p.guid as string, name, path: join(folder, name), state: 'inProgress', seen: false });
    });
    cdp.on('Browser.downloadProgress', (p) => {
      const d = this.downloads.find((x) => x.guid === p.guid);
      if (d && p.state !== 'inProgress') { d.state = p.state as Download['state']; d.seen = false; }
    });
  }

  private setActive(targetId: string | undefined): void {
    this.active = targetId;
    void this.syncCast();
  }

  /* ------------------------------------------------------------------ live view */

  private sendFrame(w: Watcher): void {
    const f = this.lastFrame;
    if (!f || (w.backlog?.() ?? 0) > FRAME_BACKLOG) return;
    w.send('browser.frame', { botId: this.botId, seq: ++this.frameSeq, data: f.data, width: f.width, height: f.height, ts: Date.now() });
  }

  /** pictures of the tab in front while someone watches, nothing otherwise */
  private async syncCast(): Promise<void> {
    const cdp = this.cdp;
    const want = this.watchers.size && this.running && this.active ? this.pages.get(this.active)?.sessionId : undefined;
    if (want === this.casting || !cdp) return;
    const old = this.casting;
    this.casting = want;
    if (old) await cdp.send('Page.stopScreencast', {}, old).catch(() => undefined);
    if (want) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1600, maxHeight: 1000, everyNthFrame: 1 }, want).catch(() => undefined);
  }

  view(watcherId?: number): BrowserView {
    const tabs: BrowserTab[] = this.order.flatMap((id) => {
      const p = this.pages.get(id);
      return p ? [{ id, title: (p.title || '').slice(0, 500), url: p.url.slice(0, 8000), active: id === this.active }] : [];
    });
    return {
      botId: this.botId,
      state: this.state,
      ...(this.why ? { why: this.why.slice(0, 500) } : {}),
      tabs,
      control: this.control ? { name: this.control.name, since: this.control.since } : null,
      ...(watcherId !== undefined && this.control ? { mine: this.control.key === watcherId } : {}),
      busy: this.busy,
      ...(this.last ? { last: this.last.slice(0, 200) } : {}),
    };
  }

  private setState(s: BrowserView['state']): void {
    this.state = s;
    this.changed();
    this.host.summaryChanged();
  }

  /** a tab shows a page (not a blank one): only then do devices offer its live view */
  get hasPage(): boolean { return this.state === 'on' && [...this.pages.values()].some((p) => isPage(p.url)); }
  private listed = false;

  /** watchers hear what changed (at most once a tick) */
  private pendingChange = false;
  changed(): void {
    if (this.pendingChange) return;
    this.pendingChange = true;
    queueMicrotask(() => {
      this.pendingChange = false;
      if (this.hasPage !== this.listed) { this.listed = this.hasPage; this.host.summaryChanged(); }
      for (const [id, w] of this.watchers) w.send('browser.state', this.view(id));
      void this.syncCast();
    });
  }

  watch(w: Watcher, start: boolean): BrowserView {
    this.watchers.set(w.id, w);
    this.lastUsed = Date.now();
    if (start || this.running) void this.start().then(() => this.syncCast()).catch(() => undefined);
    if (this.lastFrame) this.sendFrame(w);
    return this.view(w.id);
  }

  unwatch(id: number): void {
    if (!this.watchers.delete(id)) return;
    if (this.control?.key === id) this.release(id);
    void this.syncCast();
  }

  /* ------------------------------------------------------------------ Take control */

  take(key: number, name: string): BrowserView {
    if (this.control && this.control.key !== key) throw new RpcError('in_control', t('main.browser.inControl', { name: this.control.name }));
    this.control ??= { key, name, since: Date.now() };
    this.lastUsed = Date.now();
    this.changed();
    this.host.summaryChanged();
    return this.view(key);
  }

  release(key: number): BrowserView {
    if (this.control?.key === key) {
      this.control = null;
      this.wakeControl();
      this.changed();
      this.host.summaryChanged();
    }
    return this.view(key);
  }

  private wakeControl(): void { for (const w of [...this.controlWaiters]) w(); }

  private waitControl(ms: number): Promise<boolean> {
    if (!this.control) return Promise.resolve(true);
    return new Promise((done) => {
      const timer = setTimeout(() => { this.controlWaiters.delete(wake); done(false); }, ms);
      const wake = () => { clearTimeout(timer); this.controlWaiters.delete(wake); done(true); };
      this.controlWaiters.add(wake);
    });
  }

  /** the person's hand on the page while they hold control */
  async input(key: number, input: LiveInput): Promise<void> {
    if (this.control?.key !== key) throw new RpcError('forbidden', t('main.browser.takeControlFirst'));
    const page = this.activePage();
    const cdp = this.cdp;
    if (!page || !cdp) throw new RpcError('unavailable', t('main.browser.notOpen'));
    this.lastUsed = Date.now();
    const sid = page.sessionId;
    const at = (x: number, y: number) => ({ x: x * this.frameSize.width, y: y * this.frameSize.height });
    const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => cdp.send('Input.dispatchMouseEvent', { type, ...at(x, y), ...extra }, sid);
    switch (input.kind) {
      case 'click':
        await mouse('mouseMoved', input.x, input.y);
        for (let i = 1; i <= input.count; i++) {
          await mouse('mousePressed', input.x, input.y, { button: input.button, clickCount: i });
          await mouse('mouseReleased', input.x, input.y, { button: input.button, clickCount: i });
        }
        return;
      case 'move': await mouse('mouseMoved', input.x, input.y, this.held ? { button: 'left', buttons: 1 } : {}); return;
      case 'down': this.held = true; await mouse('mousePressed', input.x, input.y, { button: 'left', clickCount: 1 }); return;
      case 'up': this.held = false; await mouse('mouseReleased', input.x, input.y, { button: 'left', clickCount: 1 }); return;
      case 'scroll': await mouse('mouseWheel', input.x, input.y, { deltaX: input.dx, deltaY: input.dy }); return;
      case 'type': case 'paste': await cdp.send('Input.insertText', { text: input.text }, sid); return;
      case 'key': {
        const ev = keyEvent([...input.modifiers, input.key].join('+'));
        if (ev) await this.pressKey(sid, ev);
        return;
      }
      case 'copy': return;
    }
  }
  private held = false;

  /* ------------------------------------------------------------------ the bot's steps */

  /** One step of the bot's, after any step before it. */
  act(a: BrowserAction, threadId?: string): Promise<BrowserActResult> {
    const run = this.queue.then(() => this.step(a, threadId), () => this.step(a, threadId));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async step(a: BrowserAction, threadId?: string): Promise<BrowserActResult> {
    this.lastUsed = Date.now();
    if (this.control) {
      const name = this.control.name;
      const back = await this.waitControl(CONTROL_WAIT_MS);
      if (!back) return { ok: false, text: name + ' still has control of your browser (they took it to sign in or to solve a check). Tell them what you need, or try again later.' };
      const now = await this.look().catch(() => '');
      return { ok: false, text: name + ' had control of your browser (to sign in or to solve a check) and has handed it back. The page may have changed, so this step was not done. The page now:\n\n' + now };
    }
    await this.start();
    if (!this.running) return { ok: false, text: 'Your browser could not start: ' + (this.why ?? 'unknown trouble') };
    this.busy = true;
    this.last = describeStep(a);
    this.changed();
    try {
      await this.activePage()?.ready;
      return await this.run(a, threadId);
    } catch (e) {
      const msg = e instanceof StepError ? e.message : /No node|Could not find node|does not belong to the document|Node is detached/i.test(errMsg(e))
        ? 'That element is no longer on the page. Take a fresh look (browser_snapshot) and use its new ref.'
        : 'That did not work: ' + errMsg(e);
      return { ok: false, text: msg };
    } finally {
      this.busy = false;
      this.lastUsed = Date.now();
      this.changed();
    }
  }

  private activePage(): Page | undefined { return this.active ? this.pages.get(this.active) : undefined; }

  private page(): Page {
    const p = this.activePage();
    if (!p) throw new StepError('Your browser has no tab open. Open a page with browser_open.');
    return p;
  }

  private send<T = Record<string, unknown>>(method: string, params: Record<string, unknown>, sid?: string): Promise<T> {
    if (!this.cdp) throw new StepError('Your browser is closed.');
    return this.cdp.send<T>(method, params, sid);
  }

  private node(p: Page, ref: string): number {
    const id = p.refs.get(ref.replace(/^\[?ref=|\]$/g, '').trim());
    if (id === undefined) throw new StepError('There is no element ' + ref + ' on this page now. Take a fresh look (browser_snapshot) and use a ref from it.');
    return id;
  }

  /** The accessible name of a page node right now (its label on the page), for the purchase gate. */
  private async nodeLabel(p: Page, backendNodeId: number): Promise<string | undefined> {
    const { nodes } = await this.send<{ nodes: AXNode[] }>('Accessibility.getFullAXTree', {}, p.sessionId).catch(() => ({ nodes: [] as AXNode[] }));
    const raw = nodes.find((n) => n.backendDOMNodeId === backendNodeId)?.name?.value;
    const name = typeof raw === 'string' ? raw.trim() : '';
    return name || undefined;
  }

  /** The focused element's label (what Enter/Space would press), as the page itself reports it. */
  private async focusedLabel(p: Page): Promise<string | undefined> {
    const r = await this.send<{ result: { value?: unknown } }>('Runtime.evaluate', {
      expression: `(() => { const el = document.activeElement; if (!el || el === document.body) return ''; return String(el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || '').trim().slice(0, 120); })()`,
      returnByValue: true,
    }, p.sessionId).catch(() => null);
    const v = r?.result?.value;
    return typeof v === 'string' && v ? v : undefined;
  }

  /**
   * The purchase gate, as on the computer: pressing this label waits for the person's "Confirm purchase" in the
   * bot's chat, at every approval level. Returns what the bot is told when the person says no (or no chat is known).
   */
  private async purchaseRefusal(label: string | undefined, threadId: string | undefined): Promise<string | undefined> {
    if (!label || !isPurchaseLabel(label)) return undefined;
    if (threadId && (await this.host.ctx.s.chat.confirmPurchase(threadId, label))) return undefined;
    return `The user did not confirm the purchase, so "${label}" was not pressed. Don't press it or anything like it another way; ask them what they want instead.`;
  }

  private refOf(p: Page, backendId: number): string {
    let ref = p.byNode.get(backendId);
    if (!ref) {
      ref = 'e' + p.nextRef++;
      p.byNode.set(backendId, ref);
      p.refs.set(ref, backendId);
    }
    return ref;
  }

  /** the page has done what the step started: a load it began has finished (or LOAD_MS passed) */
  private async settle(p: Page, ms = LOAD_MS, pause = SETTLE_MS): Promise<void> {
    await sleep(pause);
    const end = Date.now() + ms;
    while (Date.now() < end && this.running) {
      if (p.loading) {
        await new Promise<void>((r) => { p.wake.add(r); setTimeout(r, 250); });
        p.wake.clear();
        continue;
      }
      // a tab that just opened may not have said it is loading yet: its document says
      const r = await this.send<{ result: { value?: string } }>('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, p.sessionId).catch(() => null);
      if (!r || r.result.value !== 'loading') return;
      await sleep(100);
    }
  }

  /** after a step that may have opened a tab: the tab in front (set up) has done what the step started */
  private async settleAfter(p: Page): Promise<void> {
    await sleep(SETTLE_MS);
    const now = this.activePage() ?? p;
    await now.ready;
    await this.settle(now, LOAD_MS, 0);
  }

  /** where on the page (CSS px of the viewport) a click on the element lands, scrolled into view first */
  private async pointOf(p: Page, backendNodeId: number): Promise<{ x: number; y: number } | null> {
    await this.send('DOM.scrollIntoViewIfNeeded', { backendNodeId }, p.sessionId).catch(() => undefined);
    const r = await this.send<{ quads: number[][] }>('DOM.getContentQuads', { backendNodeId }, p.sessionId).catch(() => ({ quads: [] as number[][] }));
    let best: { x: number; y: number; area: number } | null = null;
    for (const q of r.quads) {
      const xs = [q[0]!, q[2]!, q[4]!, q[6]!], ys = [q[1]!, q[3]!, q[5]!, q[7]!];
      const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
      if (area > 1 && (!best || area > best.area)) best = { x: xs.reduce((s, v) => s + v, 0) / 4, y: ys.reduce((s, v) => s + v, 0) / 4, area };
    }
    return best ? { x: best.x, y: best.y } : null;
  }

  private async call<T>(p: Page, backendNodeId: number, fn: string, args: unknown[] = []): Promise<T> {
    const { object } = await this.send<{ object: { objectId: string } }>('DOM.resolveNode', { backendNodeId }, p.sessionId);
    const r = await this.send<{ result: { value?: T }; exceptionDetails?: { text: string } }>('Runtime.callFunctionOn', {
      objectId: object.objectId, functionDeclaration: fn, arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true,
    }, p.sessionId);
    if (r.exceptionDetails) throw new StepError('The page refused it: ' + r.exceptionDetails.text);
    return r.result.value as T;
  }

  private async click(p: Page, backendNodeId: number, o: { double?: boolean; button?: 'left' | 'right' | 'middle' } = {}): Promise<void> {
    const at = await this.pointOf(p, backendNodeId);
    if (!at) {
      // nothing drawn to click (a hidden input behind its label): the element's own click
      await this.call(p, backendNodeId, 'function () { this.click(); }');
      return;
    }
    const button = o.button ?? 'left';
    const m = (type: string, extra: Record<string, unknown> = {}) => this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...extra }, p.sessionId);
    await m('mouseMoved');
    for (let i = 1; i <= (o.double ? 2 : 1); i++) {
      await m('mousePressed', { button, clickCount: i, buttons: 1 });
      await m('mouseReleased', { button, clickCount: i });
    }
  }

  private async pressKey(sid: string, ev: NonNullable<ReturnType<typeof keyEvent>>): Promise<void> {
    const base = { key: ev.key, code: ev.code, windowsVirtualKeyCode: ev.keyCode, nativeVirtualKeyCode: ev.keyCode, modifiers: ev.modifiers };
    await this.send('Input.dispatchKeyEvent', { type: ev.text ? 'keyDown' : 'rawKeyDown', ...base, ...(ev.text ? { text: ev.text, unmodifiedText: ev.text } : {}), ...(ev.commands ? { commands: ev.commands } : {}) }, sid);
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sid);
  }

  private async typeInto(p: Page, backendNodeId: number, text: string, replace: boolean): Promise<void> {
    const at = await this.pointOf(p, backendNodeId);
    if (at) await this.click(p, backendNodeId);
    else await this.send('DOM.focus', { backendNodeId }, p.sessionId).catch(() => undefined);
    if (replace) await this.call(p, backendNodeId, SELECT_ALL);
    if (text) await this.send('Input.insertText', { text }, p.sessionId);
    else if (replace) await this.pressKey(p.sessionId, keyEvent('Backspace')!);
  }

  private async fillOne(p: Page, ref: string, value: string): Promise<string | null> {
    const id = this.node(p, ref);
    const k = await this.call<FieldKind>(p, id, FIELD_KIND);
    switch (k.kind) {
      case 'select': {
        const r = await this.call<{ error?: string; options?: string[] }>(p, id, PICK_OPTIONS, [[value]]);
        return r.error ? ref + ': no option "' + value + '"' + (r.options ? ' (it has: ' + r.options.join(', ') + ')' : '') : null;
      }
      case 'checkbox': case 'radio': {
        const want = /^(true|yes|on|1|checked|x)$/i.test(value.trim());
        if (k.checked !== want && (want || k.kind === 'checkbox')) await this.click(p, id);
        return null;
      }
      case 'file':
        return ref + ' is a file field: use browser_upload';
      default:
        await this.typeInto(p, id, value, true);
        return null;
    }
  }

  private async navigate(p: Page, url: string): Promise<string | null> {
    const r = await this.send<{ errorText?: string }>('Page.navigate', { url: normalizeUrl(url) }, p.sessionId);
    if (r.errorText && r.errorText !== 'net::ERR_ABORTED') return r.errorText;
    p.loading = true;
    await this.settle(p);
    return null;
  }

  private async newTab(url: string): Promise<Page> {
    const { targetId } = await this.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    const end = Date.now() + 5000;
    while (!this.pages.has(targetId) && Date.now() < end) await sleep(30);
    const p = this.pages.get(targetId);
    if (!p) throw new StepError('The new tab did not open.');
    await p.ready;
    this.setActive(targetId);
    if (url && url !== 'about:blank') await this.navigate(p, url);
    return p;
  }

  /** the page as the bot reads it, with what it should know about (other tabs, a dialog, downloads, a refused sign-in) */
  async look(): Promise<string> {
    const p = this.page();
    const hist = await this.send<{ currentIndex: number; entries: { url: string; title: string }[] }>('Page.getNavigationHistory', {}, p.sessionId).catch(() => null);
    const cur = hist?.entries[hist.currentIndex];
    if (cur) { p.url = cur.url; p.title = cur.title || p.title; }
    const { nodes } = await this.send<{ nodes: AXNode[] }>('Accessibility.getFullAXTree', {}, p.sessionId);
    const snap = renderSnapshot(nodes, (id) => this.refOf(p, id), { url: p.url });
    const head = ['Tab: ' + (p.title || '(untitled)'), 'URL: ' + p.url];
    if (this.order.length > 1) head.push('Tabs: ' + this.order.length + ' open (browser_tabs lists them)');
    if (p.dialog) { head.push('The page showed a dialog (answered OK): ' + p.dialog); p.dialog = undefined; }
    const news = this.downloads.filter((d) => !d.seen && d.state !== 'inProgress');
    for (const d of news) { d.seen = true; head.push(d.state === 'completed' ? 'Downloaded: ' + d.path : 'Download cancelled: ' + d.name); }
    if (this.downloads.some((d) => d.state === 'inProgress')) head.push('A download is still going (browser_downloads).');
    const blocked = signInBlocked(p.url, snap.text);
    if (blocked) head.push(blocked + ' refuses sign-in in this browser. Call browser_use_user_browser to do this sign-in and task in the user\'s own browser instead.');
    return head.join('\n') + '\n\n' + (snap.text || '(the page is empty)');
  }

  private async run(a: BrowserAction, threadId?: string): Promise<BrowserActResult> {
    const ok = async (prefix = ''): Promise<BrowserActResult> => ({ ok: true, text: (prefix ? prefix + '\n\n' : '') + await this.look() });
    switch (a.do) {
      case 'open': {
        if (a.newTab) { await this.newTab(a.url); return ok(); }
        const err = await this.navigate(this.page(), a.url);
        if (err) return { ok: false, text: 'Could not open ' + a.url + ': ' + err };
        return ok();
      }
      case 'go': {
        const p = this.page();
        if (a.to === 'reload') await this.send('Page.reload', {}, p.sessionId);
        else {
          const h = await this.send<{ currentIndex: number; entries: { id: number }[] }>('Page.getNavigationHistory', {}, p.sessionId);
          const entry = h.entries[h.currentIndex + (a.to === 'back' ? -1 : 1)];
          if (!entry) return { ok: false, text: 'There is no page to go ' + a.to + ' to.' };
          await this.send('Page.navigateToHistoryEntry', { entryId: entry.id }, p.sessionId);
        }
        p.loading = true;
        await this.settle(p);
        return ok();
      }
      case 'snapshot': return ok();
      case 'click': {
        const p = this.page();
        const id = this.node(p, a.ref);
        const refused = await this.purchaseRefusal(await this.nodeLabel(p, id), threadId);
        if (refused) return { ok: false, text: refused };
        await this.click(p, id, { double: a.double, button: a.button });
        await this.settleAfter(p);
        return ok();
      }
      case 'hover': {
        const p = this.page();
        const at = await this.pointOf(p, this.node(p, a.ref));
        if (!at) return { ok: false, text: a.ref + ' is not drawn on the page (hidden or empty).' };
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }, p.sessionId);
        await this.settle(p);
        return ok();
      }
      case 'type': {
        const p = this.page();
        const id = this.node(p, a.ref);
        // typing-to-submit presses whatever the field submits: a purchase-labelled target waits for confirmation
        if (a.submit) {
          const refused = await this.purchaseRefusal(await this.nodeLabel(p, id), threadId);
          if (refused) return { ok: false, text: refused };
        }
        await this.typeInto(p, id, a.text, a.replace !== false);
        if (a.submit) await this.pressKey(p.sessionId, keyEvent('Enter')!);
        await this.settleAfter(p);
        return ok();
      }
      case 'fill': {
        const p = this.page();
        const problems: string[] = [];
        for (const f of a.fields) {
          const why = await this.fillOne(p, f.ref, f.value);
          if (why) problems.push(why);
        }
        await this.settle(p);
        if (problems.length) return { ok: false, text: 'Filled the rest, but: ' + problems.join('; ') + '\n\n' + await this.look() };
        return ok('Filled ' + a.fields.length + ' field' + (a.fields.length === 1 ? '' : 's') + '.');
      }
      case 'select': {
        const p = this.page();
        const r = await this.call<{ error?: string; options?: string[]; picked?: string[] }>(p, this.node(p, a.ref), PICK_OPTIONS, [a.values]);
        if (r.error === 'not-a-list') return { ok: false, text: a.ref + ' is not a plain list. Click it, then click the option you want.' };
        if (r.error) return { ok: false, text: 'No option like that in ' + a.ref + '. It has: ' + (r.options ?? []).join(', ') };
        await this.settle(p);
        return ok('Picked ' + (r.picked ?? []).join(', ') + '.');
      }
      case 'press': {
        const p = this.page();
        const ev = keyEvent(a.key);
        if (!ev) return { ok: false, text: 'Unknown key "' + a.key + '". Use names like Enter, Tab, Escape, ArrowDown, ctrl+a.' };
        // a bare Enter/Space presses the focused control: a purchase one waits for confirmation first
        if ((ev.key === 'Enter' || ev.key === ' ') && ev.modifiers === 0) {
          const refused = await this.purchaseRefusal(await this.focusedLabel(p), threadId);
          if (refused) return { ok: false, text: refused };
        }
        await this.pressKey(p.sessionId, ev);
        await this.settleAfter(p);
        return ok();
      }
      case 'scroll': {
        const p = this.page();
        const id = a.ref ? this.node(p, a.ref) : undefined;
        if (id !== undefined && !a.direction) {
          await this.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: id }, p.sessionId);
        } else {
          const at = id !== undefined ? await this.pointOf(p, id) : null;
          const metrics = await this.send<{ cssLayoutViewport: { clientWidth: number; clientHeight: number } }>('Page.getLayoutMetrics', {}, p.sessionId);
          const vw = metrics.cssLayoutViewport.clientWidth, vh = metrics.cssLayoutViewport.clientHeight;
          const step = (a.amount ?? 5) * 100;
          const d = a.direction ?? 'down';
          await this.send('Input.dispatchMouseEvent', {
            type: 'mouseWheel', x: at?.x ?? vw / 2, y: at?.y ?? vh / 2,
            deltaX: d === 'left' ? -step : d === 'right' ? step : 0, deltaY: d === 'up' ? -step : d === 'down' ? step : 0,
          }, p.sessionId);
        }
        await sleep(200);
        return ok();
      }
      case 'wait': {
        const p = this.page();
        if (!a.text && !a.gone) { await sleep(a.ms ?? 1000); return ok(); }
        const end = Date.now() + (a.ms ?? 10_000);
        for (;;) {
          const r = await this.send<{ result: { value?: string } }>('Runtime.evaluate', { expression: 'document.body ? document.body.innerText : ""', returnByValue: true }, (this.activePage() ?? p).sessionId);
          const body = (r.result.value ?? '').toLowerCase();
          const seen = (!a.text || body.includes(a.text.toLowerCase())) && (!a.gone || !body.includes(a.gone.toLowerCase()));
          if (seen) return ok();
          if (Date.now() > end) return { ok: false, text: 'Waited, but ' + (a.text ? '"' + a.text + '" did not show' : '"' + a.gone + '" is still there') + '.\n\n' + await this.look() };
          await sleep(250);
        }
      }
      case 'tabs': {
        const list = () => this.order.map((id, i) => { const p = this.pages.get(id)!; return i + ': ' + (p.title || '(untitled)') + ' · ' + p.url + (id === this.active ? '  ← this one' : ''); }).join('\n');
        if (a.action === 'list') return { ok: true, text: list() || 'No tabs.' };
        if (a.action === 'new') { await this.newTab(a.url ?? 'about:blank'); return ok(); }
        const id = a.index === undefined ? this.active : this.order[a.index];
        if (!id) return { ok: false, text: 'No tab ' + a.index + '. The tabs:\n' + list() };
        if (a.action === 'select') {
          this.setActive(id);
          await this.send('Target.activateTarget', { targetId: id }).catch(() => undefined);
          return ok();
        }
        await this.send('Target.closeTarget', { targetId: id });
        const end = Date.now() + 3000;
        while (this.pages.has(id) && Date.now() < end) await sleep(30);
        if (!this.pages.size) await this.newTab('about:blank');
        return { ok: true, text: 'Closed. The tabs:\n' + list() };
      }
      case 'screenshot': {
        const p = this.page();
        let clip: Record<string, unknown> | undefined;
        if (a.fullPage) {
          const m = await this.send<{ cssContentSize: { width: number; height: number } }>('Page.getLayoutMetrics', {}, p.sessionId);
          clip = { x: 0, y: 0, width: Math.min(m.cssContentSize.width, 4000), height: Math.min(m.cssContentSize.height, 12000), scale: 1 };
        }
        const shot = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 80, ...(clip ? { clip, captureBeyondViewport: true } : {}) }, p.sessionId);
        return { ok: true, text: 'Tab: ' + (p.title || '(untitled)') + '\nURL: ' + p.url, image: { data: shot.data, mimeType: 'image/jpeg' } };
      }
      case 'upload': {
        const p = this.page();
        const base = this.host.workspace(this.botId);
        const files = a.paths.map((f) => (isAbsolute(f) || !base ? f : resolve(base, f)));
        const missing = files.filter((f) => !existsSync(f));
        if (missing.length) return { ok: false, text: 'No such file: ' + missing.join(', ') };
        const { object } = await this.send<{ object: { objectId: string } }>('DOM.resolveNode', { backendNodeId: this.node(p, a.ref) }, p.sessionId);
        const found = await this.send<{ result: { objectId?: string; subtype?: string } }>('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: FILE_INPUT }, p.sessionId);
        if (!found.result.objectId || found.result.subtype === 'null') return { ok: false, text: 'No file field at ' + a.ref + '. Aim at the file field or the button that picks a file.' };
        const { node } = await this.send<{ node: { backendNodeId: number } }>('DOM.describeNode', { objectId: found.result.objectId }, p.sessionId);
        await this.send('DOM.setFileInputFiles', { files, backendNodeId: node.backendNodeId }, p.sessionId);
        await this.settle(p);
        return ok('Attached ' + files.length + ' file' + (files.length === 1 ? '' : 's') + '.');
      }
      case 'downloads': {
        if (!this.downloads.length) return { ok: true, text: 'Nothing downloaded in this browser session yet. Downloads go to ' + (this.host.downloadsDir(this.botId) ?? 'your folder') + '.' };
        return { ok: true, text: this.downloads.map((d) => (d.state === 'completed' ? 'done' : d.state === 'canceled' ? 'cancelled' : 'downloading') + ': ' + d.path).join('\n') };
      }
      case 'handoff': return { ok: false, text: 'handoff is not a browser step' };
    }
  }
}

class Unavailable extends Error {}
class SandboxRefused extends Error {}

/** The bots' browsers on this computer. */
export class BotBrowsers {
  private all = new Map<string, BotBrowser>();
  private resolved?: Promise<string>;
  private timer: ReturnType<typeof setInterval> | null = null;
  private off: (() => void) | null = null;
  /** overrides IDLE_MS (tests) */
  idleMs: number | null = null;
  /** the browser program (tests) */
  binaryPath: string | null = null;
  /** this computer refuses the browser's sandbox (found at the first start) */
  noSandbox = false;

  constructor(readonly ctx: CoreCtx) {}

  /** an AppuBot Cloud computer, or Linux as root: no sandbox, little shared memory */
  get container(): boolean { return !!this.ctx.deps.cloud || (process.platform === 'linux' && process.getuid?.() === 0); }
  private get maxOpen(): number { return this.ctx.deps.cloud ? 2 : 6; }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
    this.timer.unref?.();
    this.off = this.ctx.bus.on((e) => {
      if (e.event === 'bot.deleted') void this.close((e.payload as { id: string }).id, true).catch(() => undefined);
    });
  }

  profileDir(botId: string): string { return join(this.ctx.paths.dataDir, 'browsers', 'profiles', botId); }
  workspace(botId: string): string | undefined { return this.ctx.s.bots.get(botId)?.workspace; }
  downloadsDir(botId: string): string | undefined { const w = this.workspace(botId); return w ? join(w, 'Downloads') : undefined; }

  /** the browser program: one on this computer, else the one downloaded for the bots (once) */
  binary(): Promise<string> {
    if (this.binaryPath) return Promise.resolve(this.binaryPath);
    this.resolved ??= (async () => {
      const found = browserCandidates()[0];
      if (found) return found;
      if (!downloadPlatform(process.platform, process.arch)) throw new Unavailable(t('main.browser.installChromium'));
      try {
        return await ensureDownloaded(join(this.ctx.paths.dataDir, 'browsers', 'chromium'), { fetch: this.ctx.deps.fetch ?? fetch, log: (m) => this.ctx.log.info(m) });
      } catch (e) {
        throw new Unavailable(t('main.browser.downloadFailed', { error: errMsg(e) }));
      }
    })();
    // a failed download is tried again next time
    this.resolved.catch(() => { this.resolved = undefined; });
    return this.resolved;
  }

  get(botId: string): BotBrowser {
    if (!this.ctx.s.bots.get(botId)) throw new RpcError('not_found', t('main.browser.noBot'));
    let b = this.all.get(botId);
    if (!b) this.all.set(botId, (b = new BotBrowser(this, botId)));
    return b;
  }

  /** room for one more: the open browser used longest ago that nobody uses closes */
  async makeRoom(starting: BotBrowser): Promise<void> {
    const open = [...this.all.values()].filter((b) => b !== starting && b.running);
    if (open.length < this.maxOpen) return;
    const idle = open.filter((b) => !b.busy && !b.control && !b.watchers.size).sort((x, y) => x.lastUsed - y.lastUsed)[0];
    if (idle) await idle.stop();
  }

  /** A bot's step (`browser.act`). */
  async act(botId: string, threadId: string | undefined, a: BrowserAction): Promise<BrowserActResult> {
    if (a.do === 'handoff') return this.handoff(botId, threadId, a.reason, a.url);
    return this.get(botId).act(a, threadId);
  }

  /** The task moves to the person's own browser (computer use), with a note in the chat saying why. */
  handoff(botId: string, threadId: string | undefined, reason: string, url?: string): BrowserActResult {
    const bot = this.ctx.s.bots.get(botId);
    if (!bot) throw new RpcError('not_found', t('main.browser.noBot'));
    if (!bot.computerUse) {
      return { ok: false, text: 'Computer use is off for you, so you cannot use the person\'s own browser. Ask them to sign in for you in your browser (they press Take control in its live view, then Hand back), or to turn computer use on for you.' };
    }
    if (threadId) this.ctx.s.chat.appendPart(threadId, { type: 'system', level: 'info', text: t('main.browser.handoffNote', { bot: bot.name, reason: reason.trim() || t('main.browser.handoffDefault') }) });
    return {
      ok: true,
      text: 'The person was told in the chat. Do this task in their own browser now, through computer use: computer_open_app with their usual browser'
        + (url ? ' and url "' + url + '"' : '') + ', where they may already be signed in (if they are not, ask them to sign in there). Use your own browser again for other web work.',
    };
  }

  status(botId: string): BrowserView { return this.get(botId).view(); }

  watch(w: Watcher, botId: string, on: boolean, start = false): BrowserView {
    for (const [id, b] of this.all) if (id !== botId || !on) b.unwatch(w.id);
    if (!on) return this.status(botId);
    return this.get(botId).watch(w, start);
  }

  control(w: Watcher, botId: string, on: boolean, name: string): BrowserView {
    const b = this.get(botId);
    if (!on) return b.release(w.id);
    if (!b.watchers.has(w.id)) throw new RpcError('forbidden', t('main.browser.watchFirst'));
    return b.take(w.id, name);
  }

  input(watcherId: number, botId: string, input: LiveInput): Promise<void> { return this.get(botId).input(watcherId, input); }

  async close(botId: string, forget = false): Promise<BrowserView> {
    const b = this.all.get(botId);
    await b?.stop();
    if (forget) rmSync(this.profileDir(botId), { recursive: true, force: true });
    if (!this.ctx.s.bots.get(botId)) { this.all.delete(botId); return { botId, state: 'off', tabs: [], control: null, busy: false }; }
    return this.get(botId).view();
  }

  /** the browsers showing a page, for the computer's status (every device sees which bots' browsers it can watch) */
  list(): BotBrowserSummary[] {
    return [...this.all.values()].flatMap((b) => (b.hasPage ? [{ botId: b.botId, state: 'on' as const, ...(b.control ? { control: true } : {}) }] : []));
  }

  /** a browser started, stopped or was taken or handed back: the computer's status says so */
  summaryChanged(): void { this.ctx.s.computer?.emitStatus(); }

  /** a device's connection closed: it watches nothing and holds nothing */
  dropWatcher(watcherId: number): void { for (const b of this.all.values()) b.unwatch(watcherId); }

  async sweep(now = Date.now()): Promise<void> {
    const after = this.idleMs ?? IDLE_MS;
    for (const b of this.all.values()) {
      if (!b.running || b.busy || b.control || b.watchers.size) continue;
      if (now - b.lastUsed >= after) {
        this.ctx.log.info('bot browser: ' + b.botId + "'s browser closes (unused)");
        await b.stop().catch(() => undefined);
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.off?.();
    await Promise.all([...this.all.values()].map((b) => b.stop().catch(() => undefined)));
  }
}
