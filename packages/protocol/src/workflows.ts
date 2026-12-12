/**
 * Workflows: a board of steps joined by connections, that runs on its own. Each step is a node at a place on the board
 * with an output on its right and an input on its left; a connection carries one step's result into the next. A run
 * starts from a trigger (by hand, or on its schedule), from Run on the board, or from one step; its steps run once
 * every step feeding them is done. An `agent` step is a turn of one bot in a thread of its own (never the bot's current
 * chat), an `approval` waits for the person, an `output` sends the result on, a `wait` waits, a `prompt` is text
 * that feeds the next step. A step may be tried again on its own (`retries`, with longer waits each time) and may let
 * the run carry on when it fails (`onFail`). A run that starts while another of the same workflow is going waits its
 * turn, never dropped (up to `WORKFLOW_QUEUE_MAX`). Methods and events only: `wire.ts` wires them in.
 */
import { z } from 'zod';
import { FileAttachmentSchema, Id, Timestamp } from './entities';

export const WORKFLOWS_MAX = 200;
export const WORKFLOW_NODES_MAX = 200;
export const WORKFLOW_EDGES_MAX = 400;
export const WORKFLOW_GROUPS_MAX = 100;
export const WORKFLOW_NAME_MAX = 160;
/** a step's text, at most */
export const WORKFLOW_TEXT_MAX = 20_000;
/** a question or a notice, at most */
export const WORKFLOW_NOTE_MAX = 2_000;
export const WORKFLOW_RETRIES_MAX = 5;
/** runs of one workflow waiting behind the one going */
export const WORKFLOW_QUEUE_MAX = 20;
/** runs kept per workflow, newest first */
export const WORKFLOW_RUNS_KEPT = 50;
/** runs the board asks for at a time (its history shows them; Show older runs asks for the next) */
export const WORKFLOW_RUN_PAGE = 20;
/** a run's step records (its steps' tries) the board keeps, the newest */
export const WORKFLOW_STEP_RECORDS_MAX = 2_000;
/** a step's output kept on its run, at most */
export const WORKFLOW_OUTPUT_MAX = 32_000;
/** how long before each try again of a step, in turn (the last repeats) */
export const WORKFLOW_RETRY_WAIT_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000] as const;
/** an agent step gives up after this unless it says otherwise */
export const WORKFLOW_TIMEOUT_DEFAULT_MIN = 30;
export const WORKFLOW_TIMEOUT_MAX_MIN = 24 * 60;
/** a wait step, at most: a week */
export const WORKFLOW_WAIT_MAX_MIN = 7 * 24 * 60;
/** an approval that expires does so within a week */
export const WORKFLOW_EXPIRE_MAX_H = 7 * 24;
/** a step's input (what feeds it, joined) is cut to this */
export const WORKFLOW_INPUT_MAX = 32_000;
/** a workflow as saved, at most (its JSON, in bytes) */
export const WORKFLOW_BYTES_MAX = 1024 * 1024;
/** a step's settings, at most */
export const WORKFLOW_NODE_KEYS_MAX = 32;
/** answer fields a step declares, at most */
export const WORKFLOW_FIELDS_MAX = 20;
export const WORKFLOW_FIELD_NAME_MAX = 40;
/** a check expression, at most */
export const WORKFLOW_CHECK_MAX = 500;

/** the board: positions snap to this grid */
export const WORKFLOW_GRID = 8;
/** a new step's size, and the bounds a step of each kind may be resized within (w × h; null: the height follows) */
export const WORKFLOW_NODE_SIZE = { w: 300, h: 240 } as const;
export const WORKFLOW_NODE_BOUNDS: Record<WorkflowNodeKind, { w: [number, number]; h: [number, number] | null; default: { w: number; h: number } }> = {
  trigger: { w: [240, 480], h: null, default: { w: 320, h: 152 } },
  prompt: { w: [240, 640], h: [151, 640], default: { w: 320, h: 151 } },
  agent: { w: [304, 720], h: [160, 960], default: { w: 360, h: 240 } },
  approval: { w: [260, 560], h: null, default: { w: 320, h: 180 } },
  output: { w: [240, 480], h: null, default: { w: 320, h: 200 } },
  wait: { w: [240, 480], h: null, default: { w: 320, h: 120 } },
  condition: { w: [280, 520], h: null, default: { w: 340, h: 200 } },
  llm: { w: [304, 720], h: [200, 960], default: { w: 360, h: 300 } },
  asset: { w: [200, 480], h: null, default: { w: 280, h: 240 } },
  unknown: { w: [240, 480], h: null, default: { w: 320, h: 120 } },
};

/** what a step's answer field holds: text, a number, a whole number, yes or no, a list of texts, or one of its labels */
export const WORKFLOW_FIELD_TYPES = ['text', 'number', 'integer', 'boolean', 'list', 'choice'] as const;
export type WorkflowFieldType = (typeof WORKFLOW_FIELD_TYPES)[number];
/** a value a step gives by name, which later steps put into text (`{{name}}`) and checks (read from a step's `answer`) */
export interface WorkflowField {
  name: string;
  type: WorkflowFieldType;
  /** a choice's labels */
  labels: string[];
  /** a step may leave it out */
  optional: boolean;
}
/**
 * A step's answer fields as the person writes them, a field a line (or split by `;`): `name: type`, `name?` when it
 * may be left out, `a | b` or `one of a, b` for a choice. Kept as written, so what doesn't read yet is shown, not lost.
 */
