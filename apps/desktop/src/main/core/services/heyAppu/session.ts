/**
 * Hey Appu's session: one request at a time, the rest queued; the stop generation, so a line made before a stop never
 * posts; command ids remembered so a repeat runs once; the stop checked again right before every send; the mode a run
 * starts in, clamped to what Settings allows; the confirm pill; and the computer held for the run (`ActorLease`), so a
 * bot and Hey Appu never act at once. Instant commands run here; anything else goes to the planner loop.
 */
import {
  HEY_APPU_LIMITS, heyAppuActs, heyAppuGuideAllows, heyAppuIdle,
  type ApprovalLevel, type HeyAppuAppRef, type HeyAppuClocks, type HeyAppuCommand, type HeyAppuFix, type HeyAppuConfirm, type HeyAppuDrawFeedback, type HeyAppuElement, type HeyAppuElementTable,
  type HeyAppuGateReason, type HeyAppuHeldReason, type HeyAppuLine, type HeyAppuLineOrigin, type HeyAppuMode, type HeyAppuPlatform, type HeyAppuPoint, type HeyAppuRequestOrigin,
  type HeyAppuRunStatus, type HeyAppuSafety, type HeyAppuSettings, type HeyAppuState, type HeyAppuStatus, type HeyAppuStep, type HeyAppuVerdict,
} from '@appubot/protocol';
import { RpcError, type Logger } from '../../util';
import type {
  ActorLease, Clock, CreateLineParser, CursorPort, DrawPort, ElementStore, FocusReport, Frame, FrameStore, Gate, HelperEvent, HeyAppuHelper,
  MatchInstant, ModelChoice, ModelResolver, PlannerModel, Route, Router,
} from './contracts';
import { formatLine } from './grammar';
import type { LiveHost } from './live/agent';
import { errorText, runMessage, stepLabel } from './messages';
import { placeDrawing, placeRect } from './place';
import { runPlanner, type LineOutcome, type PlannerResult } from './planner';
import { isStopUtterance } from './stopWords';
import type { ContextBlock } from './prompt';
import { TaskList } from './tasks';

export interface SessionParts {
  clock: Clock;
  platform: HeyAppuPlatform;
  settings(): HeyAppuSettings;
  /** the approval level Hey Appu runs at (Ask asks before each acting line) */
  level?(): ApprovalLevel;
  emit(event: 'heyAppu.state', payload: HeyAppuState): void;
  emit(event: 'heyAppu.safety', payload: HeyAppuSafety): void;
  helper: HeyAppuHelper;
  frames: FrameStore;
  elements: ElementStore;
  gate: Gate;
  models: ModelResolver;
  createParser: CreateLineParser;
  matchInstant: MatchInstant;
  lease: ActorLease;
  cursor?: CursorPort;
  draw?: DrawPort;
  /** Private mode's one app (`settings.heyAppu.privateApp`, a bundle id or path) as it runs now (private.ts) */
  resolvePrivate?(setting: string): Promise<{ ok: true; app: HeyAppuAppRef } | { ok: false; reason: 'not-running' | 'ambiguous' | 'no-window' }>;
  /** the person agreed that this company may receive the screen: add it to `settings.heyAppu.consent` */
  agree?(company: string): void;
  /** give a request to a bot (route.ts); absent: hand-offs fail plainly */
  handoff?(text: string, to: string | undefined, signal: AbortSignal): Promise<{ botId: string; threadId: string }>;
  /** where a spoken or typed request goes: a few steps now, a bot, or an answer (route.ts); absent: always the fast lane */
  route?: Router;
  /** speech is heard on this computer (Settings › Voice hears with no service) */
  voiceLocal?(): boolean;
  /** the speech model Hey Appu hears with (`settings.heyAppu.speech`, else the one for the system's language) */
  speech?(): string | undefined;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  /** lines that run before the planner for these words (a saved routine's replay); absent: none */
  lead?(req: { text: string; origin: HeyAppuRequestOrigin; mode: HeyAppuMode }): Lead | undefined;
  /** what the planner should keep in mind this turn (memory, earlier tasks, notes for the app in front), raw text */
  context?(c: { mode: HeyAppuMode; request: string; origin: HeyAppuRequestOrigin; app?: { name: string } }): readonly ContextBlock[];
  /** every dispatched line once it's settled, for the history and routines */
  onLine?(e: LineRecord): void;
  /** every run once it has ended */
  onRun?(e: RunRecord): void;
  /** the session's changes of status, results and errors, for the app's log (never what was said or seen) */
  log?: Logger;
}

export type StartResult = { status: 'started' | 'queued' | 'busy' | 'stopped'; runId?: string };

/** what a run says when nothing can plan it (the island's fix signs in) */
export const NO_PLANNER = 'Nothing can plan yet. Sign in to AppuBot or one of your agents.';

type Ended = { status: HeyAppuRunStatus; message?: string; fix?: HeyAppuFix };

/**
 * A Live run as it starts (`beginLive`): the host the Live agent acts through, the planner model the person agreed may
 * see the screen (for pointing at targets), `call` to mark the call on the state, and `end` (once; a second is
 * nothing). Or why it couldn't start.
 */
export type LiveStart =
  | { ok: true; host: LiveHost; grounder?: PlannerModel; call(callId: string): void; end(result?: Ended): void }
  | { ok: false; status: HeyAppuRunStatus; message: string };


/** What the session gives a lead: its own path for a line (dedup, mode, gate, pill, stop check, send), and the screen. */
export interface LeadIO {
  runId: string;
  mode: HeyAppuMode;
  signal: AbortSignal;
  frames: FrameStore;
  elements: ElementStore;
  dispatch(line: HeyAppuLine, origin: HeyAppuLineOrigin, frame: Frame, element?: HeyAppuElement): Promise<LineOutcome>;
}
/** A run's end, or `plan`: the planner takes the rest, hearing these lines first (`request`: what it plans for, else the words said). */
export type LeadResult = { status: HeyAppuRunStatus; message?: string; answer?: string } | { plan: string[]; request?: string };
/** Lines that run before the planner, or instead of it: a routine's replay, an outside agent's lines, Insert. */
export type Lead = (io: LeadIO) => Promise<LeadResult>;

/** A run's own options: its mode (clamped like any other), its models, and lines that lead it. */
export interface RunOptions { mode?: HeyAppuMode; models?: ModelResolver; lead?: Lead }

