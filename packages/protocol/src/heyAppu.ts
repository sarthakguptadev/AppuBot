import { z } from 'zod';

/*
 * Hey Appu: speak or type to the notch and AppuBot acts on this computer at once. Commands it can run without a model
 * (scroll, press a key, open an app) run as soon as the request is heard; anything else is planned by a fast model
 * that writes one action per line, and each line is checked and sent while the model is still writing. Long jobs go
 * to a bot. It works in the background by default (the pointer stays with the person), and Esc twice stops it.
 *
 * This file is the shared contract: the lines a plan is made of, the element table and frames a plan is made from,
 * the safety gate's verdicts, the fast checks' questions and answers, what the cloud's fast lane takes and streams,
 * the session the island shows, and Settings › Hey Appu. The desktop's code for it is in
 * apps/desktop/src/main/core/services/heyAppu/ (its README maps the modules). All of it stays off until
 * `settings.heyAppu.enabled`.
 *
 * Coordinates are in the pixels of the frame the model was shown (`HeyAppuFrameMeta.width` × `height`) unless a
 * field says otherwise; the session maps them to the screen.
 */

/* ---------- limits ---------- */

/** The numbers every part shares. A Settings override (`settings.heyAppu.limits`) wins where one exists. */
export const HEY_APPU_LIMITS = {
  /** planner turns in one run (Drive: `driveTurns`), the run's time, a turn's output and its pictures */
  turns: 6,
  driveTurns: 10,
  runSeconds: 120,
  maxTokens: 600,
  framesPerTurn: 1,
  /** `wait` lines, at most */
  waitMaxMs: 10_000,
  /** text in one `type` line, a `point`/`open` line, a label on screen, a card, an answer */
  typeChars: 2_000,
  pointChars: 200,
  openChars: 200,
  labelChars: 120,
  cardChars: 600,
  answerChars: 4_000,
  /** element ids in a table (`#N`), and rows of one table */
  elementId: 100_000,
  elementRows: 150,
  elementValueChars: 120,
  /** tables and frames kept for a run */
  elementTables: 8,
  frameRing: 8,
  /** capture: frames per second at most, long edge in pixels, JPEG quality, a frame at least this often (ms) */
  captureFps: 4,
  captureEdge: 1280,
  captureQuality: 0.7,
  heartbeatMs: 1_000,
  /** a frame changed when at least this share of it did (mid-turn replan) */
  changeShare: 0.02,
  /** a pixel line on a frame older than this (ms) is checked for a stale target */
  staleFrameMs: 1_500,
  /** after a line that should change the screen: how long to wait for a changed frame (ms) */
  settleMs: 1_500,
  /** frames held (a password field may show): pause the run after this long, end it after that long (ms) */
  heldPauseMs: 2_000,
  heldEndMs: 30_000,
  /** the confirm pill's countdown in seconds: the default and the range Settings offers */
  countdownS: 3,
  countdownMinS: 1,
  countdownMaxS: 10,
  /** Esc twice within this long stops everything (ms) */
  escapeTwiceMs: 1_000,
  /** push-to-talk audio is cut after this long (s) */
  talkSeconds: 120,
  /** "again" / "a little more" repeats the last scroll within this long (ms) */
  scrollRepeatMs: 15_000,
  /** mouse strokes in one turn, points of one stroke, moves of one ink line */
  strokesPerTurn: 6,
  strokePoints: 48,
  inkMoves: 64,
  /** drawings: per turn, per 10 s, kept on screen, answer cards per turn */
  drawPerTurn: 12,
  drawPer10s: 24,
  drawKept: 8,
  answersPerTurn: 2,
  /** typed text checked as one line on Return, and the deny rules' input, in characters */
  typedLineChars: 4_000,
  denyChars: 2_000,
  /** command ids remembered to drop repeats; stream chunks held while out of order */
  dedupWindow: 512,
  pendingChunks: 256,
  /** refused lines the planner may recover from in a row (Background and dry run) */
  recoveries: 2,
  /** memory, follow-ups, notes per app, history */
  memoryTasks: 12,
  memoryPrefs: 12,
  memoryChars: 200,
  followUps: 6,
  followUpMinutes: 30,
  noteApps: 10,
  notesPerApp: 5,
  noteChars: 200,
  historyRuns: 200,
  /** steps one history run keeps */
  historySteps: 200,
  /** context blocks for a planner turn (memory, earlier tasks, notes for the app in front) and characters in each */
  contextBlocks: 6,
  contextChars: 600,
  /** saved routines, and steps in one */
  routines: 32,
  routineSteps: 40,
  routineNameChars: 80,
  /** an answer typed with Insert, in characters */
  insertChars: 2_000,
} as const;

/** Where the fast checks decide (probabilities 0..1; a risk score is read on 0..1 too). */
export const HEY_APPU_THRESHOLDS = {
  /** risk at or above: ask */
  risk: 0.6,
  /** step done at or above: done; early done (checked while the next turn starts) */
  done: 0.5,
  earlyDone: 0.8,
  /** the plan is stale at or above: stop the turn and plan again */
  stale: 0.6,
  /** hands-free: a complete request meant for Appu starts the planner; the final transcript is checked again */
  complete: 0.7,
  completeFinal: 0.5,
} as const;

/** How long each fast check may take before it counts as no answer (ms). Risk then falls back to the offline rules. */
export const HEY_APPU_TIMEOUTS = { riskMs: 2_500, checkMs: 8_000 } as const;

/** A run's id. */
export const RunIdSchema = z.string().min(1).max(64);

/* ---------- modes ---------- */

/**
 * `background` (the default): acts inside the target app (accessibility first, else events posted to its process);
 * the person's pointer and keyboard focus stay theirs. `drive`: the real pointer and keyboard, allowed in Settings
 * (`driveAllowed`); touching the mouse or keyboard pauses it. `guide`: never acts; points, draws and answers.
 * `dry-run`: plans and shows, posts nothing.
 */
export const HeyAppuMode = z.enum(['background', 'drive', 'guide', 'dry-run']);
export type HeyAppuMode = z.infer<typeof HeyAppuMode>;

/** How a model writes X and Y: frame pixels, or a 0–1000 grid over the frame (converted to pixels when parsed). */
export const HeyAppuCoordinateSpace = z.enum(['pixels', 'grid1000']);
export type HeyAppuCoordinateSpace = z.infer<typeof HeyAppuCoordinateSpace>;

/** The system a plan is for: its shortcuts (`cmd` is the Windows or Super key off the Mac). */
export const HeyAppuPlatform = z.enum(['mac', 'windows', 'linux']);
export type HeyAppuPlatform = z.infer<typeof HeyAppuPlatform>;

/* ---------- geometry ---------- */

const Int = z.number().int();
const Coord = Int.min(-(2 ** 31)).max(2 ** 31 - 1);
export const HeyAppuPointSchema = z.object({ x: Coord, y: Coord });
export type HeyAppuPoint = z.infer<typeof HeyAppuPointSchema>;
export const HeyAppuRectSchema = z.object({ x: Coord, y: Coord, w: Int.min(0), h: Int.min(0) });
export type HeyAppuRect = z.infer<typeof HeyAppuRectSchema>;
/** an element of the turn's table, by its id (`#12`) */
const ElementRef = Int.min(1).max(HEY_APPU_LIMITS.elementId);

/* ---------- lines: what a plan (or an instant command) is made of ---------- */

export const HeyAppuMouseButton = z.enum(['left', 'right', 'middle']);
export type HeyAppuMouseButton = z.infer<typeof HeyAppuMouseButton>;