const Answer = z.string().max(WORKFLOW_NOTE_MAX).optional();

/** the chat services a bot's account can be on, which a message trigger listens on and a send step posts to */
export const WORKFLOW_SERVICES = ['telegram', 'slack', 'discord', 'whatsapp', 'imessage'] as const;
export type WorkflowService = (typeof WORKFLOW_SERVICES)[number];
/** the services a step names as its own type (a message trigger or send step of one of these); 'message' is any of them */
export const WORKFLOW_BRANDS = ['telegram', 'slack', 'discord'] as const;
export type WorkflowBrand = (typeof WORKFLOW_BRANDS)[number];
/** a reaction a send step can put on the message that started the run */
export const WORKFLOW_REACTIONS = ['👍', '👀', '🎉', '❤️', '🔥'] as const;
export const WORKFLOW_CONV_MAX = 200;
const MessageWatch = {
  /** the bot account it listens on (a Telegram channel's or a messenger's id); absent: none chosen yet */
  via: z.string().max(80).optional(),
  /** only messages in this conversation (a chat, a channel); absent: any */
  conv: z.string().max(WORKFLOW_CONV_MAX).optional(),
  /** only messages with this in them (any case); absent: any */
  contains: z.string().max(WORKFLOW_CONV_MAX).optional(),
};

/**
 * What starts a run. `message`: a message to the bot (in a direct chat, or mentioning it) on one of its accounts on
 * any chat service; `telegram`, `slack`, `discord`: the same on that service. The message is the run's input.
 */
export const WorkflowTriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual') }),
  /** `cron`: 5 or 6 fields, in the computer's own time zone */
  z.object({ type: z.literal('schedule'), cron: z.string().min(1).max(120) }),
  z.object({ type: z.literal('message'), ...MessageWatch }),
  z.object({ type: z.literal('telegram'), ...MessageWatch }),
  z.object({ type: z.literal('slack'), ...MessageWatch }),
  /** `role`: only messages from someone with this role in the server (its id); absent: anyone */
  z.object({ type: z.literal('discord'), ...MessageWatch, role: z.string().max(80).optional() }),
]);
export type WorkflowTrigger = z.infer<typeof WorkflowTriggerSchema>;

const NodeBase = {
  id: Id,
  /** its top-left corner on the board */
  x: z.number().finite(),
  y: z.number().finite(),
  /** its size when resized (absent: its kind's default) */
  w: z.number().positive().optional(),
  h: z.number().positive().optional(),
  /** what the person calls it (absent: named after its kind) */
  name: z.string().max(WORKFLOW_NAME_MAX).optional(),
  /** locked: it can't be moved, resized, edited or run */
  locked: z.boolean().optional(),
  /** settings a newer version of the app wrote that this one doesn't know: kept as they are, never dropped */
  more: z.record(z.string(), z.unknown()).optional(),
};
const StepBase = {
  ...NodeBase,
  /** tries again on its own this many times when it fails */
  retries: z.number().int().min(0).max(WORKFLOW_RETRIES_MAX).default(0),
  /** an agent step's turn is stopped and counted as failed after this many minutes */
  timeoutMin: z.number().int().min(1).max(WORKFLOW_TIMEOUT_MAX_MIN).optional(),
  /** once it has failed for good: the run stops (failed), or carries on past it */
  onFail: z.enum(['stop', 'continue']).default('stop'),
};

export const WorkflowTriggerNodeSchema = z.object({
  ...StepBase,
  kind: z.literal('trigger'),
  trigger: WorkflowTriggerSchema.default({ type: 'schedule', cron: '0 9 * * *' }),
  /** the run's input, as named values: a run started with input gives them from one JSON object */
  answer: Answer,
});
export const WorkflowPromptNodeSchema = z.object({ ...StepBase, kind: z.literal('prompt'), text: z.string().max(WORKFLOW_TEXT_MAX).default('') });
export const WorkflowAgentNodeSchema = z.object({
  ...StepBase,
  kind: z.literal('agent'),
  /** the bot that does it (absent: none chosen yet, so it can't run) */
  botId: Id.optional(),
  /** what the bot is asked; `{{input}}`, `{{previous}}`, `{{date}}`, `{{time}}` and earlier steps' fields are filled in */
  task: z.string().max(WORKFLOW_TEXT_MAX).default(''),
  /** the answer comes back as one JSON object with these fields */
  answer: Answer,
});
export const WorkflowApprovalNodeSchema = z.object({
  ...StepBase,
  kind: z.literal('approval'),
  question: z.string().max(WORKFLOW_NOTE_MAX).default(''),
  /** declined: the run stops (declined), or carries on */
  onDecline: z.enum(['stop', 'continue']).default('stop'),
  /** unanswered this long, it counts as declined */
  expireHours: z.number().int().min(1).max(WORKFLOW_EXPIRE_MAX_H).optional(),
});
/**
 * Where a send step's text goes: `notify`, a notification on the person's computer and phone; `file`, written to a
 * file on this computer; `chat`, a bot's chat in the app; `message` (any service) or a brand: out through one of the
 * bots' chat accounts.
 */