export interface LineRecord { runId: string; cmd: HeyAppuCommand; outcome: LineOutcome; verdict?: HeyAppuVerdict; table?: HeyAppuElementTable; clocks: HeyAppuClocks }
export interface RunRecord {
  runId: string;
  request: { text: string; origin: HeyAppuRequestOrigin; at: number };
  mode: HeyAppuMode;
  endedAt: number;
  result: { status: HeyAppuRunStatus; message?: string; answer?: string };
  turns?: number;
  model?: string;
  app?: string;
}

/** What an outside agent sees: the newest frame and its table, or why frames are held. */
export interface Observed { frame?: Frame; table?: HeyAppuElementTable; held?: HeyAppuHeldReason; state: HeyAppuState }

interface Request { text: string; origin: HeyAppuRequestOrigin; pointer?: HeyAppuPoint; at: number; runId: string; opts?: RunOptions }

interface Run {
  id: string;
  request: string;
  gen: number;
  mode: HeyAppuMode;
  ctl: AbortController;
  release?: () => void;
  steps: HeyAppuStep[];
  typedLine: string;
  previous?: HeyAppuLine;
  choice?: ModelChoice;
  app?: string;
  /** a Live mode call's run */
  live?: boolean;
}

/** Where one line's time went, filled as it goes through dispatch. */
interface Trace { verdict?: HeyAppuVerdict; table?: HeyAppuElementTable; check?: number; person?: number; act?: number }

/** queued requests beyond the one running */
const QUEUE = 3;
/** step chips the island keeps */
const STEPS = 12;
/** the company of a model on this computer (a local server): the screen doesn't leave it, so nothing to agree to */
const ON_THIS_COMPUTER = 'This computer';
/** the longest a confirm pill waits for the person, whatever the island does */
const CONFIRM_CAP_MS = 60_000;
/** the longest the router may take before a request goes to the fast lane */
const ROUTE_MS = 800;
const QUICK: Route = { lane: 'quick' };
/** an outside agent's stream at rest stops after this long without a look (ms) */
const OBSERVE_IDLE_MS = 10_000;

/** A gate reason in plain words, for the planner's feedback and the confirm pill. */
export const GATE_WORDS: Record<HeyAppuGateReason, string> = {
  'shell-danger': 'it types a dangerous command', 'windows-danger': 'it types a dangerous Windows command', 'agent-unchecked': 'it starts an agent with its checks off',
  'link-scheme': 'that kind of link is not allowed', 'global-shortcut': 'system-wide shortcuts do nothing in Background', 'private-shortcut': 'system shortcuts are off in Private mode',
  guide: 'Guide only shows', mode: 'this mode does not allow it', 'never-allowed': 'it is never allowed', 'stale-target': 'what was there has changed since the screenshot',
  'stale-element': 'that element changed', 'off-target': 'it is outside the app', 'frames-held': 'the screen cannot be checked for password fields',
  'agent-launch': 'it starts an agent', multiline: 'it types several lines', 'chord-delete': 'it deletes', 'chord-quit': 'it quits or closes', 'chord-send': 'it sends',
  'chord-run': 'it runs a command', 'typed-line': 'the typed line needs a look', 'risky-name': 'the button looks risky', 'risky-dialog': 'the dialog looks risky',
  'unknown-focus': "what has focus isn't known", 'tab-then-press': 'it presses what Tab moved to', risk: 'it looks risky', 'no-answer': 'the safety check did not answer',
  purchase: 'it may buy something', 'approval-level': 'your approval level asks first', 'draft-send': 'it may send a draft', 'drive-first': 'first step with your real mouse and keyboard',
  'fast-path': 'plain typing', 'low-risk': 'low risk', 'no-effect': 'it changes nothing',
};

/** A frame pixel to a screen point, on the frame's display. */
const toPoint = (f: Frame, x: number, y: number): HeyAppuPoint => ({ x: Math.round(f.meta.origin.x + x * f.meta.scale), y: Math.round(f.meta.origin.y + y * f.meta.scale) });
const centre = (el: HeyAppuElement): { x: number; y: number } => ({ x: el.x + el.w / 2, y: el.y + el.h / 2 });

/** Where a line lands, in frame pixels (pointer and element lines). */
function landing(line: HeyAppuLine, element: HeyAppuElement | undefined): { at?: { x: number; y: number }; to?: { x: number; y: number } } {
  switch (line.verb) {
    case 'move': case 'click': case 'double': case 'scroll': case 'point': return { at: { x: line.x, y: line.y } };
    case 'drag': return { at: line.from, to: line.to };
    case 'elPress': case 'elType': case 'elFocus': case 'elPoint': return element ? { at: centre(element) } : {};
    default: return {};
  }
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => {
  if (signal.aborted || ms <= 0) { done(); return; }
  const t = setTimeout(finish, ms);
  function finish(): void { clearTimeout(t); signal.removeEventListener('abort', finish); done(); }
  signal.addEventListener('abort', finish, { once: true });
});

export class HeyAppuSession {
  private st: HeyAppuState;
  private nextMode?: HeyAppuMode;
  private gen = 0;
  private runs = 0;
  private run: Run | undefined;
  private queue: Request[] = [];
  private readonly tasks = new TaskList();
  /** command ids already taken, newest last (`dedupWindow`) */
  private readonly ids: string[] = [];
  private readonly idSet = new Set<string>();
  private held = new Set<string>();
  private focus?: FocusReport;
  private confirming?: { confirm: HeyAppuConfirm; answer: (allow: boolean | 'stopped') => void };
  private consenting?: { company: string; answer: (allow: boolean | 'stopped') => void };
  private lastScroll?: { line: HeyAppuLine; at: number };
  private feedback: HeyAppuDrawFeedback[] = [];
  private observing?: ReturnType<typeof setTimeout>;
  private readonly frameListeners = new Set<(frame: Frame) => void>();
  private readonly off: () => void;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** the run going on, finished (tests wait on it) */
  idle: Promise<void> = Promise.resolve();

  constructor(private readonly parts: SessionParts) {
    const s = parts.settings();
    this.st = heyAppuIdle(s.enabled, this.clampMode(s.mode));
    this.sleep = parts.sleep ?? defaultSleep;
    this.off = parts.helper.on((e) => this.helperEvent(e));
  }

  dispose(): void {
    this.stop(true);
    this.off();
    if (this.observing) { clearTimeout(this.observing); this.observing = undefined; }
  }

  /** Resolves once the run going on and every queued one have ended. */
  async settled(): Promise<void> {
    for (let p = this.idle; ; p = this.idle) { await p; if (p === this.idle) return; }
  }