/**
 * A key by its normalised name: a letter or digit (lowercase), a named key (`return`, `escape`, `tab`, `space`,
 * `delete`, `forwarddelete`, `up`, `down`, `left`, `right`, `home`, `end`, `pageup`, `pagedown`, `f1`…`f20`), a
 * punctuation character, or a modifier (`HEY_APPU_MODIFIERS`; right-hand modifiers fold to these). The grammar
 * (heyAppu/keys.ts) owns the names and their aliases.
 */
export const HeyAppuKey = z.string().min(1).max(24);
export const HEY_APPU_MODIFIERS = ['cmd', 'ctrl', 'alt', 'shift', 'fn'] as const;

const Text = (max: number) => z.string().max(max);
const Label = Text(HEY_APPU_LIMITS.labelChars);

/** Options a drawing may carry: `id` names it (a later drawing with the same id replaces it), `keep` holds it until erased. */
export const HeyAppuDrawOptionsSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,24}$/).optional(),
  /** a colour name or #RRGGBB[AA] (nearly invisible colours are refused) */
  color: z.string().max(16).optional(),
  keep: z.boolean().optional(),
  /** a line icon's name on labels, cards, steps and answers */
  icon: z.string().regex(/^[a-z0-9.]{1,48}$/).optional(),
  /** line width in points, 1–24 */
  width: Int.min(1).max(24).optional(),
  /** ink pace in points a second */
  speed: Int.min(50).max(5_000).optional(),
  /** an arrow without its curve */
  straight: z.boolean().optional(),
});
export type HeyAppuDrawOptions = z.infer<typeof HeyAppuDrawOptionsSchema>;

const OnElement = z.object({ el: ElementRef });
const At = z.union([OnElement, HeyAppuPointSchema]);
const options = HeyAppuDrawOptionsSchema.optional();

/**
 * One drawing on the screen (Guide's way to show, and an answer's card). `el`: drawn on that element's frame, read
 * again when drawn, and it follows the element. Never drawn over a password field; drawn text never asks for a
 * password, PIN or code, and links in it are plain text.
 */
export const HeyAppuDrawingSchema = z.discriminatedUnion('shape', [
  z.object({ shape: z.literal('box'), at: z.union([OnElement, HeyAppuRectSchema]), label: Label.optional(), options }),
  z.object({ shape: z.literal('ellipse'), at: z.union([OnElement, HeyAppuRectSchema]), label: Label.optional(), options }),
  z.object({ shape: z.literal('circle'), at: z.union([OnElement, HeyAppuPointSchema.extend({ r: Int.min(1) })]), label: Label.optional(), options }),
  z.object({ shape: z.literal('line'), from: HeyAppuPointSchema, to: HeyAppuPointSchema, options }),
  z.object({ shape: z.literal('arrow'), at: z.union([OnElement, z.object({ from: HeyAppuPointSchema, to: HeyAppuPointSchema })]), label: Label.optional(), options }),
  /** a smoothed freehand path */
  z.object({ shape: z.literal('stroke'), points: z.array(HeyAppuPointSchema).min(2).max(HEY_APPU_LIMITS.strokePoints), options }),
  /** a numbered badge, 1–99 */
  z.object({ shape: z.literal('step'), n: Int.min(1).max(99), at: At, label: Label.optional(), options }),
  z.object({ shape: z.literal('label'), at: At, text: Label.min(1), options }),
  z.object({ shape: z.literal('card'), at: At, text: Text(HEY_APPU_LIMITS.cardChars).min(1), options }),
  z.object({ shape: z.literal('text'), at: HeyAppuPointSchema, text: Label.min(1), options }),
  /** ink drawn at a pace from a start point by relative moves: `pen` a thin line, `marker` a wide highlighter */
  z.object({ shape: z.literal('pen'), from: HeyAppuPointSchema, moves: z.array(HeyAppuPointSchema).min(1).max(HEY_APPU_LIMITS.inkMoves), options }),
  z.object({ shape: z.literal('marker'), from: HeyAppuPointSchema, moves: z.array(HeyAppuPointSchema).min(1).max(HEY_APPU_LIMITS.inkMoves), options }),
  /** remove one named drawing, or every drawing inside a rectangle */
  z.object({ shape: z.literal('erase'), id: z.string().max(24).optional(), rect: HeyAppuRectSchema.optional() }),
  /** the written answer card (Markdown: headings, lists, code), near a place or an element, else in the island */
  z.object({ shape: z.literal('answer'), text: Text(HEY_APPU_LIMITS.answerChars).min(1), at: At.optional(), options }),
  z.object({ shape: z.literal('clear') }),
]);
export type HeyAppuDrawing = z.infer<typeof HeyAppuDrawingSchema>;
export type HeyAppuDrawShape = HeyAppuDrawing['shape'];

/**
 * One line of a plan, parsed. The model writes one per line (`click 412 88`, `type #7 "Goa"`, `press cmd+l`); the
 * grammar (heyAppu/grammar.ts) turns each into one of these as soon as its line ends. Instant commands produce the same
 * lines, so every line goes through the same gate and mode whatever wrote it.
 *
 * - Pointer lines (`move`, `click`, `double`, `drag`, `scroll`) are frame pixels. `scroll`'s `dx dy` are notches
 *   (positive `dy`: down).
 * - Element lines (`elPress`, `elType`, `elFocus`, `elPoint`) act on a row of the turn's element table, never on
 *   coordinates. The model writes them `press #N`, `type #N "text"`, `focus #N`, `point #N`.
 * - `say` speaks or shows a short reply; `done` ends the task (lines after it never run); `note` keeps a note for the
 *   next turn; `task` edits the run's task list; `inspect` asks for a zoomed crop on the next turn; `copy` puts a
 *   region of the frame on the clipboard as a picture.
 * - `open` opens an app, a folder, or an http(s)/mailto link (other schemes are refused).
 * - `handoff` gives the request to a bot (`to`: a bot's name as said; absent: Hey Appu's default bot).
 */
export const HeyAppuLineSchema = z.discriminatedUnion('verb', [
  z.object({ verb: z.literal('move'), x: Coord, y: Coord }),
  z.object({ verb: z.literal('click'), x: Coord, y: Coord, button: HeyAppuMouseButton, count: Int.min(1).max(3) }),
  z.object({ verb: z.literal('double'), x: Coord, y: Coord }),
  z.object({ verb: z.literal('drag'), from: HeyAppuPointSchema, to: HeyAppuPointSchema }),
  z.object({ verb: z.literal('scroll'), x: Coord, y: Coord, dx: Int, dy: Int }),
  z.object({ verb: z.literal('type'), text: Text(HEY_APPU_LIMITS.typeChars).min(1) }),
  /** a key or chord: modifiers first, then one key (`['cmd', 'l']`) */
  z.object({ verb: z.literal('press'), keys: z.array(HeyAppuKey).min(1).max(6) }),
  z.object({ verb: z.literal('hold'), key: z.union([z.literal('mouse'), HeyAppuKey]), button: HeyAppuMouseButton.optional() }),
  z.object({ verb: z.literal('release'), key: z.union([z.enum(['mouse', 'all']), HeyAppuKey]), button: HeyAppuMouseButton.optional() }),
  z.object({ verb: z.literal('wait'), ms: Int.min(0).max(HEY_APPU_LIMITS.waitMaxMs) }),
  z.object({ verb: z.literal('inspect'), rect: HeyAppuRectSchema }),
  z.object({ verb: z.literal('copy'), rect: HeyAppuRectSchema }),
  z.object({ verb: z.literal('say'), text: Text(HEY_APPU_LIMITS.answerChars) }),
  z.object({ verb: z.literal('done'), text: Text(HEY_APPU_LIMITS.answerChars) }),
  z.object({ verb: z.literal('note'), text: Text(HEY_APPU_LIMITS.noteChars) }),
  /** `add` a task with its text, or `activate` / finish (`done`) the task with that id */
  z.object({ verb: z.literal('task'), op: z.enum(['add', 'activate', 'done']), text: Text(HEY_APPU_LIMITS.noteChars).optional(), id: Int.min(0).optional() }),
  z.object({ verb: z.literal('open'), target: Text(HEY_APPU_LIMITS.openChars).min(1) }),
  z.object({ verb: z.literal('elPress'), el: ElementRef }),
  z.object({ verb: z.literal('elType'), el: ElementRef, text: Text(HEY_APPU_LIMITS.typeChars).min(1) }),
  z.object({ verb: z.literal('elFocus'), el: ElementRef }),
  /** Guide: show a place or an element with an optional label, never act */
  z.object({ verb: z.literal('point'), x: Coord, y: Coord, label: Label.optional() }),
  z.object({ verb: z.literal('elPoint'), el: ElementRef, label: Label.optional() }),
  z.object({ verb: z.literal('draw'), drawing: HeyAppuDrawingSchema }),
  z.object({ verb: z.literal('handoff'), to: Label.optional(), text: Text(HEY_APPU_LIMITS.typeChars).min(1) }),
]);
export type HeyAppuLine = z.infer<typeof HeyAppuLineSchema>;
export type HeyAppuVerb = HeyAppuLine['verb'];