export const WORKFLOW_OUTPUT_TARGETS = ['notify', 'file', 'chat', 'message', ...WORKFLOW_BRANDS] as const;
export type WorkflowOutputTarget = (typeof WORKFLOW_OUTPUT_TARGETS)[number];
export const WorkflowOutputNodeSchema = z.object({
  ...StepBase,
  kind: z.literal('output'),
  target: z.enum(WORKFLOW_OUTPUT_TARGETS).default('notify'),
  title: z.string().max(WORKFLOW_NAME_MAX).default(''),
  /** empty: the step's input is sent */
  message: z.string().max(WORKFLOW_NOTE_MAX).default(''),
  /** file: where it's written (a full path, or `~/…` in the home folder); it is replaced each run */
  path: z.string().max(1024).optional(),
  /** chat: the bot whose chat it goes into; `asNote`, the bot says it there, else it goes to the bot as from the person */
  botId: Id.optional(),
  asNote: z.boolean().optional(),
  /**
   * message and the brands: `reply` answers the message that started the run, `react` puts `emoji` on it (both where
   * it came in); `post` sends it into `conv` on the account `via`
   */
  action: z.enum(['reply', 'post', 'react']).optional(),
  via: z.string().max(80).optional(),
  conv: z.string().max(WORKFLOW_CONV_MAX).optional(),
  emoji: z.string().max(16).optional(),
});
export const WorkflowWaitNodeSchema = z.object({ ...StepBase, kind: z.literal('wait'), minutes: z.number().int().min(1).max(WORKFLOW_WAIT_MAX_MIN).default(5) });
/** the files an asset step takes: pictures (PNG, JPEG, GIF, WebP), clips (MP4, MOV) and sounds (MP3, M4A, WAV, AAC, OGG, FLAC) */
export const WORKFLOW_ASSET_TYPES = [
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/ogg', 'audio/flac', 'audio/x-flac',
] as const;
/** A file kept on this computer (one of the Library's, or one uploaded to it), ready on its own: its output is the file. */
export const WorkflowAssetNodeSchema = z.object({ ...StepBase, kind: z.literal('asset'), file: FileAttachmentSchema.optional() });
/**
 * A model's answer to a prompt, with no bot's tools or memory: `system` sets how it answers, and it runs on
 * `providerId`/`modelId`/`effort` (else the model the workflow's model steps use by default).
 */
export const WorkflowLlmNodeSchema = z.object({
  ...StepBase,
  kind: z.literal('llm'),
  /** `{{input}}`, `{{previous}}`, `{{date}}`, `{{time}}` and earlier steps' fields are filled in */
  prompt: z.string().max(WORKFLOW_TEXT_MAX).default(''),
  system: z.string().max(WORKFLOW_TEXT_MAX).default(''),
  providerId: Id.optional(),
  modelId: z.string().optional(),
  effort: z.string().optional(),
  /** the answer comes back as one JSON object with these fields */
  answer: Answer,
});
/**
 * A fork: the run goes on down its yes or its no connections. With a `check` (tests over the fields that reach it,
 * `priority = high and count > 2`) that decides, with no model; else a model reads the input against the `rule` and
 * answers yes or no (on `providerId`/`modelId`/`effort`, else the model the workflow's model steps use by default).
 */
export const WorkflowConditionNodeSchema = z.object({
  ...StepBase,
  kind: z.literal('condition'),
  rule: z.string().max(WORKFLOW_NOTE_MAX).default(''),
  check: z.string().max(WORKFLOW_CHECK_MAX).default(''),
  providerId: Id.optional(),
  modelId: z.string().optional(),
  effort: z.string().optional(),
});
/**
 * A step of a kind a newer version of the app made: its settings kept whole (`raw`) and given back as they were, so
 * the workflow loses nothing here. It can't be run or edited until the app is updated.
 */
export const WorkflowUnknownNodeSchema = z.object({ ...StepBase, kind: z.literal('unknown'), raw: z.record(z.string(), z.unknown()) });

const NODE_SCHEMAS = {
  trigger: WorkflowTriggerNodeSchema, prompt: WorkflowPromptNodeSchema, agent: WorkflowAgentNodeSchema, approval: WorkflowApprovalNodeSchema,
  output: WorkflowOutputNodeSchema, wait: WorkflowWaitNodeSchema, condition: WorkflowConditionNodeSchema, llm: WorkflowLlmNodeSchema, asset: WorkflowAssetNodeSchema, unknown: WorkflowUnknownNodeSchema,
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const PLACE_KEYS = ['id', 'x', 'y', 'w', 'h', 'name', 'locked'] as const;
/**
 * A step as read: one of a kind this version doesn't know becomes an `unknown` step holding it whole, an `unknown`
 * step of a kind it does know is itself again, and settings it doesn't know go into `more` (and back out on the next read).
 */
export function readWorkflowNode(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  const { more, ...rest } = raw;
  let all: Record<string, unknown> = { ...(isObj(more) ? more : {}), ...rest };
  if (all.kind === 'unknown' && isObj(all.raw) && typeof all.raw.kind === 'string' && all.raw.kind in NODE_SCHEMAS && all.raw.kind !== 'unknown') {
    const place = Object.fromEntries(PLACE_KEYS.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]));
    all = { ...all.raw, ...place };
  }
  const kind = typeof all.kind === 'string' && all.kind in NODE_SCHEMAS ? (all.kind as keyof typeof NODE_SCHEMAS) : undefined;
  if (!kind) {
    const place = Object.fromEntries(PLACE_KEYS.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]));
    return { ...place, kind: 'unknown', raw: all };
  }
  const shape = NODE_SCHEMAS[kind].shape as Record<string, unknown>;
  const extra = Object.fromEntries(Object.entries(all).filter(([k]) => !(k in shape)));
  const known = Object.fromEntries(Object.entries(all).filter(([k]) => k in shape));
  // a value this version doesn't take (a newer type of trigger, say): the step is kept whole, as one of a newer kind
  if (kind !== 'unknown' && typeof all.id === 'string' && !NODE_SCHEMAS[kind].safeParse(known).success) {
    const place = Object.fromEntries(PLACE_KEYS.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]));
    return { ...place, kind: 'unknown', raw: all };
  }
  return Object.keys(extra).length ? { ...known, more: extra } : known;
}