  get(): HeyAppuState {
    const s = this.parts.settings();
    const speech = this.parts.speech?.();
    return { ...this.st, enabled: s.enabled, voiceLocal: this.parts.voiceLocal?.() ?? true, ...(speech ? { speech } : {}), ...(this.run ? {} : { mode: this.clampMode(this.nextMode ?? s.mode) }) };
  }

  /** The island opened or the talk key went down: open the planner's connection and warm the bot before the request comes. */
  async warm(): Promise<void> {
    this.parts.route?.warm?.();
    const choice = await this.parts.models.resolve();
    await choice.planners[0]?.warm();
  }

  /** What the next run would plan with (null: nothing can), and the companies not yet agreed to see the screen. */
  async check(): Promise<{ planner: { label: string; company: string; slow?: boolean } | null; consent: string[] }> {
    const choice = await this.parts.models.resolve();
    const first = choice.planners[0];
    const consent = [...new Set([...(choice.needsConsent ?? []), ...choice.planners.map((p) => p.company)])].filter((c) => !this.agreed(c));
    for (const p of choice.planners) p.close?.();
    return { planner: first ? { label: first.label.slice(0, 80), company: first.company.slice(0, 60), ...(first.slow ? { slow: true } : {}) } : null, consent: consent.slice(0, 10) };
  }

  listen(phase: 'start' | 'partial' | 'end', text?: string): void {
    if (this.run) {
      if (phase !== 'partial') this.parts.log?.info('hey appu: listening ignored, a run is going', { phase, status: this.st.status });
      return;
    }
    if (phase === 'start') this.set({ status: 'listening', heard: '', result: undefined, answer: undefined, instant: undefined });
    else if (phase === 'partial') this.set({ heard: (text ?? '').slice(0, 2_000) });
    else if (this.st.status === 'listening') this.set({ status: 'idle', heard: undefined });
  }

  /**
   * A request: it runs now, waits behind the one running, or is refused when the queue is full. A stop word (the whole
   * request) never waits: it stops the run and the queue at once.
   */
  start(text: string, origin: HeyAppuRequestOrigin, pointer?: HeyAppuPoint, opts?: RunOptions): StartResult {
    if (isStopUtterance(text)) {
      if (this.run) this.stop(true);
      return { status: 'stopped' };
    }
    const req: Request = { text: text.slice(0, HEY_APPU_LIMITS.typedLineChars), origin, ...(pointer ? { pointer } : {}), ...(opts ? { opts } : {}), at: this.parts.clock.now(), runId: `ha${Date.now().toString(36)}${(++this.runs).toString(36)}` };
    if (this.run) {
      if (this.liveAsking() || this.queue.length >= QUEUE) return { status: 'busy' };
      this.queue.push(req);
      return { status: 'queued', runId: req.runId };
    }
    this.idle = this.begin(req);
    return { status: 'started', runId: req.runId };
  }

  /** Stop the run (and with `all`, the queue too). Nothing made before the stop posts after it. */
  stop(all = false): void {
    this.gen++;
    if (all) this.queue = [];
    this.confirming?.answer('stopped');
    this.consenting?.answer('stopped');
    this.run?.ctl.abort();
    void this.parts.helper.release(this.gen).catch(() => undefined);
    this.parts.cursor?.state('idle');
    if (!this.run && all) this.set({ status: 'paused' });
  }

  confirm(confirmId: string, allow: boolean): void {
    if (this.confirming?.confirm.confirmId === confirmId) this.confirming.answer(allow);
  }

  /** The person's answer to `state.consent`. */
  consent(company: string, allow: boolean): void {
    if (this.consenting?.company === company) this.consenting.answer(allow);
  }

  /**
   * The newest frame and its table, for an outside agent. At rest the stream starts (never the tap) and stops after
   * `OBSERVE_IDLE_MS` without a look; Private mode's one app only; held frames give no frame.
   */
  async observe(signal: AbortSignal): Promise<Observed> {
    const { parts } = this;
    const settings = parts.settings();
    if (!this.run) {
      let only: HeyAppuAppRef | undefined;
      if (settings.privateApp) {
        const got = parts.resolvePrivate ? await parts.resolvePrivate(settings.privateApp) : undefined;
        if (!got?.ok) return { state: this.get(), held: 'no-window' };
        only = got.app;
      }
      parts.frames.restart?.();
      await parts.helper.startStream({ seeAppu: settings.seeAppu, ...(only ? { private: only } : {}) });
      if (this.observing) clearTimeout(this.observing);
      this.observing = setTimeout(() => {
        this.observing = undefined;
        if (!this.run) void parts.helper.stopStream().catch(() => undefined);
      }, OBSERVE_IDLE_MS);
    }
    const held = parts.frames.held();
    if (held) return { state: this.get(), held: held.reason };
    const frame = parts.frames.latest() ?? await parts.frames.after(0, 1_000, signal);
    if (!frame) return { state: this.get() };
    const table = await parts.elements.forFrame(frame.meta.seq, 1_000, signal).catch(() => undefined);
    return { frame, ...(table ? { table } : {}), state: this.get() };
  }

  /**
   * Whether `company` may receive the screen, asking the person on the island when it hasn't been agreed yet (a run's
   * own question waits on its own). False on a No, a stop, or no answer within the pill's cap.
   */
  async allowScreen(company: string, signal: AbortSignal): Promise<boolean> {
    if (this.agreed(company)) return true;
    if (this.consenting) return false;
    const answer = await new Promise<boolean | 'stopped'>((done) => {
      const timer = new AbortController();
      const end = (allow: boolean | 'stopped'): void => {
        if (this.consenting?.answer !== end) return;
        this.consenting = undefined;
        timer.abort();
        signal.removeEventListener('abort', cancel);
        if (allow === true) this.parts.agree?.(company);
        this.set(this.run ? { consent: undefined, status: 'working' } : { consent: undefined, status: 'idle' });
        done(allow);
      };
      const cancel = (): void => end('stopped');
      this.consenting = { company, answer: end };
      signal.addEventListener('abort', cancel, { once: true });
      this.set({ status: 'asking', consent: { company } });
      void this.sleep(CONFIRM_CAP_MS, timer.signal).then(() => end(false));
    });
    return answer === true;
  }

  /** A Live run's confirm pill is up: nothing else starts or changes until the person answers. */
  liveAsking(): boolean { return !!this.run?.live && !!this.confirming; }

  /** Ask whether `company` may receive the screen; no countdown, and a stop answers. */
  private askConsent(run: Run, company: string): Promise<boolean | 'stopped'> {
    return new Promise((done) => {
      const answer = (allow: boolean | 'stopped'): void => {
        if (this.consenting?.answer !== answer) return;
        this.consenting = undefined;
        if (allow === true) this.parts.agree?.(company);
        this.set({ consent: undefined, status: 'thinking' });
        done(allow);
      };
      this.consenting = { company, answer };
      this.set({ status: 'asking', consent: { company } });
      this.parts.cursor?.state('waiting');
      if (this.stopped(run)) answer('stopped');
    });
  }

