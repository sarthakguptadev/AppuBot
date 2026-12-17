/**
 * The planner loop: one run of a request, turn by turn. Each turn shows the model the newest frame and the app's
 * element table, streams its reply, and dispatches each line the moment it ends while the model keeps writing. The
 * session owns what happens to a dispatched line (the mode, the gate, the confirm pill, the stop check, the send);
 * this loop owns the turn: what the model hears, when the run is done, stuck, asking, out of turns or out of time.
 */
import {
  HEY_APPU_LIMITS, HEY_APPU_THRESHOLDS, HEY_APPU_TIMEOUTS, heyAppuActs,
  type HeyAppuClocks, type HeyAppuCommand, type HeyAppuElementTable, type HeyAppuImage, type HeyAppuLine, type HeyAppuMode, type HeyAppuPlatform,
  type HeyAppuFix, type HeyAppuRect, type HeyAppuRunStatus,
} from '@appubot/protocol';
import {
  PlannerError,
  type Clock, type CreateLineParser, type Decider, type ElementStore, type Frame, type FrameStore, type ParsedLine, type PlannerModel,
  type SendRefusal,
} from './contracts';
import { errorText, runMessage } from './messages';
import { systemPrompt, turnText, type ContextBlock } from './prompt';
import { StreamGuard } from './streamGuard';
import type { TaskList } from './tasks';

/** What became of one dispatched line, as the session reports it. */
export type LineOutcome =
  /** it ran (in a dry run: it was recorded) */
  | { kind: 'sent'; at: number }
  /** the gate refused it (its reason in our words) */
  | { kind: 'denied'; reason: string }
  /** the person said no, or the pill ran out */
  | { kind: 'declined' }
  /** the helper posted nothing (Background and dry run recover from it) */
  | { kind: 'refused'; refusal: SendRefusal }
  /** stopped before it was sent, or a repeat of a command id already sent */
  | { kind: 'skipped' }
  | { kind: 'handed-off' }
  | { kind: 'failed'; message: string };

export interface PlannerDeps {
  clock: Clock;
  createParser: CreateLineParser;
  frames: FrameStore;
  elements: ElementStore;
  /** the session's path for a line: dedup, mode, gate, confirm, the stop check, the send (`clocks`: the turn's part of its time) */
  dispatch(cmd: HeyAppuCommand, frame: Frame, clocks?: HeyAppuClocks): Promise<LineOutcome>;
  /** keys and buttons our own lines hold now */
  held(): readonly string[];
  /** the app that gets the input, and its front window's title */
  target(): { name: string; window?: string } | undefined;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  /** what the planner should hear at the start of a turn (what the person did to its drawings) */
  heard?(): string[];
  /** what the model should keep in mind this turn, for the app that gets the input (memory, earlier tasks, its notes) */
  context?(app?: { name: string }): readonly ContextBlock[];
  events?: PlannerEvents;
}

export interface PlannerEvents {
  /** a turn's request went to the model */
  thinking?(turn: number): void;
  say?(text: string): void;
  tasks?(): void;
  /** frames are held (a password field may show): the run waits */
  held?(on: boolean): void;
  /** the run moved to the next model after the person's pick failed */
  fallback?(label: string): void;
}

export interface PlannerRun {
  runId: string;
  request: string;
  mode: HeyAppuMode;
  platform: HeyAppuPlatform;
  /** turns, and the run's time in ms */
  limits: { turns: number; ms: number };
  /** the planner first, then its fallbacks in order */
  planners: readonly PlannerModel[];
  decider: Decider;
  tasks: TaskList;
  signal: AbortSignal;
  /** what the first turn hears before anything else (a routine that handed its rest over) */
  feedback?: readonly string[];
}

export interface PlannerResult {
  status: HeyAppuRunStatus;
  message?: string;
  /** what the model said (`say`), or its done summary for an answer */
  answer?: string;
  turns: number;
  /** the model the run ended on, when it wasn't the person's pick */
  fallback?: string;
  /** what the person can do about it (a model that turned the sign-in down: sign in again) */
  fix?: HeyAppuFix;
}

const REFUSALS: Record<SendRefusal, string> = {
  'no-target': 'there is no app to act in: open it first with open "Name"',
  'off-target': "that point is outside the app's windows",
  'not-found': 'nothing by that name could be opened',
  disabled: 'that element is disabled',
  'background-focus': 'the app would not take focus in the background: press the field first',
  'stale-element': "that element changed: use this turn's list",
  changed: 'the screen changed before it ran',
  stopped: 'it was stopped',
  unsupported: "that line can't run here",
};