const WorkflowNodeUnion = z.discriminatedUnion('kind', [
  WorkflowTriggerNodeSchema, WorkflowPromptNodeSchema, WorkflowAgentNodeSchema, WorkflowApprovalNodeSchema, WorkflowOutputNodeSchema,
  WorkflowWaitNodeSchema, WorkflowConditionNodeSchema, WorkflowLlmNodeSchema, WorkflowAssetNodeSchema, WorkflowUnknownNodeSchema,
]);
export const WorkflowNodeSchema = z.preprocess(readWorkflowNode, WorkflowNodeUnion) as unknown as z.ZodType<z.output<typeof WorkflowNodeUnion>, z.input<typeof WorkflowNodeUnion>>;
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;
export type WorkflowNodeKind = WorkflowNode['kind'];
/** the kinds a person can add (`unknown` only ever comes from a newer app) */
export const WORKFLOW_NODE_KINDS = ['trigger', 'prompt', 'asset', 'agent', 'llm', 'approval', 'output', 'wait', 'condition'] as const satisfies readonly WorkflowNodeKind[];
/** what flows along a connection */
export const WORKFLOW_PORT_TYPES = ['text', 'image', 'video', 'audio', 'file'] as const;
export type WorkflowPortType = (typeof WORKFLOW_PORT_TYPES)[number];
/**
 * What each kind takes in and gives out (no input: it starts a run, or is ready on its own): the types its input
 * accepts, and `branches` for a condition, whose output is two ports, yes and no.
 */
export const WORKFLOW_PORTS: Record<WorkflowNodeKind, { input: boolean; output: boolean; accepts: readonly WorkflowPortType[]; branches?: true }> = {
  trigger: { input: false, output: true, accepts: [] },
  prompt: { input: false, output: true, accepts: [] },
  agent: { input: true, output: true, accepts: WORKFLOW_PORT_TYPES },
  approval: { input: true, output: true, accepts: ['text'] },
  output: { input: true, output: false, accepts: ['text'] },
  wait: { input: true, output: true, accepts: ['text'] },
  condition: { input: true, output: true, accepts: ['text'], branches: true },
  llm: { input: true, output: true, accepts: ['text'] },
  asset: { input: false, output: true, accepts: [] },
  unknown: { input: true, output: true, accepts: WORKFLOW_PORT_TYPES },
};
/** a condition's two ways on */
export const WorkflowBranch = z.enum(['yes', 'no']);
export type WorkflowBranch = z.infer<typeof WorkflowBranch>;

/** one step's result into another's input (from a condition: its yes or its no) */
export const WorkflowEdgeSchema = z.object({ id: Id, from: Id, to: Id, branch: WorkflowBranch.optional() });
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;

/** steps kept together on the board: they move as one, and fold into one card when `collapsed` */
export const WorkflowGroupSchema = z.object({
  id: Id,
  /** what the person calls it (empty: a plain group name) */
  name: z.string().max(WORKFLOW_NAME_MAX).default(''),
  ids: z.array(Id).min(1).max(WORKFLOW_NODES_MAX),
  collapsed: z.boolean().optional(),
});
export type WorkflowGroup = z.infer<typeof WorkflowGroupSchema>;

/**
 * What the person puts on the board around the steps: notes, free text, shapes and ink. Saved with the workflow but
 * kept apart from its steps, so a run never sees them.
 */
export const WORKFLOW_TONES = ['yellow', 'orange', 'red', 'pink', 'blue', 'teal', 'green'] as const;
export const WorkflowToneSchema = z.enum(WORKFLOW_TONES);
export type WorkflowTone = z.infer<typeof WorkflowToneSchema>;
/** a tone, or `ink`: the board's own text colour */
export const WorkflowInkSchema = z.enum(['ink', ...WORKFLOW_TONES]);
export type WorkflowInk = z.infer<typeof WorkflowInkSchema>;
export const WORKFLOW_ANNOTATIONS_MAX = 300;
export const WORKFLOW_STROKES_MAX = 500;
export const WORKFLOW_STROKE_POINTS_MAX = 2_000;
export const WORKFLOW_NOTE_SIDE = 240;
export const WORKFLOW_TEXT_PX = [12, 120] as const;
export const WORKFLOW_SHAPES = ['rect', 'circle', 'diamond', 'triangle', 'triangleDown', 'oval', 'star'] as const;
export type WorkflowShapeKind = (typeof WORKFLOW_SHAPES)[number];