  /** The mode for the next run (a run's mode never changes while it runs). */
  mode(mode: HeyAppuMode): HeyAppuState {
    if (this.liveAsking()) throw new RpcError('busy', 'Hey Appu is waiting for your answer.');
    this.nextMode = this.clampMode(mode);
    if (!this.run) this.set({ mode: this.nextMode });
    return this.get();
  }

  drawn(feedback: HeyAppuDrawFeedback): void {
    this.feedback.push(feedback);
    if (this.feedback.length > 8) this.feedback.shift();
  }

  /** What happened to the drawings since the planner last heard, in words for its next turn. */
  private drawnWords(): string[] {
    const out = this.feedback.map((f) => {
      const n = f.ids?.length ?? 0;
      const some = n ? `${n} of your drawing${n === 1 ? '' : 's'}` : 'your drawings';
      switch (f.kind) {
        case 'cleared': return 'The person cleared your drawings.';
        case 'dismissed': return `The person dismissed ${some}.`;
        case 'moved': return `The person moved ${some}.`;
        case 'paused': return 'The person paused your drawings.';
        case 'resumed': return 'The person resumed your drawings.';
        default: return `${n ? `${n} drawing${n === 1 ? ' was' : 's were'}` : 'Drawings were'} not shown (over a password field, off screen, or past the limit).`;
      }
    });
    this.feedback = [];
    return out;
  }

  /** Drive only when Settings allows it; otherwise Background. */
  private clampMode(mode: HeyAppuMode): HeyAppuMode {
    return mode === 'drive' && !this.parts.settings().driveAllowed ? 'background' : mode;
  }

  private set(patch: Partial<HeyAppuState>): void {
    const was = this.st;
    const next = { ...this.st, ...patch } as HeyAppuState & Record<string, unknown>;
    for (const k of Object.keys(patch)) if ((patch as Record<string, unknown>)[k] === undefined) delete next[k];
    this.st = next;
    if (was.status !== next.status) this.parts.log?.info(`hey appu: ${was.status} -> ${next.status}`, next.runId ? { runId: next.runId } : undefined);
    if (next.result && next.result !== was.result) this.parts.log?.[next.result.status === 'done' || next.result.status === 'answered' ? 'info' : 'warn']('hey appu: run ended', { status: next.result.status, ...(next.result.message ? { message: next.result.message } : {}) });
    this.parts.emit('heyAppu.state', this.get());
  }

  private helperEvent(e: HelperEvent): void {
    switch (e.kind) {
      case 'escape': if (this.run || e.count === 2) this.stop(e.count === 2); return;
      case 'takeover':
        if (this.run?.mode === 'drive') { this.stop(); this.set({ paused: { reason: 'took-over' } }); }
        return;
      case 'frame': {
        this.parts.frames.push(e.frame);
        // only a frame the store took and would plan on (blacked out, not held) goes on to Live
        const f = this.parts.frames.latest();
        if (f && f.meta.seq === e.frame.meta.seq) for (const l of this.frameListeners) l(f);
        return;
      }
      case 'focus': this.focus = e.report; return;
      case 'tap':
        if (!e.on && (e.reason === 'elevated' || e.reason === 'no-global-input')) { if (this.st.stopBlind !== e.reason) this.set({ stopBlind: e.reason }); }
        else if (this.st.stopBlind) this.set({ stopBlind: undefined });
        return;
      default: return;
    }
  }

  /* ---------- a run ---------- */

  private async begin(req: Request): Promise<void> {
    const settings = this.parts.settings();
    const mode = this.clampMode(req.opts?.mode ?? this.nextMode ?? settings.mode);
    const run: Run = { id: req.runId, request: req.text, gen: this.gen, mode, ctl: new AbortController(), steps: [], typedLine: '' };
    this.run = run;
    this.held.clear();
    this.set({
      status: 'thinking', mode, runId: run.id, request: { text: req.text, origin: req.origin, at: req.at }, heard: undefined, instant: undefined,
      steps: [], confirm: undefined, consent: undefined, answer: undefined, handoff: undefined, paused: undefined, result: undefined,
    });
    this.parts.cursor?.state('thinking');
    let result: PlannerResult | { status: HeyAppuRunStatus; message?: string; answer?: string; fix?: HeyAppuFix };
    try {
      result = await this.go(run, req);
    } catch (e) {
      this.parts.log?.error('hey appu: run failed', errorText(e));
      result = { status: 'failed', message: runMessage('failed', errorText(e)) };
    }
    if (run.ctl.signal.aborted && result.status !== 'handed-off') result = { status: 'stopped' };
    await this.finish(run, result);
    try {
      const message = result.message ?? runMessage(result.status);
      this.parts.onRun?.({
        runId: run.id, request: { text: req.text, origin: req.origin, at: req.at }, mode, endedAt: this.parts.clock.now(),
        result: { status: result.status, ...(message ? { message } : {}), ...(result.answer ? { answer: result.answer } : {}) },
        ...('turns' in result ? { turns: result.turns } : {}), ...(run.choice?.planners[0] ? { model: run.choice.planners[0].label } : {}), ...(run.app ? { app: run.app } : {}),
      });
    } catch { /* a record that can't be kept never ends a run */ }
  }