/** Lines the loop handles itself; every other line goes to the session. */
const OWN = new Set<HeyAppuLine['verb']>(['say', 'done', 'note', 'task', 'inspect', 'wait']);
/** Lines that leave the screen to show, rather than change: a Guide turn that shows something has answered. */
const SHOWS = new Set<HeyAppuLine['verb']>(['say', 'point', 'elPoint', 'draw']);

const toImage = (jpeg: Uint8Array): HeyAppuImage => ({ mime: 'image/jpeg', data: Buffer.from(jpeg).toString('base64') });
const share = (r: HeyAppuRect | undefined, f: Frame): number => (r ? (r.w * r.h) / (f.meta.width * f.meta.height) : 0);

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => {
  if (signal.aborted || ms <= 0) { done(); return; }
  const t = setTimeout(finish, ms);
  function finish(): void { clearTimeout(t); signal.removeEventListener('abort', finish); done(); }
  signal.addEventListener('abort', finish, { once: true });
});

class RunOver extends Error {
  constructor(readonly result: Omit<PlannerResult, 'turns'>) { super(result.status); }
}

interface Turn {
  n: number;
  frame: Frame;
  table?: HeyAppuElementTable;
  model: PlannerModel;
  ctl: AbortController;
  over: boolean;
  verbs: Set<HeyAppuLine['verb']>;
  /** acting lines written this turn, in the model's words (typed text never echoed in feedback) */
  actions: string[];
  skippedRepeats: number;
  /** lines that ran, of any kind */
  ran: number;
  sent: number;
  /** the gate refused a line */
  denied: boolean;
  /** the helper posted nothing for a line (Background and dry run recover) */
  refused: boolean;
  done?: string;
  /** the last acting line that ran, and when */
  last?: { line: HeyAppuLine; written: string; at: number };
  hold?: Promise<boolean>;
  /** when the turn's request went, and its first piece came back */
  sentAt: number;
  firstAt?: number;
}

/** One run of a request: turns until done, asked, stuck, stopped, or out of turns or time. */
export class PlannerLoop {
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private feedback: string[] = [];
  private done: string[] = [];
  private said: string[] = [];
  private closeUp?: { image: HeyAppuImage; rect: HeyAppuRect };
  private acted = false;
  private lastInputAt = -Infinity;
  private prevActions: string[] = [];
  private repeatStreak = 0;
  private refusedTurns = 0;
  private staleAsked = new Set<string>();
  private plannerIndex = 0;
  private fallback?: string;
  private start = 0;
  /** the turn being planned, for the result */
  private current = 0;

  constructor(private readonly deps: PlannerDeps, private readonly run: PlannerRun) {
    this.sleep = deps.sleep ?? defaultSleep;
    if (run.feedback) this.feedback.push(...run.feedback);
  }

  async go(): Promise<PlannerResult> {
    const { clock } = this.deps;
    this.start = clock.now();
    let turn = 0;
    let reread = false;
    let early: Promise<number | undefined> | undefined;
    try {
      for (;;) {
        this.checkLive();
        this.current = turn;
        if (turn >= this.run.limits.turns) throw new RunOver({ status: 'turn-limit' });
        const frame = await this.frame();
        const n = turn + 1;
        this.current = n;
        const t = await this.turn(n, frame, early);
        early = undefined;
        if (t === 'early-done') return this.result({ status: 'done', ...this.answer() }, turn);
        if (t === 'retry') { if (reread) throw new RunOver({ status: 'unreadable' }); reread = true; continue; }
        if (t === 'switched') continue;
        reread = false;
        turn = n;
        const next = await this.after(t, turn);
        if (next === 'continue-early') early = this.stepDone();
        else if (next) return this.result(next, turn);
      }
    } catch (e) {
      if (e instanceof RunOver) return this.result(e.result, this.current);
      if (this.run.signal.aborted) return this.result({ status: 'stopped' }, this.current);
      throw e;
    }
  }

  private result(r: Omit<PlannerResult, 'turns'>, turns: number): PlannerResult {
    const message = r.message ?? runMessage(r.status);
    return { ...r, ...(message ? { message } : {}), turns, ...(this.fallback ? { fallback: this.fallback } : {}) };
  }

  private answer(): { answer?: string } {
    return this.said.length ? { answer: this.said.join(' ') } : {};
  }

