/**
 * Hey Appu's parts, as each one meets the others in the desktop's main process (README.md maps the files). The shapes
 * that cross to the renderer, the cloud or a phone are in @appubot/protocol (heyAppu.ts); these are the interfaces
 * between main's own modules, so each part can be built and tested against fakes of the rest.
 */
import type {
  HeyAppuAnswer, HeyAppuAppRef, HeyAppuCommand, HeyAppuCoordinateSpace, HeyAppuCursorState, HeyAppuDrawEvent, HeyAppuElement, HeyAppuElementTable,
  HeyAppuFrameMeta, HeyAppuHeldReason, HeyAppuImage, HeyAppuLine, HeyAppuMode, HeyAppuPlanRequest, HeyAppuPlatform, HeyAppuPoint, HeyAppuQuestion,
  HeyAppuRect, HeyAppuRejected, HeyAppuSafety, HeyAppuTolerance, HeyAppuUsage, HeyAppuVerdict, ApprovalLevel,
} from '@appubot/protocol';

/** The session's clock (ms). Tests and the bench pass their own. */
export interface Clock { now(): number }

/* ---------- grammar and instant commands (WS1: grammar.ts, instant.ts, links.ts, keys.ts) ---------- */

/** One parsed line, or one the grammar refused (its reason goes back to the model). Prose lines give neither. */
export type ParsedLine = { ok: true; line: HeyAppuLine; raw: string; written?: string; index: number } | { ok: false; rejected: HeyAppuRejected };

export interface LineParserOptions {
  /** the frame the model was shown: bounds for coordinates, and the size grid coordinates convert to */
  width: number;
  height: number;
  space: HeyAppuCoordinateSpace;
  /** the element table the model was shown this turn; without it element lines are refused (use coordinates) */
  table?: HeyAppuElementTable;
  platform: HeyAppuPlatform;
}

/** Streamed text in, finished lines out as soon as each newline arrives. */
export interface LineParser {
  feed(chunk: string): ParsedLine[];
  /** the last line, which had no newline */
  flush(): ParsedLine[];
  /** lines that weren't commands, for feedback ("write one command per line") */
  readonly prose: readonly string[];
}
export type CreateLineParser = (options: LineParserOptions) => LineParser;

export interface InstantContext {
  platform: HeyAppuPlatform;
  /** the app that gets the input, and whether it is a browser the browser-only keys apply to */
  app?: HeyAppuAppRef & { browser: boolean };
  /** the pointer when the talk key came up, in frame pixels (clicks at the pointer need it) */
  pointer?: HeyAppuPoint;
  frame?: { width: number; height: number };
  /** the last scroll, for "again" and "a little more" (within HEY_APPU_LIMITS.scrollRepeatMs) */
  lastScroll?: { line: HeyAppuLine; at: number };
  now: number;
}

/**
 * An utterance that runs with no model: its lines and the chip the island shows, or a stop word (stops the run; at rest
 * it only shows Paused), or null to go to the planner. A refused link has no planner fallback.
 */
export type InstantMatch = { kind: 'lines'; lines: HeyAppuLine[]; chip: string } | { kind: 'stop' } | { kind: 'refused'; reason: string } | null;
export type MatchInstant = (utterance: string, context: InstantContext) => InstantMatch;

/* ---------- the gate (WS2: gate/*) ---------- */

/**
 * What the focused element is, as the helper reported it, tagged with the command that caused it. A report for an
 * older command, or none, is unknown focus.
 */
export interface FocusReport {
  cmdId?: string;
  at: number;
  app: HeyAppuAppRef;
  role: string;
  name: string;
  secure: boolean;
  /** in a dialog, sheet or alert: its text */
  dialog?: string;
}

export interface GateContext {
  mode: HeyAppuMode;
  platform: HeyAppuPlatform;
  /** the confirm pill is on (off: quit, close and purchases still ask) */
  confirmations: boolean;
  /** the approval level Hey Appu runs at (P/approvals.ts); Ask asks before each acting line */
  level: ApprovalLevel;
  /** keys and buttons held by our own earlier lines */
  held: readonly string[];
  focus?: FocusReport;
  frame?: HeyAppuFrameMeta;
  table?: HeyAppuElementTable;
  /** what was typed since the last Return, in pieces, checked as one line when Return comes */
  typedLine: string;
  /** the line before this one in the run, for Tab-then-press */
  previous?: HeyAppuLine;
  /** the person's request for this run: the offline risk words read it when a line's target is unknown */
  request?: string;
  /** the newest frame, for the risk check (without it the check is text-only and never lowers the offline score) */
  images?: readonly HeyAppuImage[];
  /** the fast check, for the risk score */
  decider: Decider;
  signal: AbortSignal;
}