  private async go(run: Run, req: Request): Promise<PlannerResult | { status: HeyAppuRunStatus; message?: string; answer?: string; fix?: HeyAppuFix }> {
    const { parts } = this;
    const task = this.tasks.add(req.text, req.origin === 'outside' ? 'model' : 'person', true);
    this.set({ tasks: this.tasks.list() });
    const opened = await this.open(run);
    if (!opened.ok) return opened.result;
    const { frame } = opened;
    const lead = req.opts?.lead ?? parts.lead?.({ text: req.text, origin: req.origin, mode: run.mode });
    const instant = lead ? null : parts.matchInstant(req.text, {
      platform: parts.platform,
      ...(req.pointer && frame ? { pointer: { x: Math.round((req.pointer.x - frame.meta.origin.x) / frame.meta.scale), y: Math.round((req.pointer.y - frame.meta.origin.y) / frame.meta.scale) } } : {}),
      ...(frame ? { frame: { width: frame.meta.width, height: frame.meta.height } } : {}),
      ...(this.lastScroll && parts.clock.now() - this.lastScroll.at < HEY_APPU_LIMITS.scrollRepeatMs ? { lastScroll: this.lastScroll } : {}),
      now: parts.clock.now(),
    });
    if (instant?.kind === 'stop') { this.tasks.stop([task.id]); return { status: 'stopped' }; }
    if (instant?.kind === 'refused') return { status: 'denied', message: runMessage('denied', instant.reason) };
    if (!instant && !lead && parts.route && (req.origin === 'voice' || req.origin === 'typed')) {
      const route = await this.route(run, req.text, this.focus?.app);
      if (run.ctl.signal.aborted) return { status: 'stopped' };
      if (route.lane === 'bot' && parts.handoff && (run.mode === 'background' || run.mode === 'drive')) {
        const to = await parts.handoff(req.text, route.botId, run.ctl.signal);
        this.set({ handoff: to });
        return { status: 'handed-off' };
      }
      if (route.lane === 'answer' && run.mode !== 'guide') {
        run.mode = this.clampMode('guide');
        this.set({ mode: run.mode });
      }
    }
    const busy = this.hold(run);
    if (busy) return busy;
    let heard: string[] | undefined;
    let request = req.text;
    if (lead) {
      this.set({ status: 'working' });
      let index = 0;
      const led = await lead({
        runId: run.id, mode: run.mode, signal: run.ctl.signal, frames: parts.frames, elements: parts.elements,
        dispatch: (line, origin, f, element) => {
          const i = index++;
          return this.dispatch(run, { id: `${run.id}.l.${i}`, runId: run.id, turn: 0, index: i, line, raw: formatLine(line), origin, frameSeq: f.meta.seq, ...(element ? { element } : {}) }, f);
        },
      });
      if (!('plan' in led)) return led;
      heard = led.plan;
      if (led.request) run.request = request = led.request.slice(0, HEY_APPU_LIMITS.typedLineChars);
    }
    if (instant?.kind === 'lines') {
      this.set({ status: 'working', instant: instant.chip });
      if (!frame) return { status: 'failed', message: runMessage('failed', 'no picture of the screen yet') };
      for (const [index, line] of instant.lines.entries()) {
        const cmd: HeyAppuCommand = { id: `${run.id}.0.${index}`, runId: run.id, turn: 0, index, line, raw: line.verb, origin: 'instant', frameSeq: frame.meta.seq };
        const out = await this.dispatch(run, cmd, frame);
        if (out.kind === 'sent' && line.verb === 'scroll') this.lastScroll = { line, at: parts.clock.now() };
        if (out.kind === 'denied') return { status: 'denied', message: runMessage('denied', out.reason) };
        if (out.kind === 'declined') return { status: 'denied', message: 'You said no.' };
        if (out.kind === 'refused') return { status: 'failed', message: runMessage('failed', out.refusal) };
        if (out.kind === 'failed') return { status: 'failed', message: runMessage('failed', out.message) };
        if (out.kind === 'skipped') return { status: 'stopped' };
      }
      return { status: 'done' };
    }
    const models = req.opts?.models ?? parts.models;
    let choice = await models.resolve();
    const consent = await this.agree(run, [...(choice.needsConsent ?? []), ...choice.planners.map((p) => p.company)]);
    if (consent === 'stopped') return { status: 'stopped' };
    if (consent.allowed) choice = await models.resolve();
    run.choice = choice;
    let planners = choice.planners.filter((p) => this.agreed(p.company));
    if (planners[0]?.demo) {
      /* the Demo model is scripted: it plans alone and never acts */
      planners = [planners[0]];
      if (run.mode !== 'dry-run') { run.mode = 'dry-run'; run.release?.(); run.release = undefined; }
    } else planners = planners.filter((p) => !p.demo);
    if (!planners.length) return consent.asked ? { status: 'denied', message: 'You said no.' } : { status: 'model-failed', message: NO_PLANNER, fix: 'sign-in' };
    this.set({ mode: run.mode, screenTo: planners[0]!.company, slow: planners[0]!.slow ? true : undefined, ...(choice.fallback ? { fallback: choice.fallback } : {}) });
    const limits = parts.settings().limits;
    return runPlanner({
      clock: parts.clock, createParser: parts.createParser, frames: parts.frames, elements: parts.elements,
      dispatch: (cmd, f, clocks) => this.dispatch(run, cmd, f, clocks),
      heard: () => this.drawnWords(),
      ...(parts.context ? { context: (app?: { name: string }) => parts.context!({ mode: run.mode, request, origin: req.origin, ...(app ? { app } : {}) }) } : {}),
      held: () => [...this.held],
      target: () => { const t = parts.frames.latest() && this.focus?.app; return t ? { name: t.name } : undefined; },
      sleep: this.sleep,
      events: {
        thinking: () => { this.set({ status: 'thinking' }); parts.cursor?.state('thinking'); },
        say: (text) => this.set({ answer: { text, spoken: parts.settings().speak } }),
        tasks: () => this.set({ tasks: this.tasks.list() }),
        held: (on) => this.set(on ? { status: 'paused', paused: { reason: 'frames-held' } } : { status: 'working', paused: undefined }),
        fallback: (label) => this.set({ fallback: label }),
      },
    }, {
      runId: run.id, request, mode: run.mode, platform: parts.platform,
      limits: {
        turns: limits?.turns ?? (run.mode === 'drive' ? HEY_APPU_LIMITS.driveTurns : HEY_APPU_LIMITS.turns),
        ms: (limits?.seconds ?? HEY_APPU_LIMITS.runSeconds) * 1000,
      },
      planners, decider: choice.decider, tasks: this.tasks, signal: run.ctl.signal, ...(heard?.length ? { feedback: heard } : {}),
    });
  }

  /** The router's lane, within `ROUTE_MS`; a slow or failed router sends the request to the fast lane. */
  private async route(run: Run, text: string, app: HeyAppuAppRef | undefined): Promise<Route> {
    const ctl = new AbortController();
    const stop = (): void => ctl.abort();
    run.ctl.signal.addEventListener('abort', stop, { once: true });
    try {
      return await Promise.race([
        this.parts.route!.route(text, app, ctl.signal).catch(() => QUICK),
        this.sleep(ROUTE_MS, ctl.signal).then(() => QUICK),
      ]);
    } finally {
      ctl.abort();
      run.ctl.signal.removeEventListener('abort', stop);
    }
  }