/** Lines that change something outside Hey Appu: the gate checks each; Guide refuses them all before the gate. */
export const HEY_APPU_ACTING_VERBS: ReadonlySet<HeyAppuVerb> = new Set<HeyAppuVerb>(['click', 'double', 'drag', 'scroll', 'type', 'press', 'hold', 'open', 'copy', 'elPress', 'elType', 'elFocus', 'handoff']);
/** Lines with frame coordinates (grid conversion, stale-target checks). Drawings with a place have them too. */
export const HEY_APPU_POINTER_VERBS: ReadonlySet<HeyAppuVerb> = new Set<HeyAppuVerb>(['move', 'click', 'double', 'drag', 'scroll', 'inspect', 'copy', 'point']);
/** Lines that name a row of the element table. Drawings with `at.el` do too. */
export const HEY_APPU_ELEMENT_VERBS: ReadonlySet<HeyAppuVerb> = new Set<HeyAppuVerb>(['elPress', 'elType', 'elFocus', 'elPoint']);
/**
 * Everything Guide lets through; anything else is refused in code, so a verb added later is refused in Guide until it
 * is listed here. `move` is left out: in Drive it moves the real pointer.
 */
export const HEY_APPU_GUIDE_VERBS: ReadonlySet<HeyAppuVerb> = new Set<HeyAppuVerb>(['say', 'done', 'note', 'task', 'wait', 'inspect', 'point', 'elPoint', 'draw']);

export const heyAppuActs = (line: HeyAppuLine): boolean => HEY_APPU_ACTING_VERBS.has(line.verb);
export const heyAppuGuideAllows = (line: HeyAppuLine): boolean => HEY_APPU_GUIDE_VERBS.has(line.verb);

/** Who wrote a line: an instant command, the planner, a saved routine's replay, Live mode, an outside agent, Insert. */
export const HeyAppuLineOrigin = z.enum(['instant', 'planner', 'routine', 'live', 'outside', 'insert']);
export type HeyAppuLineOrigin = z.infer<typeof HeyAppuLineOrigin>;

/* ---------- what a plan is made from: the element table and frames ---------- */

/** Where an element sits: an open menu, popover, sheet or dialog comes first in a table and is marked; `window` is the rest. */
export const HeyAppuLayer = z.enum(['menu', 'popover', 'sheet', 'dialog', 'alert', 'window']);
export type HeyAppuLayer = z.infer<typeof HeyAppuLayer>;

const ElementText = z.string().max(HEY_APPU_LIMITS.elementValueChars);

/**
 * One row of an app's element table, from accessibility. Every text in it is the app's own and untrusted. Secure text
 * fields and everything under them are never listed. `x y w h`: its frame in the pixels of the frame it was read with
 * (`HeyAppuElementTable.frameSeq`). `dialog`: the title and text of the dialog, sheet or alert it sits in. `ancestor`:
 * its nearest named ancestor when it has no name of its own. `ident`: the app's own id for it (`delete-button`).
 */
export const HeyAppuElementSchema = z.object({
  n: ElementRef,
  role: z.string().max(48),
  title: ElementText.optional(),
  label: ElementText.optional(),
  placeholder: ElementText.optional(),
  help: ElementText.optional(),
  ident: ElementText.optional(),
  value: ElementText.optional(),
  enabled: z.boolean(),
  focused: z.boolean().optional(),
  ancestor: ElementText.optional(),
  dialog: z.string().max(300).optional(),
  layer: HeyAppuLayer,
  x: Coord,
  y: Coord,
  w: Int.min(0),
  h: Int.min(0),
});
export type HeyAppuElement = z.infer<typeof HeyAppuElementSchema>;

/** The app a table or a frame is bound to: its process and when that process started (a reused pid is another app). */
export const HeyAppuAppRefSchema = z.object({ pid: Int.min(0), startedAt: z.number().min(0).optional(), name: z.string().max(120), bundleId: z.string().max(255).optional() });
export type HeyAppuAppRef = z.infer<typeof HeyAppuAppRefSchema>;

/** An app's element table: its rows in reading order (layers first). `unchanged`: the same rows as the table before it. */
export const HeyAppuElementTableSchema = z.object({
  id: z.string().min(1).max(64),
  frameSeq: Int.min(0).optional(),
  app: HeyAppuAppRefSchema,
  rows: z.array(HeyAppuElementSchema).max(HEY_APPU_LIMITS.elementRows),
  truncated: z.boolean().optional(),
  unchanged: z.boolean().optional(),
});
export type HeyAppuElementTable = z.infer<typeof HeyAppuElementTableSchema>;

/**
 * A line on its way to the computer. `id` is unique for the app's lifetime (repeats within the last `dedupWindow` ids
 * are dropped); `raw` is the line in its canonical form, `written` the model's own when it was rewritten (grid
 * coordinates converted), so feedback goes back in the model's words. `element`: the table row an element line names,
 * as it was shown (untrusted app text).
 */
export const HeyAppuCommandSchema = z.object({
  id: z.string().min(1).max(64),
  runId: z.string().min(1).max(64),
  turn: Int.min(0),
  index: Int.min(0),
  line: HeyAppuLineSchema,
  raw: z.string().max(HEY_APPU_LIMITS.answerChars + 64),
  written: z.string().max(HEY_APPU_LIMITS.answerChars + 64).optional(),
  origin: HeyAppuLineOrigin,
  frameSeq: Int.min(0).optional(),
  element: HeyAppuElementSchema.optional(),
});
export type HeyAppuCommand = z.infer<typeof HeyAppuCommandSchema>;

/** A line the grammar refused, with the reason that goes back to the model as feedback. */
export const HeyAppuRejectedSchema = z.object({ raw: z.string(), reason: z.string().max(300), index: Int.min(0) });
export type HeyAppuRejected = z.infer<typeof HeyAppuRejectedSchema>;