const MarkBase = { id: Id, x: z.number().finite(), y: z.number().finite(), locked: z.boolean().optional() };
export const WorkflowNoteSchema = z.object({
  ...MarkBase,
  kind: z.literal('note'),
  w: z.number().positive().default(WORKFLOW_NOTE_SIDE),
  h: z.number().positive().default(WORKFLOW_NOTE_SIDE),
  text: z.string().max(WORKFLOW_NOTE_MAX).default(''),
  /** the paper's colour */
  tone: WorkflowToneSchema.default('yellow'),
  /** the text's colour: the paper's own text colour, or a tone mixed into it */
  ink: WorkflowInkSchema.default('ink'),
  font: z.enum(['sans', 'mono']).default('sans'),
  size: z.enum(['sm', 'md', 'lg', 'xl']).default('md'),
  align: z.enum(['left', 'center', 'right', 'justify']).default('left'),
  bold: z.boolean().optional(),
  /** who wrote it, shown at its foot unless \`showAuthor\` is false */
  author: z.string().max(WORKFLOW_NAME_MAX).optional(),
  showAuthor: z.boolean().optional(),
});
export const WorkflowTextSchema = z.object({
  ...MarkBase,
  kind: z.literal('text'),
  text: z.string().max(WORKFLOW_NOTE_MAX).default(''),
  font: z.enum(['sans', 'mono']).default('sans'),
  /** in px */
  size: z.number().int().min(WORKFLOW_TEXT_PX[0]).max(WORKFLOW_TEXT_PX[1]).default(14),
  /** the width it wraps at, once set by dragging a side (absent: as wide as its longest line) */
  w: z.number().positive().optional(),
  bold: z.boolean().optional(),
  align: z.enum(['left', 'center', 'right', 'justify']).default('left'),
  tone: WorkflowInkSchema.default('ink'),
});
export const WorkflowShapeSchema = z.object({
  ...MarkBase,
  kind: z.literal('shape'),
  shape: z.enum(WORKFLOW_SHAPES).default('rect'),
  w: z.number().positive().default(208),
  h: z.number().positive().default(128),
  tone: WorkflowInkSchema.default('ink'),
  /** shown in its middle */
  text: z.string().max(WORKFLOW_NOTE_MAX).default(''),
});
export const WorkflowAnnotationSchema = z.discriminatedUnion('kind', [WorkflowNoteSchema, WorkflowTextSchema, WorkflowShapeSchema]);
export type WorkflowAnnotation = z.infer<typeof WorkflowAnnotationSchema>;
export type WorkflowNote = z.infer<typeof WorkflowNoteSchema>;
export type WorkflowText = z.infer<typeof WorkflowTextSchema>;
export type WorkflowShape = z.infer<typeof WorkflowShapeSchema>;
/** a line drawn on the board: a thin pen or a wide see-through marker, as wide as it looked when drawn; its points as x, y pairs */
export const WorkflowStrokeSchema = z.object({
  id: Id,
  pen: z.enum(['pen', 'marker']),
  tone: WorkflowInkSchema.default('ink'),
  width: z.number().positive().max(960),
  points: z.array(z.number().finite()).max(WORKFLOW_STROKE_POINTS_MAX * 2).refine((p) => p.length % 2 === 0),
});
export type WorkflowStroke = z.infer<typeof WorkflowStrokeSchema>;

export const WorkflowRunStatus = z.enum(['queued', 'running', 'waiting', 'done', 'failed', 'stopped', 'declined']);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatus>;
export const WorkflowStepStatus = z.enum(['pending', 'running', 'waiting', 'done', 'failed', 'skipped', 'stopped']);
export type WorkflowStepStatus = z.infer<typeof WorkflowStepStatus>;

export const WorkflowTokensSchema = z.object({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative() });
export type WorkflowTokens = z.infer<typeof WorkflowTokensSchema>;

/**
 * A workflow saved before steps had places on a board (an ordered list, with the trigger beside it) becomes a board:
 * its trigger first, then each step to its right, each joined to the one before.
 */
function fromList(raw: Record<string, unknown>, withTrigger: boolean): Record<string, unknown> {
  const steps = Array.isArray(raw.steps) ? (raw.steps as Record<string, unknown>[]) : [];
  const nodes: Record<string, unknown>[] = [];
  const old = withTrigger ? (raw.trigger as { kind?: string; cron?: string } | undefined) : undefined;
  if (withTrigger) nodes.push({ id: `${String(raw.id ?? 'wf')}-trigger`, kind: 'trigger', x: 0, y: 0, trigger: old?.kind === 'schedule' && old.cron ? { type: 'schedule', cron: old.cron } : { type: 'manual' } });
  for (const s of steps) {
    const at = { x: nodes.length * (WORKFLOW_NODE_SIZE.w + 64), y: 0 };
    const { kind, prompt, passPrevious: _p, text, ...rest } = s as Record<string, unknown> & { kind?: string };
    if (kind === 'ask') nodes.push({ ...rest, ...at, kind: 'agent', task: prompt ?? '' });
    else if (kind === 'notify') nodes.push({ ...rest, ...at, kind: 'output', target: 'notify', message: text ?? '' });
    else nodes.push({ ...rest, ...at, kind, ...(text !== undefined ? { text } : {}) });
  }
  const edges = nodes.slice(1).map((n, i) => ({ id: `${String(nodes[i]!.id)}-${String(n.id)}`, from: nodes[i]!.id, to: n.id }));
  const { steps: _s, ...keep } = raw;
  if (withTrigger) delete keep.trigger;
  return { ...keep, nodes, edges };
}
const boardOf = (withTrigger: boolean) => (raw: unknown) =>
  (raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).steps) && !Array.isArray((raw as Record<string, unknown>).nodes) ? fromList(raw as Record<string, unknown>, withTrigger) : raw);