  /** Private mode's app, the tap and the stream for a run, then its first frame. */
  private async open(run: Run): Promise<{ ok: true; frame: Frame | undefined } | { ok: false; result: Ended }> {
    const { parts } = this;
    const settings = parts.settings();
    let only: HeyAppuAppRef | undefined;
    if (settings.privateApp) {
      const setting = settings.privateApp;
      const name = (setting.includes('/') ? setting.split('/').filter(Boolean).pop()?.replace(/\.app$/i, '') : setting.split('.').pop()) || setting;
      const got = parts.resolvePrivate ? await parts.resolvePrivate(settings.privateApp) : undefined;
      if (!got) return { ok: false, result: { status: 'failed', message: "Private mode isn't ready on this computer." } };
      if (!got.ok) return { ok: false, result: { status: 'failed', message: got.reason === 'ambiguous' ? `More than one ${name} is open.` : got.reason === 'no-window' ? `${name} has no window.` : `Open ${name} first.` } };
      only = got.app;
    }
    await parts.helper.startTap(settings.tolerance);
    parts.frames.restart?.();
    await parts.helper.startStream({ seeAppu: settings.seeAppu, ...(only ? { private: only } : {}) });
    if (run.ctl.signal.aborted) return { ok: false, result: { status: 'stopped' } };
    if (this.st.stopBlind === 'no-global-input' && (run.mode === 'background' || run.mode === 'drive')) return { ok: false, result: { status: 'denied', message: "Esc can't stop Hey Appu here" } };
    return { ok: true, frame: parts.frames.latest() ?? await parts.frames.after(0, 1_000, run.ctl.signal) };
  }

  /** The computer held for a run that acts (one actor at a time); why not, when another holds it. */
  private hold(run: Run): Ended | undefined {
    if (run.mode === 'guide' || run.mode === 'dry-run') return undefined;
    const got = this.parts.lease.acquire({ kind: 'heyAppu', name: 'Hey Appu' });
    if (!got.ok) return { status: 'busy', message: runMessage('busy', got.holder.name) };
    run.release = got.release;
    return undefined;
  }

  private agreed(company: string): boolean {
    return company === ON_THIS_COMPUTER || this.parts.settings().consent.some((c) => c.company === company);
  }

  /** Asks the person about each of `companies` not yet agreed to receive the screen: how many were asked, and whether any was allowed. */
  private async agree(run: Run, companies: readonly string[]): Promise<{ asked: number; allowed: boolean } | 'stopped'> {
    const ask = [...new Set(companies)].filter((c) => !this.agreed(c));
    let allowed = false;
    for (const company of ask) {
      const allow = await this.askConsent(run, company);
      if (allow === 'stopped') return 'stopped';
      allowed ||= allow;
    }
    return { asked: ask.length, allowed };
  }

  /**
   * A Live mode run: a realtime voice call (`callCompany` hears the person and sees the screen) that acts through this
   * session. It holds the computer like any run, asks consent for the call's company before anything leaves the
   * computer, and lasts until `end` or a stop. Its lines come through `host.dispatch`, the same path as every line.
   */
  async beginLive(callCompany: string): Promise<LiveStart> {
    if (this.run) return { ok: false, status: 'busy', message: 'Hey Appu is busy.' };
    const { parts } = this;
    const mode = this.clampMode(this.nextMode ?? parts.settings().mode);
    const at = parts.clock.now();
    const run: Run = { id: `ha${Date.now().toString(36)}${(++this.runs).toString(36)}`, request: 'Live', gen: this.gen, mode, ctl: new AbortController(), steps: [], typedLine: '', live: true };
    this.run = run;
    this.held.clear();
    this.set({
      status: 'thinking', mode, runId: run.id, request: { text: 'Live', origin: 'voice', at }, heard: undefined, instant: undefined,
      steps: [], confirm: undefined, consent: undefined, answer: undefined, handoff: undefined, paused: undefined, result: undefined,
    });
    parts.cursor?.state('thinking');
    let ended!: (result: Ended) => void;
    const over = new Promise<Ended>((done) => { ended = done; });
    run.ctl.signal.addEventListener('abort', () => ended({ status: 'stopped' }), { once: true });
    this.idle = (async () => {
      let result = await over;
      if (run.ctl.signal.aborted) result = { status: 'stopped' };
      await this.finish(run, result);
    })();
    const refuse = (result: Ended): LiveStart => { ended(result); return { ok: false, status: result.status, message: result.message ?? runMessage(result.status) ?? 'Live mode could not start.' }; };
    let grounder: PlannerModel | undefined;
    try {
      const opened = await this.open(run);
      if (!opened.ok) return refuse(opened.result);
      const busy = this.hold(run);
      if (busy) return refuse(busy);
      let choice = await parts.models.resolve();
      const consent = await this.agree(run, [callCompany, ...(choice.needsConsent ?? []), ...choice.planners.map((p) => p.company)]);
      if (consent === 'stopped' || run.ctl.signal.aborted) return refuse({ status: 'stopped' });
      if (!this.agreed(callCompany)) return refuse({ status: 'denied', message: 'You said no.' });
      if (consent.allowed) choice = await parts.models.resolve();
      run.choice = choice;
      grounder = choice.planners.find((p) => this.agreed(p.company));
    } catch (e) {
      return refuse({ status: 'failed', message: runMessage('failed', errorText(e)) });
    }
    this.set({ status: 'working', screenTo: callCompany, slow: undefined });
    parts.cursor?.state('working');
    const host: LiveHost = {
      runId: run.id, platform: parts.platform, clock: parts.clock, frames: parts.frames, elements: parts.elements, createParser: parts.createParser,
      tasks: this.tasks, signal: run.ctl.signal,
      decider: () => run.choice?.decider,
      onFrame: (listener) => { this.frameListeners.add(listener); return () => { this.frameListeners.delete(listener); }; },
      dispatch: (cmd, frame) => this.dispatch(run, cmd, frame),
      confirming: () => this.run === run && !!this.confirming,
      say: (text) => { if (this.run === run) this.set({ answer: { text: text.slice(0, HEY_APPU_LIMITS.answerChars), spoken: parts.settings().speak } }); },
      tasksChanged: () => { if (this.run === run) this.set({ tasks: this.tasks.list() }); },
      heard: (text) => { if (this.run === run) this.set({ heard: text.slice(-2_000) }); },
      sleep: this.sleep,
    };
    return {
      ok: true, host, ...(grounder ? { grounder } : {}),
      call: (callId) => { if (this.run === run) this.set({ live: { callId } }); },
      end: (result) => ended(result ?? { status: 'done' }),
    };
  }