export interface Gate {
  /** the whole check: rules, fast path, risk score, floors */
  check(cmd: HeyAppuCommand, context: GateContext): Promise<HeyAppuVerdict>;
  /** right before the line is sent, in command order: the rules again, never looser than `check` was */
  recheck(cmd: HeyAppuCommand, verdict: HeyAppuVerdict, context: GateContext): HeyAppuVerdict;
}

/* ---------- the fast checks (WS5: decider.ts, decider/*) ---------- */

/** The backend couldn't be reached or timed out: the caller falls back (offline rules for risk). */
export class DecisionUnavailable extends Error { override name = 'DecisionUnavailable'; }
/** The backend answered with nothing usable: fails closed (risk asks; done and stale keep going). Never carries the reply. */
export class MalformedDecision extends Error { override name = 'MalformedDecision'; }

export interface DecisionInput {
  text: string;
  images?: readonly HeyAppuImage[];
  state?: Record<string, unknown>;
}

export interface Decider {
  /** for the history: `cloud`, `anthropic-key`, `offline`… */
  readonly name: string;
  decide(questions: readonly HeyAppuQuestion[], input: DecisionInput, signal: AbortSignal): Promise<HeyAppuAnswer[]>;
}

/* ---------- models (WS4 the cloud's fast lane, WS5b models/*) ---------- */

export type PlannerErrorCode = 'unavailable' | 'auth' | 'limit' | 'timeout' | 'unreadable' | 'refused';
export class PlannerError extends Error {
  override name = 'PlannerError';
  constructor(public readonly code: PlannerErrorCode, message: string) { super(message); }
}

/**
 * A piece of a reply with its place in it, from a model whose transport can repeat itself (a retried request, a
 * reconnect): `offset` in the reply's text, `attempt` counting the request's tries from 0. streamGuard.ts runs each
 * line of the reply once whatever arrives twice. A model that can't repeat itself yields plain strings.
 */
export interface PlanDelta { text: string; offset: number; attempt: number }

/**
 * A planner: one turn in, the model's text streamed out in chunks as it writes. Fresh context every turn. `company`
 * receives the screen (consent is per company). `slow`: marked Slow in the picker.
 */
export interface PlannerModel {
  readonly id: string;
  readonly label: string;
  readonly company: string;
  readonly space: HeyAppuCoordinateSpace;
  readonly slow?: boolean;
  /** scripted (the Demo model): it never looks at the screen, so its runs are always dry runs */
  readonly demo?: true;
  /** open the connection (and start a warm process) before the first turn */
  warm(): Promise<void>;
  plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncIterable<string | PlanDelta>;
  /** the last turn's usage, once its stream ended */
  usage?(): HeyAppuUsage | undefined;
  close(): void;
}

/** The person's picks, resolved when a run starts: the planner first, then its fallbacks in order. */
export interface ModelChoice {
  planners: readonly PlannerModel[];
  decider: Decider;
  /** shown once per session when the run isn't on the person's own pick */
  fallback?: string;
  /** companies whose models were left out because the person hasn't agreed they may receive the screen */
  needsConsent?: readonly string[];
}
export interface ModelResolver { resolve(): Promise<ModelChoice> }

/* ---------- the helper (WS3, H/*.swift) and its port here ---------- */

/** A frame from the helper's stream: password fields already blacked out. */
export interface Frame { meta: HeyAppuFrameMeta; jpeg: Uint8Array }

/** Why the helper refused a line and posted nothing (the planner hears it, Background and dry run only). */
export type SendRefusal = 'no-target' | 'off-target' | 'not-found' | 'disabled' | 'background-focus' | 'stale-element' | 'changed' | 'stopped' | 'unsupported';

/** What to send: the line, already gated, in screen points; `gen` is the stop generation it was made in. */
export interface SendRequest {
  cmd: HeyAppuCommand;
  mode: HeyAppuMode;
  gen: number;
  app?: HeyAppuAppRef;
  /** pointer lines: the target on screen, in points */
  at?: HeyAppuPoint;
  to?: HeyAppuPoint;
  /** element lines: the row as shown, re-checked (role, name, process, frame within 1 pt) before acting */
  element?: HeyAppuElement;
  /** typing from the fast path: accessibility only, never a click or keys instead */
  axOnly?: boolean;
}
export interface SendResult {
  ok: boolean;
  /** how it went: an accessibility action, events posted to the app's process, or real input (Drive) */
  route?: 'ax' | 'posted' | 'real' | 'none';
  refused?: SendRefusal;
  /** when it was posted, on the session's clock */
  at: number;
}