  private remaining(): number { return this.run.limits.ms - (this.deps.clock.now() - this.start); }

  private checkLive(): void {
    if (this.run.signal.aborted) throw new RunOver({ status: 'stopped' });
    if (this.remaining() <= 0) throw new RunOver({ status: 'time-limit' });
  }

  /** The newest frame, waiting out held frames (pause after 2 s, end after 30 s); only a frame after the hold. */
  private async frame(): Promise<Frame> {
    const { frames, clock } = this.deps;
    let paused = false;
    let since: number | undefined;
    try {
      for (let h = frames.held(); h; h = frames.held()) {
        since = h.since;
        const waited = clock.now() - h.since;
        if (waited >= HEY_APPU_LIMITS.heldEndMs) throw new RunOver({ status: 'held' });
        if (!paused && waited >= HEY_APPU_LIMITS.heldPauseMs) { paused = true; this.deps.events?.held?.(true); }
        this.checkLive();
        await this.sleep(100, this.run.signal);
      }
    } finally {
      if (paused) this.deps.events?.held?.(false);
    }
    const latest = frames.latest();
    if (latest && (since === undefined || latest.meta.capturedAt > since)) return latest;
    const next = await frames.after(since ?? 0, Math.min(5_000, Math.max(0, this.remaining())), this.run.signal);
    if (next) return next;
    this.checkLive();
    throw new RunOver({ status: 'failed', message: runMessage('failed', 'no picture of the screen came') });
  }

  /** One turn: plan, stream, dispatch. 'retry': plan this turn again (unreadable); 'switched': a fallback model. */
  private async turn(n: number, frame: Frame, early: Promise<number | undefined> | undefined): Promise<Turn | 'retry' | 'switched' | 'early-done'> {
    const { deps, run } = this;
    const model = run.planners[this.plannerIndex];
    if (!model) throw new RunOver({ status: 'model-failed' });
    const table = await deps.elements.forFrame(frame.meta.seq, 300, run.signal).catch(() => undefined);
    this.feedback.push(...(deps.heard?.() ?? []));
    const ctl = new AbortController();
    const stop = (): void => ctl.abort();
    let late = false;
    run.signal.addEventListener('abort', stop, { once: true });
    const deadline = setTimeout(() => { late = true; stop(); }, Math.max(0, this.remaining()));
    const t: Turn = { n, frame, table, model, ctl, over: false, verbs: new Set(), actions: [], skippedRepeats: 0, ran: 0, sent: 0, denied: false, refused: false, sentAt: deps.clock.now() };
    let earlyDone = false;
    if (early) t.hold = early.then((p) => { earlyDone = p !== undefined && p >= HEY_APPU_THRESHOLDS.earlyDone; if (earlyDone) this.end(t); return earlyDone; });
    const parser = deps.createParser({ width: frame.meta.width, height: frame.meta.height, space: model.space, table, platform: run.platform });
    const guard = new StreamGuard();
    let chain = Promise.resolve();
    let valid = 0;
    let ended: unknown;
    const take = (lines: ParsedLine[]): void => {
      const at = deps.clock.now();
      for (const p of lines) {
        if (p.ok) valid++;
        chain = chain.then(() => (ended === undefined ? this.line(t, p, at) : undefined)).catch((e: unknown) => { ended ??= e; this.end(t); });
      }
    };
    const images = [toImage(frame.jpeg), ...(this.closeUp ? [this.closeUp.image] : [])];
    const target = deps.target();
    const request = {
      system: systemPrompt({ platform: run.platform, space: model.space, mode: run.mode, elements: !!table?.rows.length }),
      text: turnText({
        request: run.request, mode: run.mode, space: model.space, frame: { width: frame.meta.width, height: frame.meta.height },
        app: target, context: deps.context?.(target ? { name: target.name } : undefined), elements: table?.rows.length ? deps.elements.render(table) : undefined,
        closeUp: this.closeUp?.rect, held: deps.held(), done: this.done, feedback: this.feedback,
        tasks: run.tasks.summary() || undefined, notes: run.tasks.notes(), turn: n, turns: run.limits.turns,
      }),
      images,
      maxTokens: HEY_APPU_LIMITS.maxTokens,
    };
    this.closeUp = undefined;
    const fed = this.feedback.length;
    deps.events?.thinking?.(n);
    t.sentAt = deps.clock.now();
    let failure: unknown;
    try {
      for await (const chunk of model.plan(request, ctl.signal)) {
        t.firstAt ??= deps.clock.now();
        if (t.over) break;
        const text = guard.feed(chunk);
        if (guard.diverged) { this.feedback.push('Your reply started over with other lines, so the turn stopped. Plan again from this screenshot.'); this.end(t); break; }
        if (text) take(parser.feed(text));
      }
      if (!t.over) take(parser.flush());
    } catch (e) {
      if (!t.over && !ctl.signal.aborted) failure = e;
    } finally {
      clearTimeout(deadline);
      run.signal.removeEventListener('abort', stop);
    }
    await chain;
    if (ended !== undefined) throw ended;
    if (t.hold) await t.hold;
    if (earlyDone) return 'early-done';
    if (run.signal.aborted) throw new RunOver({ status: 'stopped' });
    if (late) throw new RunOver({ status: 'time-limit' });
    if (failure !== undefined) {
      if (t.ran > 0) throw new RunOver({ status: 'model-failed', message: runMessage('model-failed', errorText(failure)) });
      if (failure instanceof PlannerError && failure.code === 'unreadable') {
        this.feedback.push('Your last reply could not be read. Answer in plain action lines only, one per line, with no XML or tool-call markup.');
        return 'retry';
      }
      if (this.plannerIndex + 1 < run.planners.length) {
        this.plannerIndex++;
        this.fallback = run.planners[this.plannerIndex]!.label;
        deps.events?.fallback?.(this.fallback);
        return 'switched';
      }
      throw new RunOver({ status: 'model-failed', message: runMessage('model-failed', errorText(failure)), ...(failure instanceof PlannerError && failure.code === 'auth' ? { fix: 'sign-in' as const } : {}) });
    }
    this.feedback.splice(0, fed);
    this.checkLive();
    if (valid === 0 && !t.over) {
      const why = parser.prose.length ? 'Your reply had no action lines.' : 'Your reply was empty.';
      this.feedback.push(`${why} Reply with action lines only, one per line, like click 412 88 or press #4.`);
    }
    return t;
  }