export const WorkflowSchema = z.preprocess(boardOf(true), z.object({
  id: Id,
  name: z.string().min(1).max(WORKFLOW_NAME_MAX),
  /** paused: its triggers don't start it (Run still does) */
  enabled: z.boolean().default(true),
  nodes: z.array(WorkflowNodeSchema).max(WORKFLOW_NODES_MAX).default([]),
  edges: z.array(WorkflowEdgeSchema).max(WORKFLOW_EDGES_MAX).default([]),
  groups: z.array(WorkflowGroupSchema).max(WORKFLOW_GROUPS_MAX).default([]),
  annotations: z.array(WorkflowAnnotationSchema).max(WORKFLOW_ANNOTATIONS_MAX).default([]),
  strokes: z.array(WorkflowStrokeSchema).max(WORKFLOW_STROKES_MAX).default([]),
  /** when a schedule trigger runs it next (on and scheduled only) */
  nextRunAt: Timestamp.optional(),
  /** the bot that made it from its chat (`agent.workflows.create`); absent when the person made it */
  madeBy: Id.optional(),
  /** its newest run, for the switcher */
  lastRun: z.object({ id: Id, number: z.number().int(), status: WorkflowRunStatus, at: Timestamp, dryRun: z.boolean().optional() }).optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
}));
export type Workflow = z.infer<typeof WorkflowSchema>;

/** where a run's message came in: the service, the bot's account, the conversation and the message itself */
export const WorkflowOriginSchema = z.object({
  service: z.enum(WORKFLOW_SERVICES),
  via: z.string(),
  conv: z.string(),
  /** a Slack thread it was in */
  thread: z.string().optional(),
  /** the message's own id there */
  replyTo: z.string().optional(),
  /** who wrote it */
  who: z.string().optional(),
});
export type WorkflowOrigin = z.infer<typeof WorkflowOriginSchema>;
/** a conversation a bot's account had a message from lately, for the pickers */
export const WorkflowPlaceSchema = z.object({ service: z.enum(WORKFLOW_SERVICES), via: z.string(), conv: z.string(), name: z.string().optional(), at: Timestamp });
export type WorkflowPlace = z.infer<typeof WorkflowPlaceSchema>;
/** a role in one of the servers a Discord account's bot is in */
export const WorkflowRoleSchema = z.object({ id: z.string(), name: z.string(), server: z.string().optional() });
export type WorkflowRole = z.infer<typeof WorkflowRoleSchema>;

export const WorkflowAttemptSchema = z.object({ startedAt: Timestamp, endedAt: Timestamp.optional(), error: z.string().optional() });
export type WorkflowAttempt = z.infer<typeof WorkflowAttemptSchema>;

export const WorkflowStepRunSchema = z.object({
  stepId: Id,
  status: WorkflowStepStatus,
  attempts: z.array(WorkflowAttemptSchema).default([]),
  /** what the step was given: an agent step's task as sent, an approval's question, a notice's text */
  sent: z.string().optional(),
  /** what it gave: a bot's reply, a prompt's text, the input an approval or a wait passes on */
  output: z.string().optional(),
  /** the named values it gave (its answer fields; a trigger's, from the run's input) */
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
  /** a condition's way on */
  branch: WorkflowBranch.optional(),
  /** the file it gave (an asset step's) */
  file: FileAttachmentSchema.optional(),
  /** an approval's answer, and the person's note with it */
  answer: z.enum(['approved', 'declined', 'expired']).optional(),
  note: z.string().optional(),
  /** an agent step's thread (archived once the run is over) */
  threadId: Id.optional(),
  tokens: WorkflowTokensSchema.optional(),
  /** a wait step's end, a try again's time, or an approval's expiry */
  wakeAt: Timestamp.optional(),
  startedAt: Timestamp.optional(),
  endedAt: Timestamp.optional(),
  /** when a retry of the run last put it back to pending: its own tries again count from here */
  resetAt: Timestamp.optional(),
  /** taken as it was from an earlier run (a run from one step reuses the results before it) */
  reused: z.boolean().optional(),
});
export type WorkflowStepRun = z.infer<typeof WorkflowStepRunSchema>;

export const WorkflowRunSchema = z.preprocess(boardOf(false), z.object({
  id: Id,
  workflowId: Id,
  /** 1, 2, 3… per workflow */
  number: z.number().int().positive(),
  trigger: z.enum(['manual', 'schedule', 'message']),
  /** what it started from: the whole board, a trigger, one step (`only`) or one step and everything after it */
  from: z.object({ nodeId: Id, only: z.boolean().optional() }).optional(),
  /** what it was started with (`{{input}}`) */
  input: z.string().max(WORKFLOW_TEXT_MAX).optional(),
  /** a run a message started: where it came in, so a send step can reply there */
  origin: WorkflowOriginSchema.optional(),
  dryRun: z.boolean().default(false),
  status: WorkflowRunStatus,
  /** the workflow as it was when the run started: later edits don't change a run */
  name: z.string(),
  nodes: z.array(WorkflowNodeSchema),
  edges: z.array(WorkflowEdgeSchema).default([]),
  /** one per node, in the same order; a node the run doesn't reach is skipped */
  stepRuns: z.array(WorkflowStepRunSchema),
  tokens: WorkflowTokensSchema.optional(),
  error: z.string().optional(),
  createdAt: Timestamp,
  startedAt: Timestamp.optional(),
  endedAt: Timestamp.optional(),
}));
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