/** What the helper reports unasked. */
export type HelperEvent =
  | { kind: 'escape'; count: 1 | 2; at: number }
  | { kind: 'takeover'; input: 'mouse' | 'key'; at: number }
  | { kind: 'frame'; frame: Frame }
  | { kind: 'held'; reason: HeyAppuHeldReason; since: number }
  | { kind: 'released'; at: number }
  | { kind: 'focus'; report: FocusReport }
  | { kind: 'tap'; on: boolean; reason?: 'no-permission' | 'disabled-by-system' | 'elevated' | 'no-global-input' };

/** The helper as Hey Appu uses it (macOS: H/*.swift through cuaMac; Windows and Linux: the Cua driver, WS16–17). */
export interface HeyAppuHelper {
  /** the standing tap: Esc, Esc twice, the person taking over (Drive) */
  startTap(tolerance: HeyAppuTolerance): Promise<void>;
  stopTap(): Promise<void>;
  /** the session's frame stream: the display under the pointer, or Private mode's one app */
  startStream(target: { displayId?: number; private?: HeyAppuAppRef; seeAppu: boolean }): Promise<void>;
  stopStream(): Promise<void>;
  /** the element table of the app that gets the input, for a frame */
  elements(app: HeyAppuAppRef | undefined, frameSeq: number, previous?: HeyAppuElementTable): Promise<HeyAppuElementTable>;
  send(request: SendRequest): Promise<SendResult>;
  /** let go of every held key and button (a button goes up where it went down); and stop what was queued before `gen` */
  release(gen: number): Promise<void>;
  /** the picture of a region of the newest frame on the clipboard */
  copyImage(jpeg: Uint8Array): Promise<void>;
  on(listener: (event: HelperEvent) => void): () => void;
}

/* ---------- frames and element tables (WS6: frames.ts, elements.ts) ---------- */

export interface FrameStore {
  push(frame: Frame): void;
  latest(): Frame | undefined;
  /** the first frame captured after `at` (capture time, not arrival), within `timeoutMs`; undefined when none came */
  after(at: number, timeoutMs: number, signal: AbortSignal): Promise<Frame | undefined>;
  /** a pixel line on an old frame whose target changed since, or a display that changed: refuse it */
  staleTarget(cmd: HeyAppuCommand, shownSeq: number): boolean;
  /** frames held now, since when */
  held(): { reason: HeyAppuHeldReason; since: number } | undefined;
  /** a region of a frame, upscaled for `inspect` (≤4×, ~640 px long edge) or as is for `copy` */
  crop(frame: Frame, rect: HeyAppuRect, zoom: boolean): Promise<HeyAppuImage>;
  /** the helper's stream starts again and numbers its frames from 1: forget the frames before */
  restart?(): void;
}

export interface ElementStore {
  push(table: HeyAppuElementTable): void;
  /** the table read with this frame, waiting up to `timeoutMs` */
  forFrame(seq: number, timeoutMs: number, signal: AbortSignal): Promise<HeyAppuElementTable | undefined>;
  row(tableId: string, n: number): HeyAppuElement | undefined;
  /** the rows as the planner reads them, fenced as untrusted app text */
  render(table: HeyAppuElementTable): string;
}

/* ---------- on screen (WS8: the island, the agent cursor, the draw layer) ---------- */

/** The agent cursor, driven by the session. */
export interface CursorPort {
  state(state: HeyAppuCursorState, level?: number): void;
  /** fly to where a line lands while the gate decides; withdrawn on a refusal or a stop */
  safety(event: HeyAppuSafety): void;
}

/** The draw layer: one see-through window per display, click-through except the drawings' outlines. */
export interface DrawPort { show(event: HeyAppuDrawEvent): void }

/* ---------- who acts on this computer (WS7: computer.ts) ---------- */

/** Who holds the computer: Hey Appu or a bot's computer use. Whoever starts second is told who is acting. */
export interface Actor { kind: 'heyAppu' | 'bot'; name: string; threadId?: string }
export interface ActorLease {
  acquire(actor: Actor): { ok: true; release: () => void } | { ok: false; holder: Actor };
  holder(): Actor | undefined;
}

/* ---------- hand-off to bots (WS11: route.ts) ---------- */

export type Route = { lane: 'quick' } | { lane: 'answer' } | { lane: 'bot'; botId?: string };
export interface Router {
  route(text: string, app: HeyAppuAppRef | undefined, signal: AbortSignal): Promise<Route>;
  /** the island opened or the talk key went down: start the bot a request would go to */
  warm?(): void;
}