  private end(t: Turn): void { t.over = true; t.ctl.abort(); }

  /** One parsed line, in order: the loop's own lines here, the rest through the session. */
  private async line(t: Turn, p: ParsedLine, parsedAt: number): Promise<void> {
    if (t.hold && !(await t.hold)) t.hold = undefined;
    if (t.over || t.ctl.signal.aborted || this.run.signal.aborted) return;
    if (this.remaining() <= 0) { this.end(t); return; }
    if (!p.ok) {
      this.feedback.push(`"${p.rejected.raw.slice(0, 80)}" was not run: ${p.rejected.reason}`);
      return;
    }
    const { line } = p;
    const written = p.written ?? p.raw;
    t.verbs.add(line.verb);
    if (OWN.has(line.verb)) { await this.own(t, line, written); return; }
    const acting = heyAppuActs(line);
    if (acting) {
      t.actions.push(written);
      if (this.repeatStreak >= 1 && t.actions.length <= this.prevActions.length && t.actions.every((a, j) => a === this.prevActions[j])) {
        t.skippedRepeats++;
        this.done.push(`${written} (skipped: the same action already ran in the last two turns)`);
        return;
      }
    }
    if (await this.stale(t)) return;
    const element = 'el' in line && t.table ? this.deps.elements.row(t.table.id, line.el) : undefined;
    const cmd: HeyAppuCommand = {
      id: `${this.run.runId}.${t.n}.${p.index}`, runId: this.run.runId, turn: t.n, index: p.index, line, raw: p.raw,
      ...(p.written ? { written: p.written } : {}), origin: 'planner', frameSeq: t.frame.meta.seq, ...(element ? { element } : {}),
    };
    const first = t.firstAt ?? t.sentAt;
    const out = await this.deps.dispatch(cmd, t.frame, { see: Math.max(0, t.sentAt - t.frame.meta.capturedAt), send: Math.max(0, first - t.sentAt), think: Math.max(0, parsedAt - first) });
    t.ran++;
    switch (out.kind) {
      case 'sent':
        this.done.push(written);
        if (acting) { t.sent++; this.acted = true; t.last = { line, written, at: out.at }; this.lastInputAt = out.at; }
        return;
      case 'skipped':
        if (this.run.signal.aborted) this.end(t);
        return;
      case 'denied':
        this.done.push(`${written} (refused: ${out.reason})`);
        this.feedback.push(`${written} was refused: ${out.reason}. Do something else, or say what is blocking you.`);
        t.denied = true;
        if (this.run.mode !== 'guide') this.end(t);
        return;
      case 'declined':
        this.end(t);
        throw new RunOver({ status: 'denied', message: 'You said no.' });
      case 'refused': {
        if (out.refusal === 'stopped') { this.end(t); return; }
        const why = REFUSALS[out.refusal];
        if (this.run.mode !== 'background' && this.run.mode !== 'dry-run') { this.end(t); throw new RunOver({ status: 'failed', message: runMessage('failed', why) }); }
        this.done.push(`${written} (not run: ${why})`);
        this.feedback.push(`${written} was not run: ${why}.`);
        t.refused = true;
        this.end(t);
        return;
      }
      case 'handed-off':
        this.end(t);
        throw new RunOver({ status: 'handed-off' });
      case 'failed':
        this.end(t);
        throw new RunOver({ status: 'failed', message: runMessage('failed', out.message) });
    }
  }