/** a run that is still going (or waiting its turn) */
export const isLiveRun = (r: Pick<WorkflowRun, 'status'>): boolean => r.status === 'queued' || r.status === 'running' || r.status === 'waiting';

const WorkflowFields = z.object({
  name: z.string().min(1).max(WORKFLOW_NAME_MAX),
  enabled: z.boolean(),
  nodes: z.array(WorkflowNodeSchema).max(WORKFLOW_NODES_MAX),
  edges: z.array(WorkflowEdgeSchema).max(WORKFLOW_EDGES_MAX),
  groups: z.array(WorkflowGroupSchema).max(WORKFLOW_GROUPS_MAX),
  annotations: z.array(WorkflowAnnotationSchema).max(WORKFLOW_ANNOTATIONS_MAX),
  strokes: z.array(WorkflowStrokeSchema).max(WORKFLOW_STROKES_MAX),
});

/** saved versions kept per workflow, newest first */
export const WORKFLOW_VERSIONS_KEPT = 50;
/** an edit saves a version when the newest is at least this old */
export const WORKFLOW_AUTO_VERSION_MS = 5 * 60_000;
/** why a version was saved: an edit (at most every few minutes), just before a restore, just before a run */
export const WorkflowVersionKindSchema = z.enum(['auto', 'restore', 'run']);
export type WorkflowVersionKind = z.infer<typeof WorkflowVersionKindSchema>;
export const WorkflowVersionInfoSchema = z.object({ id: Id, workflowId: Id, kind: WorkflowVersionKindSchema, at: Timestamp });
export type WorkflowVersionInfo = z.infer<typeof WorkflowVersionInfoSchema>;
/** a version with its board as it was */
export const WorkflowVersionSchema = WorkflowVersionInfoSchema.extend({
  nodes: z.array(WorkflowNodeSchema).max(WORKFLOW_NODES_MAX),
  edges: z.array(WorkflowEdgeSchema).max(WORKFLOW_EDGES_MAX).default([]),
  groups: z.array(WorkflowGroupSchema).max(WORKFLOW_GROUPS_MAX).default([]),
  annotations: z.array(WorkflowAnnotationSchema).max(WORKFLOW_ANNOTATIONS_MAX).default([]),
  strokes: z.array(WorkflowStrokeSchema).max(WORKFLOW_STROKES_MAX).default([]),
});
export type WorkflowVersion = z.infer<typeof WorkflowVersionSchema>;

/** folders the workflows are sorted into (a workflow in at most one), at most */
export const WORKFLOW_FOLDERS_MAX = 200;
export const WORKFLOW_FOLDER_NAME_MAX = 80;
export const WorkflowFolderSchema = z.object({ id: Id, name: z.string().min(1).max(WORKFLOW_FOLDER_NAME_MAX) });
export type WorkflowFolder = z.infer<typeof WorkflowFolderSchema>;
/** the folders in order, and which folder each workflow is in (a workflow in none isn't listed) */
export const WorkflowFoldersSchema = z.object({ folders: z.array(WorkflowFolderSchema).max(WORKFLOW_FOLDERS_MAX).default([]), placement: z.record(z.string(), Id).default({}) });
export type WorkflowFolders = z.infer<typeof WorkflowFoldersSchema>;
/** a change to the folders: a new one (with workflows put in it), a new name, gone (its workflows in none), workflows moved */
export const WorkflowFolderActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create'), id: Id, name: z.string().min(1).max(WORKFLOW_FOLDER_NAME_MAX), workflowIds: z.array(Id).max(WORKFLOWS_MAX).optional() }),
  z.object({ type: z.literal('rename'), folderId: Id, name: z.string().min(1).max(WORKFLOW_FOLDER_NAME_MAX) }),
  z.object({ type: z.literal('delete'), folderId: Id }),
  z.object({ type: z.literal('place'), workflowIds: z.array(Id).min(1).max(WORKFLOWS_MAX), folderId: Id.nullable() }),
]);
export type WorkflowFolderAction = z.infer<typeof WorkflowFolderActionSchema>;