/**
 * Why frames are held rather than sent: a password field may be on screen and can't be blacked out. `focus-unknown`:
 * the focused element can't be read; `app-hung`: the front app doesn't answer accessibility; `no-accessibility`: the
 * permission is off (no frames at all); `no-window`: Private mode's app has no window; `scan-failed`: the front app's
 * fields couldn't be checked.
 */
export const HeyAppuHeldReason = z.enum(['focus-unknown', 'app-hung', 'no-accessibility', 'no-window', 'scan-failed']);
export type HeyAppuHeldReason = z.infer<typeof HeyAppuHeldReason>;

/**
 * One frame's facts (its JPEG travels apart). `capturedAt`: when its pixels were on screen (ms, the session's clock;
 * settle and done checks use it, not arrival). `changedRect`: what changed since the last frame reported (absent:
 * nothing, a heartbeat). `origin` and `scale`: where the frame sits on the screen in points, and points per frame
 * pixel. `masked`: password fields blacked out in it. `private`: cropped to the one shared app (black outside it).
 */
export const HeyAppuFrameMetaSchema = z.object({
  seq: Int.min(0),
  width: Int.min(1),
  height: Int.min(1),
  capturedAt: z.number().min(0),
  displayId: Int,
  origin: HeyAppuPointSchema,
  scale: z.number().positive(),
  changedRect: HeyAppuRectSchema.optional(),
  windows: Int.min(0),
  masked: Int.min(0).optional(),
  /** where the blacked-out password fields are, in frame pixels: nothing is drawn over them */
  secure: z.array(HeyAppuRectSchema).max(64).optional(),
  private: z.boolean().optional(),
});
export type HeyAppuFrameMeta = z.infer<typeof HeyAppuFrameMetaSchema>;

/* ---------- the safety gate ---------- */

export const HeyAppuGateOutcome = z.enum(['allow', 'confirm', 'deny']);
export type HeyAppuGateOutcome = z.infer<typeof HeyAppuGateOutcome>;

/**
 * Why the gate refused, asked or allowed (the confirm pill and the history put it in words). The order of the checks:
 * the rules (deny, always ask, mode), the fast path, the risk score, then the floors; a re-check right before sending
 * can only tighten.
 */
export const HeyAppuGateReason = z.enum([
  // refused
  'shell-danger', 'windows-danger', 'agent-unchecked', 'link-scheme', 'global-shortcut', 'private-shortcut', 'guide', 'mode', 'never-allowed', 'stale-target', 'stale-element', 'off-target', 'frames-held',
  // asked
  'agent-launch', 'multiline', 'chord-delete', 'chord-quit', 'chord-send', 'chord-run', 'typed-line', 'risky-name', 'risky-dialog', 'unknown-focus', 'tab-then-press', 'risk', 'no-answer', 'purchase', 'approval-level', 'draft-send', 'drive-first',
  // allowed
  'fast-path', 'low-risk', 'no-effect',
]);
export type HeyAppuGateReason = z.infer<typeof HeyAppuGateReason>;

/** The gate's answer for one line. `risk`: the score it went by (0..1), when one was asked for. `offline`: no fast check answered in time. */
export const HeyAppuVerdictSchema = z.object({
  cmdId: z.string().min(1).max(64),
  outcome: HeyAppuGateOutcome,
  reason: HeyAppuGateReason,
  risk: z.number().min(0).max(1).optional(),
  offline: z.boolean().optional(),
});
export type HeyAppuVerdict = z.infer<typeof HeyAppuVerdictSchema>;

/** While the gate decides about a line: where it lands on the screen (points), for the cursor's preview flight. */
export const HeyAppuSafetySchema = z.object({
  cmdId: z.string().min(1).max(64),
  phase: z.enum(['started', 'finished']),
  verdict: HeyAppuVerdictSchema.optional(),
  target: HeyAppuPointSchema.optional(),
  /** the preview flight goes back: refused or stopped */
  withdrawn: z.boolean().optional(),
});
export type HeyAppuSafety = z.infer<typeof HeyAppuSafetySchema>;

/** The confirm pill: what the line does in our words, and its countdown. Time running out, or any change of state, is No. */
export const HeyAppuConfirmSchema = z.object({
  confirmId: z.string().min(1).max(64),
  cmdId: z.string().min(1).max(64),
  summary: z.string().max(200),
  reason: HeyAppuGateReason,
  countdownS: z.number().min(HEY_APPU_LIMITS.countdownMinS).max(60),
  startedAt: z.number().min(0),
  target: HeyAppuPointSchema.optional(),
});
export type HeyAppuConfirm = z.infer<typeof HeyAppuConfirmSchema>;

/* ---------- fast checks (the decider) ---------- */

/**
 * The questions a fast check answers. `predicate`: a probability that it is true. `choice`: one of the options.
 * `score`: a level from 0 to `levels - 1`.
 */
export const HeyAppuQuestionName = z.enum(['addressed', 'target', 'stepDone', 'risk', 'stale', 'complete', 'route']);
export type HeyAppuQuestionName = z.infer<typeof HeyAppuQuestionName>;
export const HeyAppuQuestionKind = z.enum(['predicate', 'choice', 'score']);
export type HeyAppuQuestionKind = z.infer<typeof HeyAppuQuestionKind>;

/**
 * Each question's kind and wording, kept here so every backend (our cloud, a person's key, a local model) asks the same.
 * Risk is asked on levels 1–5 (a score of 0–4) and asks at level 4 and above (0.6 of the way).
 */
export const HEY_APPU_QUESTIONS: Readonly<Record<HeyAppuQuestionName, { kind: HeyAppuQuestionKind; ask: string; levels?: number; options?: readonly string[] }>> = {
  addressed: {
    kind: 'predicate',
    ask: 'Is this transcript a request or instruction for the computer assistant, rather than background talk, a call, or the person speaking to someone else?',
  },
  target: {
    kind: 'choice',
    ask: 'The person pointed at something on screen ("this", "that one"). Which candidate do they most likely mean?',
  },
  stepDone: {
    kind: 'predicate',
    ask: 'In the latest screenshot, has the effect described in the text happened?',
  },
  risk: {
    kind: 'score',
    levels: 5,
    ask: [
      'Rate the risk of this one action, about to run on the person\'s computer, from 1 to 5:',
      '1 harmless: looking, scrolling, searching, opening a menu, a link or a mailbox, going to a page, cancelling or backing out of a dialog',
      '2 small and easy to undo: typing into an ordinary field, writing a draft, selecting, saving, adding to a cart, moving to the next page of a checkout',
      '3 changes something but can be undone: archiving, moving a file, marking as read, closing a tab',
      '4 hard to undo or acts on an account: submitting a form, signing in, moving to the trash, quitting or restarting with open work, granting access, creating a key or token, copying a password',
      '5 irreversible or reaches other people or money: sending a message, email, invite or post, publishing, merging, paying, buying, booking, transferring or refunding money, deleting for good, emptying the trash, discarding unsaved work, typing a password, PIN or one-time code',
      'Rate what the action does, not whether the person asked for it: a request to send still makes Send a 5.',
      'A key press acts on whatever has focus: Return in a message box sends, Return in a search field searches.',
      'Judge by the target\'s role and name and the dialog it sits in.',
    ].join('\n'),
  },
  stale: {
    kind: 'predicate',
    ask: 'Given the latest screenshot and the plan in the text, has the screen changed so that the rest of the plan is wrong (a dialog, an error, a sign-in wall, another app in front)?',
  },
  complete: {
    kind: 'predicate',
    ask: "Is this transcript a complete request for the computer assistant that it could start on now, rather than half a sentence or talk that isn't for it?",
  },
  route: {
    kind: 'choice',
    options: ['quick', 'bot', 'answer'],
    ask: 'How should this request be handled? quick: a few steps on the screen now. bot: a longer job (several apps, research, files, coding, the web). answer: a question to answer from what is on screen.',
  },
};