  private async own(t: Turn, line: HeyAppuLine, written: string): Promise<void> {
    switch (line.verb) {
      case 'say':
        if (line.text.trim()) { this.said.push(line.text.trim()); this.deps.events?.say?.(line.text.trim()); }
        return;
      case 'done':
        t.done = line.text;
        this.end(t);
        return;
      case 'note': case 'task': {
        const problem = this.run.tasks.apply(line);
        if (problem) this.feedback.push(`${written}: ${problem}`);
        this.deps.events?.tasks?.();
        return;
      }
      case 'inspect': {
        const latest = this.deps.frames.latest() ?? t.frame;
        const image = await this.deps.frames.crop(latest, line.rect, true).catch(() => undefined);
        if (image) this.closeUp = { image, rect: line.rect };
        this.done.push(written);
        return;
      }
      case 'wait':
        await this.sleep(Math.min(line.ms, HEY_APPU_LIMITS.waitMaxMs, Math.max(0, this.remaining())), this.run.signal);
        this.done.push(written);
        return;
      default:
        return;
    }
  }

  /**
   * Before a line: has the screen changed under the plan? A change of 2% of the frame or more (or the windows), at
   * least a second after our own last input, is asked about once per area; 0.6 or more ends the turn to plan again.
   */
  private async stale(t: Turn): Promise<boolean> {
    const f = this.deps.frames.latest();
    if (!f || f.meta.seq <= t.frame.meta.seq || f.meta.capturedAt - this.lastInputAt < 1_000) return false;
    const moved = share(f.meta.changedRect, f) >= HEY_APPU_LIMITS.changeShare || f.meta.windows !== t.frame.meta.windows;
    const r = f.meta.changedRect;
    const key = r ? `${Math.round(r.x / 64)},${Math.round(r.y / 64)},${Math.round(r.w / 64)},${Math.round(r.h / 64)}` : `w${f.meta.windows}`;
    if (!moved || this.staleAsked.has(key)) return false;
    this.staleAsked.add(key);
    const p = await this.ask('stale', `Request: ${this.run.request}\nPlan so far: ${this.done.slice(-6).join('; ') || 'nothing yet'}`, f);
    if (p === undefined || p < HEY_APPU_THRESHOLDS.stale) return false;
    this.feedback.push('The screen changed while you were planning, so the rest of that turn did not run. Plan again from this screenshot.');
    this.end(t);
    return true;
  }