  private async finish(run: Run, result: { status: HeyAppuRunStatus; message?: string; answer?: string; fix?: HeyAppuFix }): Promise<void> {
    await this.parts.helper.release(this.gen).catch(() => undefined);
    this.held.clear();
    run.release?.();
    const task = this.tasks.active();
    if (task) { if (result.status === 'done' || result.status === 'answered') this.tasks.done(task.id); else this.tasks.stop([task.id]); }
    const status: HeyAppuStatus = result.status === 'done' ? 'done'
      : result.status === 'answered' || result.status === 'asked' ? 'answer'
      : result.status === 'handed-off' ? 'handed-off'
      : result.status === 'stopped' ? (this.st.paused ? 'paused' : 'idle')
      : 'error';
    this.run = undefined;
    const message = result.message ?? runMessage(result.status);
    this.set({
      status, confirm: undefined, consent: undefined, live: undefined, tasks: this.tasks.list(),
      result: { status: result.status, ...(message ? { message } : {}), ...(result.fix ? { fix: result.fix } : {}) },
      ...(result.answer ? { answer: { text: result.answer, spoken: this.parts.settings().speak } } : {}),
    });
    this.parts.cursor?.state(status === 'error' ? 'error' : status === 'done' ? 'done' : 'idle');
    const next = this.queue.shift();
    if (next) { this.idle = this.begin(next); return; }
    if (!this.run) await Promise.all([this.parts.helper.stopStream(), this.parts.helper.stopTap()]).catch(() => undefined);
  }

  /* ---------- one line on its way to the computer ---------- */

  private step(run: Run, cmd: HeyAppuCommand, state: HeyAppuStep['state']): void {
    const at = this.parts.clock.now();
    const i = run.steps.findIndex((s) => s.cmdId === cmd.id);
    if (i >= 0) run.steps[i] = { ...run.steps[i]!, state, at };
    else run.steps.push({ cmdId: cmd.id, label: stepLabel(cmd.line, cmd.element), verb: cmd.line.verb, state, at });
    if (run.steps.length > STEPS) run.steps.splice(0, run.steps.length - STEPS);
    this.set({ steps: [...run.steps] });
  }

  private safety(event: HeyAppuSafety): void {
    this.parts.emit('heyAppu.safety', event);
    this.parts.cursor?.safety(event);
  }

  /** A command id seen before is dropped; ids are remembered for the last `dedupWindow`. */
  private fresh(id: string): boolean {
    if (this.idSet.has(id)) return false;
    this.ids.push(id);
    this.idSet.add(id);
    if (this.ids.length > HEY_APPU_LIMITS.dedupWindow) this.idSet.delete(this.ids.shift()!);
    return true;
  }

  private stopped(run: Run): boolean { return run.gen !== this.gen || run.ctl.signal.aborted; }

  /** One line on its way, and its record once settled (`clocks`: the planner's part of its time). */
  private async dispatch(run: Run, cmd: HeyAppuCommand, frame: Frame, clocks: HeyAppuClocks = {}): Promise<LineOutcome> {
    const trace: Trace = {};
    const outcome = await this.pass(run, cmd, frame, trace);
    try {
      this.parts.onLine?.({
        runId: run.id, cmd, outcome, ...(trace.verdict ? { verdict: trace.verdict } : {}), ...(trace.table ? { table: trace.table } : {}),
        clocks: { ...clocks, ...(trace.check !== undefined ? { check: trace.check } : {}), ...(trace.person !== undefined ? { person: trace.person } : {}), ...(trace.act !== undefined ? { act: trace.act } : {}) },
      });
    } catch { /* a record that can't be kept never stops a line */ }
    return outcome;
  }

  /** The mode, the gate, the confirm pill, the stop check, then the send. */
  private async pass(run: Run, cmd: HeyAppuCommand, frame: Frame, trace: Trace): Promise<LineOutcome> {
    const { parts } = this;
    const now = (): number => parts.clock.now();
    if (!this.fresh(cmd.id)) return { kind: 'skipped' };
    this.step(run, cmd, 'planned');
    if (this.stopped(run)) { this.step(run, cmd, 'skipped'); return { kind: 'skipped' }; }
    const { line } = cmd;
    if (run.mode === 'guide' && !heyAppuGuideAllows(line)) {
      this.step(run, cmd, 'denied');
      return { kind: 'denied', reason: GATE_WORDS.guide };
    }
    const land = landing(line, cmd.element);
    const target = land.at ? toPoint(frame, land.at.x, land.at.y) : undefined;
    const table = cmd.frameSeq !== undefined ? await parts.elements.forFrame(cmd.frameSeq, 0, run.ctl.signal).catch(() => undefined) : undefined;
    if (table) trace.table = table;
    run.app ??= table?.app.name ?? this.focus?.app.name;
    let verdict: HeyAppuVerdict = { cmdId: cmd.id, outcome: 'allow', reason: 'no-effect' };
    let asked = false;
    if (heyAppuActs(line)) {
      this.step(run, cmd, 'checking');
      this.safety({ cmdId: cmd.id, phase: 'started', ...(target ? { target } : {}) });
      const checking = now();
      try {
        verdict = await parts.gate.check(cmd, this.gateContext(run, frame, table));
      } catch {
        verdict = { cmdId: cmd.id, outcome: 'confirm', reason: 'no-answer' };
      }
      trace.check = now() - checking;
      trace.verdict = verdict;
      if (verdict.outcome === 'deny') {
        this.safety({ cmdId: cmd.id, phase: 'finished', verdict, withdrawn: true });
        this.step(run, cmd, 'denied');
        return { kind: 'denied', reason: GATE_WORDS[verdict.reason] };
      }
      if (verdict.outcome === 'confirm') {
        if (this.stopped(run)) { this.step(run, cmd, 'skipped'); return { kind: 'skipped' }; }
        this.step(run, cmd, 'asking');
        const asking = now();
        const answer = await this.ask(run, cmd, verdict, target);
        trace.person = now() - asking;
        if (answer === 'stopped' || this.stopped(run)) {
          this.safety({ cmdId: cmd.id, phase: 'finished', verdict, withdrawn: true });
          this.step(run, cmd, 'skipped');
          return { kind: 'skipped' };
        }
        if (!answer) {
          this.safety({ cmdId: cmd.id, phase: 'finished', verdict, withdrawn: true });
          this.step(run, cmd, 'denied');
          return { kind: 'declined' };
        }
        asked = true;
      }
    }
    if (this.stopped(run)) { this.step(run, cmd, 'skipped'); return { kind: 'skipped' }; }
    if (heyAppuActs(line)) {
      const again = parts.gate.recheck(cmd, verdict, this.gateContext(run, frame, table));
      trace.verdict = again;
      if (again.outcome === 'deny' || (again.outcome === 'confirm' && !asked)) {
        this.safety({ cmdId: cmd.id, phase: 'finished', verdict: again, withdrawn: true });
        this.step(run, cmd, 'denied');
        return { kind: 'denied', reason: GATE_WORDS[again.reason] };
      }
      this.safety({ cmdId: cmd.id, phase: 'finished', verdict: again });
    }
    this.step(run, cmd, 'running');
    this.set({ status: 'working' });
    parts.cursor?.state('working');
    const sending = now();
    const out = await this.send(run, cmd, frame, land, table, verdict);
    trace.act = now() - sending;
    this.step(run, cmd, out.kind === 'sent' ? 'done' : out.kind === 'skipped' ? 'skipped' : 'failed');
    if (out.kind === 'sent') this.track(run, line);
    run.previous = line;
    return out;
  }