export const WorkflowMethods = {
  'workflows.list': { params: z.object({}).default({}), result: z.array(WorkflowSchema) },
  'workflows.create': { params: WorkflowFields.partial(), result: WorkflowSchema },
  /**
   * `base`: the `updatedAt` of the copy the patch was made from. When the computer's copy is newer, nothing is saved
   * and the call fails with `conflict`, its data the computer's copy (to put the two together and save again).
   */
  'workflows.update': { params: z.object({ id: Id, patch: WorkflowFields.partial(), base: Timestamp.optional() }), result: WorkflowSchema },
  'workflows.delete': { params: z.object({ id: Id }), result: z.object({ ok: z.literal(true) }) },
  /** a workflow's saved versions, newest first (without the boards) */
  'workflows.versions': { params: z.object({ id: Id }), result: z.array(WorkflowVersionInfoSchema) },
  /** one version with its board, to look at */
  'workflows.version': { params: z.object({ id: Id, versionId: Id }), result: WorkflowVersionSchema },
  /** the board goes back to a version; the board as it was is saved as a version first */
  'workflows.restore': { params: z.object({ id: Id, versionId: Id }), result: WorkflowSchema },
  'workflows.folders': { params: z.object({}).default({}), result: WorkflowFoldersSchema },
  'workflows.folder': { params: WorkflowFolderActionSchema, result: WorkflowFoldersSchema },
  /**
   * Run it now: the whole board, or from `from` (a trigger and what follows it; a step and what follows it, reusing
   * the newest results before it; with `only`, that step alone). `dryRun` walks it without asking a bot or telling anyone.
   * `replay`, from a message trigger: again on the last message that trigger ran on.
   */
  'workflows.run': {
    params: z.object({ id: Id, input: z.string().max(WORKFLOW_TEXT_MAX).optional(), dryRun: z.boolean().optional(), from: Id.optional(), only: z.boolean().optional(), replay: z.boolean().optional() }),
    result: WorkflowRunSchema,
  },
  /** a workflow's runs, newest first; `before`: only those numbered below it (the next page) */
  'workflows.runs': { params: z.object({ id: Id, limit: z.number().int().min(1).max(WORKFLOW_RUNS_KEPT).optional(), before: z.number().int().min(1).optional() }), result: z.array(WorkflowRunSchema) },
  /** stop a run going or waiting its turn */
  'workflows.stop': { params: z.object({ runId: Id }), result: WorkflowRunSchema },
  /** a failed, stopped or declined run goes on from the steps it ended at, keeping what the steps before gave */
  'workflows.retry': { params: z.object({ runId: Id }), result: WorkflowRunSchema },
  /** the person's answer to the approval a run waits on; `note` goes with it */
  /** the conversations the bots' chat accounts had messages from lately, newest first */
  'workflows.places': { params: z.object({}).default({}), result: z.array(WorkflowPlaceSchema) },
  /** the roles in the servers of Discord account `via` (none while it isn't connected) */
  'workflows.roles': { params: z.object({ via: z.string().max(80) }), result: z.array(WorkflowRoleSchema) },
  'workflows.answer': { params: z.object({ runId: Id, approve: z.boolean(), note: z.string().max(WORKFLOW_NOTE_MAX).optional(), nodeId: Id.optional() }), result: WorkflowRunSchema },
} as const;

/**
 * A step as a bot writes it (the same JSON the board saves): one without an id gets one, one without a place is put
 * after the others, and an agent step without a bot asks the bot that wrote it.
 */
const agentNode = <T extends z.ZodRawShape>(s: z.ZodObject<T>) => s.extend({ id: Id.optional(), x: z.number().finite().optional(), y: z.number().finite().optional() });
export const AgentWorkflowNodeSchema = z.discriminatedUnion('kind', [
  agentNode(WorkflowTriggerNodeSchema), agentNode(WorkflowPromptNodeSchema), agentNode(WorkflowAgentNodeSchema),
  agentNode(WorkflowApprovalNodeSchema), agentNode(WorkflowOutputNodeSchema), agentNode(WorkflowWaitNodeSchema), agentNode(WorkflowConditionNodeSchema), agentNode(WorkflowLlmNodeSchema), agentNode(WorkflowAssetNodeSchema),
]);
export type AgentWorkflowNode = z.infer<typeof AgentWorkflowNodeSchema>;
/** a connection as a bot writes it: by the steps' ids (from a condition, with its yes or no) */
export const AgentWorkflowEdgeSchema = z.object({ from: Id, to: Id, branch: WorkflowBranch.optional() });

const AgentWorkflowFields = z.object({
  name: z.string().min(1).max(WORKFLOW_NAME_MAX),
  enabled: z.boolean(),
  nodes: z.array(AgentWorkflowNodeSchema).min(1).max(WORKFLOW_NODES_MAX),
  /** absent: each step joined to the one before, in the order given */
  edges: z.array(AgentWorkflowEdgeSchema).max(WORKFLOW_EDGES_MAX),
});
const AgentText = z.object({ text: z.string() });

/**
 * A bot's workflow tools: each answers in words for the bot. Making one, changing its steps, connections or schedule,
 * turning it on and a real run wait for the person's Allow in the bot's chat; a new name, pausing it and a dry run don't.
 */
export const AgentWorkflowMethods = {
  'agent.workflows.list': { params: z.object({}).default({}), result: AgentText },
  'agent.workflows.get': { params: z.object({ id: Id }), result: AgentText },
  'agent.workflows.create': { params: AgentWorkflowFields.partial({ enabled: true, edges: true }), result: AgentText.extend({ id: Id }) },
  'agent.workflows.update': { params: z.object({ id: Id, patch: AgentWorkflowFields.partial() }), result: AgentText.extend({ id: Id }) },
  'agent.workflows.run': { params: z.object({ id: Id, input: z.string().max(WORKFLOW_TEXT_MAX).optional(), dryRun: z.boolean().optional() }), result: AgentText.extend({ runId: Id }) },
  'agent.workflows.runs': { params: z.object({ id: Id, limit: z.number().int().min(1).max(10).optional() }), result: AgentText },
} as const;

export const WorkflowEvents = {
  'workflow.updated': WorkflowSchema,
  'workflow.deleted': z.object({ id: Id }),
  /** the folders changed */
  'workflow.folders': WorkflowFoldersSchema,
  /** a workflow's versions changed (one saved, or the workflow gone) */
  'workflow.versions': z.object({ id: Id, versions: z.array(WorkflowVersionInfoSchema) }),
  /** a run started, moved on or ended */
  'workflow.run': WorkflowRunSchema,
} as const;