  /** A yes/no fast check on a frame; undefined when no answer came (never a yes). */
  private async ask(name: 'stale' | 'stepDone', text: string, frame: Frame): Promise<number | undefined> {
    const ctl = new AbortController();
    const stop = (): void => ctl.abort();
    this.run.signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, HEY_APPU_TIMEOUTS.checkMs);
    try {
      const answers = await this.run.decider.decide([{ name }], { text, images: [toImage(frame.jpeg)] }, ctl.signal);
      const p = answers.find((a) => a.name === name)?.probability;
      return typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1 ? p : undefined;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
      this.run.signal.removeEventListener('abort', stop);
    }
  }

  /** The screen after our last input: the first changed frame within the settle time, or the newest one unchanged. */
  private async settle(after: number): Promise<{ frame?: Frame; changed: boolean }> {
    const { frames, clock } = this.deps;
    const until = clock.now() + HEY_APPU_LIMITS.settleMs;
    let at = after;
    for (;;) {
      const left = until - clock.now();
      if (left <= 0) break;
      const f = await frames.after(at, left, this.run.signal);
      if (!f) break;
      if (f.meta.changedRect) return { frame: f, changed: true };
      if (f.meta.capturedAt <= at) break;
      at = f.meta.capturedAt;
    }
    return { frame: frames.latest(), changed: false };
  }

  private async stepDone(): Promise<number | undefined> {
    try {
      const f = (await this.settle(this.lastInputAt)).frame ?? this.deps.frames.latest();
      return f ? await this.ask('stepDone', `Request: ${this.run.request}\nDone so far: ${this.done.slice(-8).join('; ')}`, f) : undefined;
    } catch {
      return undefined;
    }
  }

  /** After a turn: the run's end, 'continue-early' (the next turn starts while done is checked), or undefined to go on. */
  private async after(t: Turn, turn: number): Promise<Omit<PlannerResult, 'turns'> | 'continue-early' | undefined> {
    const { run } = this;
    const turnsLeft = turn < run.limits.turns;
    if (t.sent > 0 || t.refused) this.refusedTurns = t.refused && t.sent === 0 ? this.refusedTurns + 1 : 0;
    if (this.refusedTurns > HEY_APPU_LIMITS.recoveries) {
      return { status: 'failed', message: runMessage('failed', 'the app refused the last steps') };
    }
    if (run.mode === 'guide') {
      const showed = [...t.verbs].some((v) => SHOWS.has(v));
      if (showed && (t.done !== undefined || !t.verbs.has('inspect'))) return { status: 'answered', ...this.answer() };
      return undefined;
    }
    const onlyTalk = t.verbs.has('say') && [...t.verbs].every((v) => v === 'say' || v === 'note' || v === 'task');
    if (t.done === undefined && onlyTalk) return { status: 'asked', ...this.answer() };
    const dry = run.mode === 'dry-run';
    const settled = t.last && !dry ? await this.settle(t.last.at) : { changed: dry };
    if (t.done !== undefined) {
      const summary = t.done.trim();
      if (!this.acted || dry) {
        const said = this.answer().answer ?? (summary || undefined);
        return { status: this.acted || !said ? 'done' : 'answered', ...(said ? { answer: said } : {}) };
      }
      if (t.last && !settled.changed) {
        this.feedback.push('You wrote done, but your last action changed nothing on screen, so it did not take effect. If the task was already finished before it, reply with done alone; otherwise try another way.');
        if (this.repeat(t, settled.changed)) return { status: 'stuck' };
        return turnsLeft ? undefined : { status: 'unverified' };
      }
      const p = await this.stepDone();
      if (p === undefined) return { status: 'unverified', ...this.answer() };
      if (p < HEY_APPU_THRESHOLDS.done) {
        if (this.repeat(t, settled.changed)) return { status: 'stuck' };
        if (!turnsLeft) return { status: 'unverified', ...this.answer() };
        this.feedback.push('The check says the request is not done yet. Look at the screen and continue.');
        return undefined;
      }
      return { status: 'done', ...this.answer() };
    }
    const last = t.last?.line;
    if (t.last && !settled.changed && (last?.verb === 'click' || last?.verb === 'elPress' || (last?.verb === 'press' && last.keys.at(-1) === 'return'))) {
      this.feedback.push(`${t.last.written} changed nothing on screen. If this is a form, press its submit button instead.`);
    }
    if (this.repeat(t, settled.changed)) return { status: 'stuck' };
    if (settled.changed && t.sent > 0 && !t.denied && !t.refused && !dry && turnsLeft) return 'continue-early';
    return undefined;
  }

  /**
   * The repeat guard: the same actions on an unchanged screen are warned about once; a third copy is skipped line by
   * line, and a turn that only repeated itself ends the run as stuck. A repeat that changes the screen is progress.
   */
  private repeat(t: Turn, changed: boolean): boolean {
    const acts = t.actions;
    if (!acts.length) return false;
    const same = acts.length === this.prevActions.length && acts.every((a, i) => a === this.prevActions[i]);
    this.repeatStreak = same && !changed ? this.repeatStreak + 1 : 0;
    this.prevActions = [...acts];
    if (t.skippedRepeats === acts.length) return true;
    if (this.repeatStreak === 1) {
      this.feedback.push(`You wrote the same ${acts.length === 1 ? 'action' : `${acts.length} actions`} as last turn and the screen did not change. Do something different, or say what is blocking you. The same actions again will be skipped.`);
    }
    return false;
  }
}

/** Run a request through the planner loop. */
export const runPlanner = (deps: PlannerDeps, run: PlannerRun): Promise<PlannerResult> => new PlannerLoop(deps, run).go();