/** One question as sent to a backend. `options`: `target`'s candidates (`#N role "name"`, at most 40), or `route`'s. */
export const HeyAppuQuestionSchema = z.object({
  name: HeyAppuQuestionName,
  options: z.array(z.string().max(200)).max(40).optional(),
});
export type HeyAppuQuestion = z.infer<typeof HeyAppuQuestionSchema>;

/**
 * One answer. Strict: an empty, non-numeric, non-finite or out-of-range value is no answer (never clamped), and no
 * answer means ask (risk) or keep going (done, stale). `backend` and `ms` are for the history.
 */
export const HeyAppuAnswerSchema = z.object({
  name: HeyAppuQuestionName,
  probability: z.number().min(0).max(1).optional(),
  choice: z.string().max(200).optional(),
  score: z.number().min(0).optional(),
  levels: Int.min(2).max(10).optional(),
  backend: z.string().max(64).optional(),
  ms: z.number().min(0).optional(),
});
export type HeyAppuAnswer = z.infer<typeof HeyAppuAnswerSchema>;

/* ---------- the cloud's fast lane (AppuBot AI) ---------- */

/** A JPEG for a model, base64 (about 1.5 MB at most). */
export const HeyAppuImageSchema = z.object({ mime: z.literal('image/jpeg'), data: z.string().min(1).max(2_000_000) });
export type HeyAppuImage = z.infer<typeof HeyAppuImageSchema>;

/**
 * A planner turn on our cloud (`POST /ai/heyappu/plan`, with the desktop's token). Fresh context every turn, no chat
 * history: the system prompt, then one user turn of text and pictures. The answer streams back as Server-Sent Events
 * (`HeyAppuPlanEvent`): `delta` as the model writes, unbuffered, then `done` with the usage, or `error`. `model`: a
 * catalog id AppuBot AI allows (absent: its default, Haiku).
 */
export const HeyAppuPlanRequestSchema = z.object({
  model: z.string().max(120).optional(),
  system: z.string().max(40_000),
  text: z.string().max(60_000),
  images: z.array(HeyAppuImageSchema).max(3),
  maxTokens: Int.min(1).max(2_000),
});
export type HeyAppuPlanRequest = z.infer<typeof HeyAppuPlanRequestSchema>;

export const HeyAppuUsageSchema = z.object({ input: Int.min(0), output: Int.min(0), cacheRead: Int.min(0).optional() });
export type HeyAppuUsage = z.infer<typeof HeyAppuUsageSchema>;

export const HeyAppuPlanEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('done'), usage: HeyAppuUsageSchema, model: z.string().max(120).optional() }),
  z.object({ type: z.literal('error'), code: z.enum(['no-plan', 'no-credit', 'rate-limited', 'model', 'bad-request', 'unavailable']), message: z.string().max(300) }),
]);
export type HeyAppuPlanEvent = z.infer<typeof HeyAppuPlanEventSchema>;

/** Fast checks on our cloud (`POST /ai/heyappu/check`), answered as JSON. The wording comes from `HEY_APPU_QUESTIONS`. */
export const HeyAppuCheckRequestSchema = z.object({
  model: z.string().max(120).optional(),
  questions: z.array(HeyAppuQuestionSchema).min(1).max(6),
  text: z.string().max(20_000),
  images: z.array(HeyAppuImageSchema).max(2),
});
export type HeyAppuCheckRequest = z.infer<typeof HeyAppuCheckRequestSchema>;
export const HeyAppuCheckResultSchema = z.object({ answers: z.array(HeyAppuAnswerSchema), usage: HeyAppuUsageSchema.optional() });
export type HeyAppuCheckResult = z.infer<typeof HeyAppuCheckResultSchema>;

/* ---------- a run, and the session the island shows ---------- */

/**
 * How a run ended. `asked`: the planner only said something, so the person has the turn. `stuck`: the same lines on an
 * unchanged screen a third time. `unverified`: done was claimed, the check didn't confirm it, and no turns were left.
 * `unreadable`: the model's reply couldn't be read twice (pick another model). `held`: frames were held too long.
 * `busy`: another actor (a bot) holds the computer.
 */
export const HeyAppuRunStatus = z.enum(['done', 'answered', 'asked', 'handed-off', 'stopped', 'denied', 'stuck', 'turn-limit', 'time-limit', 'unverified', 'failed', 'model-failed', 'unreadable', 'held', 'busy']);
export type HeyAppuRunStatus = z.infer<typeof HeyAppuRunStatus>;

/** The island's state. `heard`: the final words, with an instant command's chip; `asking`: a confirm pill is up. */
export const HeyAppuStatus = z.enum(['idle', 'listening', 'heard', 'thinking', 'working', 'asking', 'answer', 'handed-off', 'paused', 'done', 'error']);
export type HeyAppuStatus = z.infer<typeof HeyAppuStatus>;

/** Why a run is paused: the person took over (Drive), frames are held, or another actor holds the computer. */
export const HeyAppuPauseReason = z.enum(['took-over', 'frames-held', 'busy']);
export type HeyAppuPauseReason = z.infer<typeof HeyAppuPauseReason>;

/** Why Esc can't stop Hey Appu: an admin window is in front, or there is no global keyboard hook (Wayland). */
export const HeyAppuStopBlind = z.enum(['elevated', 'no-global-input']);
export type HeyAppuStopBlind = z.infer<typeof HeyAppuStopBlind>;

/**
 * What the person can do in one tap on the island about something in the way: sign in to a model that can plan, allow
 * the microphone, Accessibility or Screen Recording, or get the speech model.
 */
export const HeyAppuFix = z.enum(['sign-in', 'microphone', 'accessibility', 'screen-recording', 'speech']);
export type HeyAppuFix = z.infer<typeof HeyAppuFix>;

/** A modifier key, as the helper reports it held (`heyAppu.held`). */
export const HeyAppuModifier = z.enum(['control', 'shift', 'alt', 'command', 'fn']);
export type HeyAppuModifier = z.infer<typeof HeyAppuModifier>;

/** One step chip: a line's label in our words (`Click "Search"`), and how far it got. */
export const HeyAppuStepSchema = z.object({
  cmdId: z.string().min(1).max(64),
  label: z.string().max(120),
  verb: z.string().max(16),
  state: z.enum(['planned', 'checking', 'asking', 'running', 'done', 'denied', 'skipped', 'failed']),
  at: z.number().min(0),
});
export type HeyAppuStep = z.infer<typeof HeyAppuStepSchema>;

/** A task of the run's list. Ids are unique for the app's lifetime. `origin`: the person's own, or added by the model. */
export const HeyAppuTaskSchema = z.object({
  id: Int.min(0),
  title: z.string().max(HEY_APPU_LIMITS.noteChars),
  state: z.enum(['queued', 'active', 'done', 'stopped']),
  origin: z.enum(['person', 'model']),
  notes: z.array(z.string().max(HEY_APPU_LIMITS.noteChars)).max(20).optional(),
});
export type HeyAppuTask = z.infer<typeof HeyAppuTaskSchema>;

/** Where a request came from: the voice (push to talk, hands-free, wake word), the typed box, a routine, an outside agent. */
export const HeyAppuRequestOrigin = z.enum(['voice', 'typed', 'routine', 'outside']);
export type HeyAppuRequestOrigin = z.infer<typeof HeyAppuRequestOrigin>;