  private gateContext(run: Run, frame: Frame, table: HeyAppuElementTable | undefined) {
    const s = this.parts.settings();
    return {
      mode: run.mode, platform: this.parts.platform, confirmations: s.confirmations, level: this.parts.level?.() ?? 'auto',
      held: [...this.held], ...(this.focus ? { focus: this.focus } : {}), frame: frame.meta, ...(table ? { table } : {}),
      typedLine: run.typedLine, ...(run.previous ? { previous: run.previous } : {}),
      request: run.request, images: [{ mime: 'image/jpeg' as const, data: Buffer.from((this.parts.frames.latest() ?? frame).jpeg).toString('base64') }],
      decider: run.choice?.decider ?? { name: 'none', decide: async () => [] }, signal: run.ctl.signal,
    };
  }

  /** The confirm pill: the person's Yes or No, No when its time runs out, 'stopped' on a stop. */
  private ask(run: Run, cmd: HeyAppuCommand, verdict: HeyAppuVerdict, target: HeyAppuPoint | undefined): Promise<boolean | 'stopped'> {
    const countdownS = this.parts.settings().countdownS;
    /* the island counts down (and holds while the pointer is on the pill) and answers No itself; this is only the cap */
    const confirm: HeyAppuConfirm = {
      confirmId: `${cmd.id}.c`, cmdId: cmd.id, summary: stepLabel(cmd.line, cmd.element).slice(0, 200), reason: verdict.reason, countdownS,
      startedAt: this.parts.clock.now(), ...(target ? { target } : {}),
    };
    this.parts.cursor?.state('waiting');
    return new Promise((done) => {
      const timer = new AbortController();
      const answer = (allow: boolean | 'stopped'): void => {
        if (this.confirming?.confirm !== confirm) return;
        this.confirming = undefined;
        timer.abort();
        this.set({ confirm: undefined, status: 'working' });
        done(allow);
      };
      this.confirming = { confirm, answer };
      this.set({ status: 'asking', confirm });
      void this.sleep(CONFIRM_CAP_MS, timer.signal).then(() => answer(false));
      if (this.stopped(run)) answer('stopped');
    });
  }

  /** What the line does: posted by the helper, drawn, copied, handed to a bot, or (dry run) only recorded. */
  private async send(run: Run, cmd: HeyAppuCommand, frame: Frame, land: ReturnType<typeof landing>, table: HeyAppuElementTable | undefined, verdict: HeyAppuVerdict): Promise<LineOutcome> {
    const { parts } = this;
    const { line } = cmd;
    const now = (): number => parts.clock.now();
    if (run.mode === 'dry-run') return { kind: 'sent', at: now() };
    switch (line.verb) {
      case 'point': case 'elPoint': case 'draw': {
        const written = line.verb === 'draw' ? line.drawing
          : line.verb === 'point' ? { shape: 'label' as const, at: { x: line.x, y: line.y }, text: line.label || '•' }
          : { shape: 'label' as const, at: { el: line.el }, text: line.label || '•' };
        const drawing = placeDrawing(written, frame.meta, (n) => table?.rows.find((r) => r.n === n));
        if (!drawing) return { kind: 'denied', reason: "that element isn't in this turn's list" };
        const secure = frame.meta.secure?.map((r) => placeRect(r, frame.meta));
        parts.draw?.show({ op: 'add', id: cmd.id, drawing, displayId: frame.meta.displayId, runId: run.id, turn: cmd.turn, ...(secure?.length ? { secure } : {}) });
        return { kind: 'sent', at: now() };
      }
      case 'copy': {
        const image = await parts.frames.crop(parts.frames.latest() ?? frame, line.rect, false);
        await parts.helper.copyImage(new Uint8Array(Buffer.from(image.data, 'base64')));
        return { kind: 'sent', at: now() };
      }
      case 'handoff': {
        if (!parts.handoff) return { kind: 'failed', message: "handing to a bot isn't ready yet" };
        const to = await parts.handoff(line.text, line.to, run.ctl.signal);
        this.set({ handoff: to });
        return { kind: 'handed-off' };
      }
      default: {
        if (this.stopped(run)) return { kind: 'skipped' };
        const res = await parts.helper.send({
          cmd, mode: run.mode, gen: run.gen,
          ...(table ? { app: table.app } : this.focus ? { app: this.focus.app } : {}),
          ...(land.at ? { at: toPoint(frame, land.at.x, land.at.y) } : {}),
          ...(land.to ? { to: toPoint(frame, land.to.x, land.to.y) } : {}),
          ...(cmd.element ? { element: cmd.element } : {}),
          ...(verdict.reason === 'fast-path' ? { axOnly: true } : {}),
        });
        if (res.ok) return { kind: 'sent', at: res.at };
        if (res.refused === 'stopped') return { kind: 'skipped' };
        if (res.refused) return { kind: 'refused', refusal: res.refused };
        return { kind: 'failed', message: 'the computer did not take the step' };
      }
    }
  }

  /** Held keys and the typed line, from what was actually sent. */
  private track(run: Run, line: HeyAppuLine): void {
    if (line.verb === 'hold') this.held.add(line.key === 'mouse' ? `mouse ${line.button ?? 'left'}` : line.key);
    else if (line.verb === 'release') {
      if (line.key === 'all') this.held.clear();
      else this.held.delete(line.key === 'mouse' ? `mouse ${line.button ?? 'left'}` : line.key);
    } else if (line.verb === 'type' || line.verb === 'elType') run.typedLine = (run.typedLine + line.text).slice(-HEY_APPU_LIMITS.typedLineChars);
    else if (line.verb === 'press' && (line.keys.at(-1) === 'return' || line.keys.at(-1) === 'enter')) run.typedLine = '';
  }
}