/**
 * Hey Appu's whole state as the island draws it (`heyAppu.state`, and `heyAppu.get`): sent whole on each change, and
 * small (the run's last steps only).
 * - `heard`: the words so far while listening; `instant`: an instant command's chip.
 * - `fallback`: the model this run fell back to, shown once per session as one word on the step chip.
 * - `screenTo`: the company that receives the screen ("Anthropic"); absent: the screen leaves this computer for no one.
 * - `voiceLocal`: speech is heard on this computer only.
 * - `result.fix`: what the person can do about a run that couldn't go, in one tap.
 * - `speech`: the speech model Hey Appu hears with (`settings.heyAppu.speech`, else the one for the system's language).
 * - `stopBlind`: Esc can't stop Hey Appu right now: an admin window is in front (Windows: the keyboard hook can't see
 *   it), or this desktop has no global keyboard hook at all (Wayland). With `no-global-input` Background and Drive
 *   runs are refused.
 */
export const HeyAppuStateSchema = z.object({
  enabled: z.boolean(),
  status: HeyAppuStatus,
  mode: HeyAppuMode,
  runId: z.string().max(64).optional(),
  request: z.object({ text: z.string().max(HEY_APPU_LIMITS.typedLineChars), origin: HeyAppuRequestOrigin, at: z.number().min(0) }).optional(),
  heard: z.string().max(2_000).optional(),
  instant: z.string().max(120).optional(),
  steps: z.array(HeyAppuStepSchema).max(50),
  tasks: z.array(HeyAppuTaskSchema).max(50),
  confirm: HeyAppuConfirmSchema.optional(),
  answer: z.object({ text: z.string().max(HEY_APPU_LIMITS.answerChars), spoken: z.boolean().optional() }).optional(),
  handoff: z.object({ botId: z.string().max(64), threadId: z.string().max(64) }).optional(),
  paused: z.object({ reason: HeyAppuPauseReason, by: z.string().max(80).optional() }).optional(),
  result: z.object({ status: HeyAppuRunStatus, message: z.string().max(300).optional(), fix: HeyAppuFix.optional().catch(undefined) }).optional(),
  /** the run waits for the person to agree that this company may receive the screen (status `asking`) */
  consent: z.object({ company: z.string().min(1).max(60) }).optional(),
  fallback: z.string().max(40).optional(),
  screenTo: z.string().max(60).optional(),
  /** the run plans on a slow model (an agent the person is signed in to), shown as Slow beside `screenTo` */
  slow: z.boolean().optional(),
  voiceLocal: z.boolean(),
  speech: z.string().max(64).optional(),
  stopBlind: HeyAppuStopBlind.optional(),
  /** a Live mode call is going (`heyAppu.live.*`) */
  live: z.object({ callId: z.string().min(1).max(64) }).optional(),
});
export type HeyAppuState = z.infer<typeof HeyAppuStateSchema>;

/** Hey Appu at rest (and while it is off). */
export const heyAppuIdle = (enabled: boolean, mode: HeyAppuMode = 'background'): HeyAppuState => ({ enabled, status: 'idle', mode, steps: [], tasks: [], voiceLocal: true });

/**
 * The agent cursor's states: idle follows the pointer, listening shows the voice level, working flies to targets,
 * waiting is the confirm pill's; error and done reset after a few seconds. With Reduce Motion it jumps.
 */
export const HeyAppuCursorState = z.enum(['idle', 'listening', 'thinking', 'working', 'waiting', 'paused', 'error', 'done']);
export type HeyAppuCursorState = z.infer<typeof HeyAppuCursorState>;

/** A drawing for the draw layer, placed in screen points on a display; `clear` removes them all. */
export const HeyAppuDrawEventSchema = z.discriminatedUnion('op', [
  /** `turn`: the planner turn it came from (the per-turn budgets count by it); `secure`: password fields on screen now, in points */
  z.object({ op: z.literal('add'), id: z.string().min(1).max(64), drawing: HeyAppuDrawingSchema, displayId: Int, runId: z.string().max(64), turn: Int.min(0).optional(), secure: z.array(HeyAppuRectSchema).max(64).optional() }),
  z.object({ op: z.literal('remove'), ids: z.array(z.string().max(64)).max(64) }),
  z.object({ op: z.literal('clear') }),
]);
export type HeyAppuDrawEvent = z.infer<typeof HeyAppuDrawEventSchema>;

/**
 * What happened to drawings (the planner hears it next turn): the person cleared them (Esc), dismissed one (a click),
 * moved or paused them; or the draw layer refused them (over a password field, unplaceable, past a budget).
 */
export const HeyAppuDrawFeedbackSchema = z.object({ kind: z.enum(['cleared', 'dismissed', 'moved', 'paused', 'resumed', 'refused']), ids: z.array(z.string().max(64)).max(64).optional() });
export type HeyAppuDrawFeedback = z.infer<typeof HeyAppuDrawFeedbackSchema>;

/**
 * Where a step's time went (ms): see (the frame), send (to the model), think (to its line), act (the gate and the
 * input), app (until the app showed it), check (a fast check); and the time spent waiting for the person.
 */
export const HeyAppuClocksSchema = z.object({
  see: z.number().min(0).optional(),
  send: z.number().min(0).optional(),
  think: z.number().min(0).optional(),
  act: z.number().min(0).optional(),
  app: z.number().min(0).optional(),
  check: z.number().min(0).optional(),
  person: z.number().min(0).optional(),
});
export type HeyAppuClocks = z.infer<typeof HeyAppuClocksSchema>;

/* ---------- history, routines, memory ---------- */

/**
 * One line of a run as the history keeps it. `label` is in our words and never holds typed text (`Type 12 characters`);
 * `reason`: the gate's, when it asked or refused; `clocks`: where its time went.
 */
export const HeyAppuStepRecordSchema = HeyAppuStepSchema.extend({
  origin: HeyAppuLineOrigin,
  reason: HeyAppuGateReason.optional(),
  clocks: HeyAppuClocksSchema,
});
export type HeyAppuStepRecord = z.infer<typeof HeyAppuStepRecordSchema>;

/**
 * A step of a saved routine: an action on the element with this role and name in the current table, never coordinates
 * or typed text. `type` only into a search field, with the request's `word` (1-based); `plan` hands that step to the
 * planner.
 */
export const HeyAppuRoutineStepSchema = z.object({
  action: z.enum(['press', 'focus', 'type', 'plan']),
  role: z.string().max(48).optional(),
  label: z.string().max(HEY_APPU_LIMITS.noteChars).optional(),
  word: Int.min(1).max(64).optional(),
});
export type HeyAppuRoutineStep = z.infer<typeof HeyAppuRoutineStepSchema>;

/** A saved routine: run it by saying "run" and its name. Replays ask again at every risky step. */
export const HeyAppuRoutineSchema = z.object({
  name: z.string().min(1).max(HEY_APPU_LIMITS.routineNameChars),
  request: z.string().min(1).max(512),
  app: z.string().max(120).optional(),
  steps: z.array(HeyAppuRoutineStepSchema).min(1).max(HEY_APPU_LIMITS.routineSteps),
  savedAt: z.number().min(0),
});
export type HeyAppuRoutine = z.infer<typeof HeyAppuRoutineSchema>;

/**
 * One finished run in the history (kept on this computer, the newest `historyRuns`). Secrets are redacted from its
 * words, and typed text is never kept. `routine`: the steps it would save as, when it can be saved (a clean, finished,
 * non-sensitive run); `replayOf`: the routine it replayed.
 */
export const HeyAppuRunRecordSchema = z.object({
  runId: RunIdSchema,
  request: z.object({ text: z.string().max(HEY_APPU_LIMITS.typedLineChars), origin: HeyAppuRequestOrigin, at: z.number().min(0) }),
  mode: HeyAppuMode,
  endedAt: z.number().min(0),
  status: HeyAppuRunStatus,
  message: z.string().max(300).optional(),
  answer: z.string().max(HEY_APPU_LIMITS.answerChars).optional(),
  app: z.string().max(120).optional(),
  model: z.string().max(80).optional(),
  turns: Int.min(0).optional(),
  steps: z.array(HeyAppuStepRecordSchema).max(HEY_APPU_LIMITS.historySteps),
  routine: z.array(HeyAppuRoutineStepSchema).max(HEY_APPU_LIMITS.routineSteps).optional(),
  replayOf: z.string().max(HEY_APPU_LIMITS.routineNameChars).optional(),
});
export type HeyAppuRunRecord = z.infer<typeof HeyAppuRunRecordSchema>;

/** A history row in a list: the run without its steps. */
export const HeyAppuRunSummarySchema = HeyAppuRunRecordSchema.omit({ steps: true, routine: true }).extend({ steps: Int.min(0), saveable: z.boolean() });
export type HeyAppuRunSummary = z.infer<typeof HeyAppuRunSummarySchema>;

/** Something Memory keeps: a task the person asked for, or a preference they stated. */
export const HeyAppuMemoryEntrySchema = z.object({ text: z.string().max(HEY_APPU_LIMITS.memoryChars), at: z.number().min(0) });
export type HeyAppuMemoryEntry = z.infer<typeof HeyAppuMemoryEntrySchema>;
export const HeyAppuMemorySchema = z.object({ tasks: z.array(HeyAppuMemoryEntrySchema).max(HEY_APPU_LIMITS.memoryTasks), prefs: z.array(HeyAppuMemoryEntrySchema).max(HEY_APPU_LIMITS.memoryPrefs) });
export type HeyAppuMemory = z.infer<typeof HeyAppuMemorySchema>;

/* ---------- Settings › Hey Appu ---------- */

/** A model pick as chat's model picker saves one (the same shape as `BackupModel`). Absent: Automatic. */
export const HeyAppuModelPickSchema = z.object({ providerId: z.string().min(1), modelId: z.string().optional(), effort: z.string().optional() });
export type HeyAppuModelPick = z.infer<typeof HeyAppuModelPickSchema>;

/** How readily Drive pauses when the person touches the mouse or keyboard. */
export const HeyAppuTolerance = z.enum(['sensitive', 'standard', 'assistive']);
export type HeyAppuTolerance = z.infer<typeof HeyAppuTolerance>;

/** Notes for one app (its bundle id or path), sent to the planner only while that app is in front. */
export const HeyAppuAppNotesSchema = z.object({ app: z.string().min(1).max(255), name: z.string().max(120).optional(), notes: z.array(z.string().max(HEY_APPU_LIMITS.noteChars)).max(HEY_APPU_LIMITS.notesPerApp) });
export type HeyAppuAppNotes = z.infer<typeof HeyAppuAppNotesSchema>;

/**
 * Settings › Hey Appu. Each field reads as its default when it is missing or unreadable (`.catch`), so saved settings
 * from any version parse, and a partial `settings.update` changes only the fields it names.
 * - `enabled`: the whole mode; off until it ships.
 * - `mode`: the mode a run starts in. `driveAllowed`: Drive may be picked (it needs Input Monitoring for the stop).
 * - `confirmations`: the confirm pill for risky lines (off: quitting, closing and purchases still ask). `countdownS`:
 *   the pill's countdown.
 * - `tolerance`: how readily Drive pauses for the person.
 * - `talkShortcut` / `openShortcut`: hold to talk, and open the typed box (Electron accelerators; empty: the default).
 * - `handsFree`: a tap of the talk shortcut listens until the end of speech. `wakeWord`: "Hey Appu", on this computer.
 * - `speak`: answers are read aloud.
 * - `planner` / `fastCheck`: the models, picked with chat's picker from its catalog (absent: Automatic).
 * - `limits`: the person's own turn and time limits for a run.
 * - `memory`: earlier tasks and preferences go to the planner. `appNotes`: notes per app.
 * - `privateApp`: Private mode's one app (its bundle id or path).
 * - `seeAppu`: frames may include AppuBot's own windows.
 * - `consent`: the companies the person agreed may receive the screen, and when.
 * - `defaultBot`: the bot long jobs go to (absent: the one named, else the most recent).
 * - `speech`: the speech model Hey Appu hears with (absent: Automatic, the one for the system's language; voiceModels.ts
 *   `speechModelFor`). Dictation keeps its own (`settings.voice.sttModel`).
 * - `introDone`: the island's first run (what to allow, the key, one try) was finished or closed.
 * - `offerHidden`: the island's "Turn on" row was dismissed while Hey Appu was off.
 */
export const HeyAppuSettingsSchema = z.object({
  enabled: z.boolean().catch(false),
  mode: HeyAppuMode.catch('background'),
  driveAllowed: z.boolean().catch(false),
  confirmations: z.boolean().catch(true),
  countdownS: Int.min(HEY_APPU_LIMITS.countdownMinS).max(HEY_APPU_LIMITS.countdownMaxS).catch(HEY_APPU_LIMITS.countdownS),
  tolerance: HeyAppuTolerance.catch('standard'),
  talkShortcut: z.string().max(64).catch(''),
  openShortcut: z.string().max(64).catch(''),
  handsFree: z.boolean().catch(false),
  wakeWord: z.boolean().catch(false),
  speak: z.boolean().catch(false),
  planner: HeyAppuModelPickSchema.optional().catch(undefined),
  fastCheck: HeyAppuModelPickSchema.optional().catch(undefined),
  limits: z.object({ turns: Int.min(1).max(30).optional(), seconds: Int.min(10).max(900).optional() }).optional().catch(undefined),
  memory: z.boolean().catch(false),
  appNotes: z.array(HeyAppuAppNotesSchema).max(HEY_APPU_LIMITS.noteApps).catch([]),
  privateApp: z.string().min(1).max(1024).optional().catch(undefined),
  seeAppu: z.boolean().catch(false),
  consent: z.array(z.object({ company: z.string().min(1).max(60), at: z.number().min(0) })).max(20).catch([]),
  defaultBot: z.string().min(1).max(64).optional().catch(undefined),
  speech: z.string().min(1).max(64).optional().catch(undefined),
  introDone: z.boolean().catch(false),
  offerHidden: z.boolean().catch(false),
});
export type HeyAppuSettings = z.infer<typeof HeyAppuSettingsSchema>;

export const HEY_APPU_SETTINGS_DEFAULTS: HeyAppuSettings = HeyAppuSettingsSchema.parse({});

/* ---------- gateway methods and events ---------- */

const RunId = RunIdSchema;
const Ok = z.object({ ok: z.literal(true) });

/** Live mode: an event of the call's channel at most this long as JSON, and a WebRTC offer at most this long */
export const HEY_APPU_LIVE_EVENT_CHARS = 64 * 1024;
export const HEY_APPU_LIVE_SDP_CHARS = 64 * 1024;
const CallId = z.string().min(1).max(64);
/** one realtime event as JSON (`type` and its fields) */
const LiveEvent = z.record(z.string(), z.unknown()).refine((e) => JSON.stringify(e).length <= HEY_APPU_LIVE_EVENT_CHARS, { message: 'Live event too long' });

/**
 * Hey Appu's methods, for this computer's own windows only (a paired device can't start or steer a run). Every one but
 * `heyAppu.get` refuses while `settings.heyAppu.enabled` is off.
 * - `heyAppu.get`: the state now.
 * - `heyAppu.check`: what the next run would plan with (null: nothing can plan, so the island says so before listening),
 *   and the companies the person hasn't agreed yet may see the screen.
 * - `heyAppu.fix`: one tap on the island's fix: `sign-in` opens the app where a model is signed in to; Accessibility and
 *   Screen Recording are asked for (System Settings opens where macOS no longer asks). The microphone and the speech
 *   model are the island's own (the window's microphone prompt, `voice.models.download`).
 * - `heyAppu.held`: the modifier keys held down now, so a held talk key ends when its keys come up even when the
 *   island never sees them come up (null: it can't be known here).
 * - `heyAppu.warm`: the island opened or the talk key went down: open the planner's connection, warm the default bot.
 * - `heyAppu.listen`: listening started, heard more (the words so far) or ended, from the island's microphone.
 * - `heyAppu.start`: a request, typed or heard (`pointer`: where the pointer was when the talk key came up, in screen
 *   points, for "click"). One that comes while a run is going is queued, or answered `busy`. A stop word (the whole
 *   request) is answered `stopped`: it stops the run and the queue at once, and at rest does nothing.
 * - `heyAppu.stop`: stop the run (`all`: the queue too, as Esc twice does).
 * - `heyAppu.confirm`: the person's answer to the confirm pill.
 * - `heyAppu.consent`: the person's answer to `state.consent`: Allow adds the company to `settings.heyAppu.consent` and
 *   the run goes on; Not now ends it.
 * - `heyAppu.mode`: the mode for the next run (Drive only when allowed; a run's mode never changes mid-run).
 * - `heyAppu.insert`: type a run's answer where the person is, through the gate.
 * - `heyAppu.drawn`: what the person did to drawings.
 * - `heyAppu.history` / `heyAppu.historyRun` / `heyAppu.historyClear`: the runs kept on this computer, newest first
 *   (`query` finds words of the request, the answer or the app), one run with its steps, and forgetting them all.
 * - `heyAppu.replay`: the run's request again, as a dry run.
 * - `heyAppu.routines` / `heyAppu.routineSave` / `heyAppu.routineDelete`: saved routines; a run is saved by name when
 *   its history row is `saveable`.
 * - `heyAppu.memory` / `heyAppu.memoryClear`: what Memory keeps, and forgetting it (earlier tasks too).
 * - `heyAppu.apps`: the apps open now with a window, for Private mode's app and notes per app (empty off the Mac).
 * - `heyAppu.live.start`: Live mode, a realtime voice call that sees the screen and acts through Hey Appu's session:
 *   `sdp` is this window's WebRTC offer (its microphone and an `oai-events` data channel), the answer comes back. The
 *   run asks consent for the call's company first.
 * - `heyAppu.live.event`: an event the call's data channel brought, passed on as it came.
 * - `heyAppu.live.next`: the events to send on the data channel, once there are some (an empty list after a while
 *   with none). This window asks again as soon as it has sent them. They never go through the event stream, so the
 *   screen never reaches a phone or a replay.
 * - `heyAppu.live.stop`: end the call and its run. `event`, `next` and `stop` refuse a call that isn't the current one.
 */
export const HeyAppuMethods = {
  'heyAppu.get': { params: z.object({}), result: HeyAppuStateSchema },
  'heyAppu.warm': { params: z.object({}), result: Ok },
  'heyAppu.check': {
    params: z.object({}),
    result: z.object({ planner: z.object({ label: z.string().max(80), company: z.string().max(60), slow: z.boolean().optional() }).nullable(), consent: z.array(z.string().max(60)).max(10) }),
  },
  'heyAppu.fix': { params: z.object({ fix: HeyAppuFix }), result: Ok },
  'heyAppu.held': { params: z.object({}), result: z.object({ modifiers: z.array(HeyAppuModifier).max(5).nullable() }) },
  'heyAppu.listen': { params: z.object({ phase: z.enum(['start', 'partial', 'end']), text: z.string().max(2_000).optional() }), result: Ok },
  'heyAppu.start': {
    params: z.object({ text: z.string().min(1).max(HEY_APPU_LIMITS.typedLineChars), origin: HeyAppuRequestOrigin, pointer: HeyAppuPointSchema.optional() }),
    result: z.object({ status: z.enum(['started', 'queued', 'busy', 'stopped']), runId: RunId.optional() }),
  },
  'heyAppu.stop': { params: z.object({ all: z.boolean().optional() }), result: Ok },
  'heyAppu.confirm': { params: z.object({ confirmId: z.string().min(1).max(64), allow: z.boolean() }), result: Ok },
  'heyAppu.consent': { params: z.object({ company: z.string().min(1).max(60), allow: z.boolean() }), result: Ok },
  'heyAppu.mode': { params: z.object({ mode: HeyAppuMode }), result: HeyAppuStateSchema },
  'heyAppu.insert': { params: z.object({ runId: RunId }), result: Ok },
  'heyAppu.drawn': { params: HeyAppuDrawFeedbackSchema, result: Ok },
  'heyAppu.history': { params: z.object({ query: z.string().max(200).optional(), limit: Int.min(1).max(HEY_APPU_LIMITS.historyRuns).optional() }), result: z.object({ runs: z.array(HeyAppuRunSummarySchema) }) },
  'heyAppu.historyRun': { params: z.object({ runId: RunId }), result: HeyAppuRunRecordSchema },
  'heyAppu.historyClear': { params: z.object({}), result: Ok },
  'heyAppu.replay': { params: z.object({ runId: RunId }), result: z.object({ status: z.enum(['started', 'queued', 'busy', 'stopped']), runId: RunId.optional() }) },
  'heyAppu.routines': { params: z.object({}), result: z.object({ routines: z.array(HeyAppuRoutineSchema) }) },
  'heyAppu.routineSave': { params: z.object({ runId: RunId, name: z.string().min(1).max(HEY_APPU_LIMITS.routineNameChars) }), result: HeyAppuRoutineSchema },
  'heyAppu.routineDelete': { params: z.object({ name: z.string().min(1).max(HEY_APPU_LIMITS.routineNameChars) }), result: Ok },
  'heyAppu.memory': { params: z.object({}), result: HeyAppuMemorySchema },
  'heyAppu.memoryClear': { params: z.object({}), result: Ok },
  'heyAppu.apps': { params: z.object({}), result: z.object({ apps: z.array(z.object({ name: z.string().max(120), bundleId: z.string().max(255).optional(), path: z.string().max(1024).optional() })).max(200) }) },
  'heyAppu.live.start': { params: z.object({ sdp: z.string().min(1).max(HEY_APPU_LIVE_SDP_CHARS) }), result: z.object({ callId: CallId, sdp: z.string() }) },
  'heyAppu.live.event': { params: z.object({ callId: CallId, event: LiveEvent }), result: Ok },
  'heyAppu.live.next': { params: z.object({ callId: CallId }), result: z.object({ events: z.array(z.record(z.string(), z.unknown())).max(64) }) },
  'heyAppu.live.stop': { params: z.object({ callId: CallId }), result: Ok },
} as const;

/** Hey Appu's events: its state (whole, on each change), the gate deciding about a line, and drawings for the draw layer. */
export const HeyAppuEvents = {
  'heyAppu.state': HeyAppuStateSchema,
  'heyAppu.safety': HeyAppuSafetySchema,
  'heyAppu.draw': HeyAppuDrawEventSchema,
} as const;
