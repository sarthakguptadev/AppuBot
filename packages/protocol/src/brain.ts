/**
 * The cloud brain: one per account, on AppuBot's servers. It keeps the account's cloud chats, memory, routines and
 * tasks, answers in the chat itself, and starts a cloud computer only for a task that needs one (the computer is
 * created for the task, its home restored, and removed when the task ends). Apps reach it over one socket per device:
 *
 * - `POST /v1/brain/ticket` (signed in) gives a short-lived ticket; `GET /v1/brain/socket?ticket=…` upgrades;
 * - the app sends `hello` with the last `seq` it holds and gets every committed entry after it, then live frames;
 * - committed entries (`entry`) carry an account-wide `seq`, the resume cursor; `live` frames are a preview of a
 *   turn in progress and may be dropped, so an app that misses some loses nothing once the turn's entries arrive.
 *
 * Off for everyone until launch: the backend answers `brain_off` for an account whose switch isn't on.
 *
 * Every route is under `BRAIN_API_PREFIX` and listed in `BRAIN_ROUTES`. Task steps are `tool` entries carrying the
 * call's id and the task's id; the task itself moves through `BrainTaskState` (a `task` frame each time). Push
 * (`BrainPushSchema`) reaches a person with no socket open, for the triggers in `BrainNoticeCode`.
 */
import { z } from 'zod';
import { BotSchema, PushKindSchema } from './entities';
import { PlanId } from './planSignIn';

/** the version of the frames below; a brain answers `hello` with its own */
export const BRAIN_PROTOCOL = 1;
/** where the brain's routes live on the backend (under `CLOUD_API_URL`) */
export const BRAIN_API_PREFIX = '/v1/brain';
/** a ticket opens one socket within this long */
export const BRAIN_TICKET_TTL_MS = 60_000;
/** an app that says nothing for this long is closed; `ping` keeps it open (answered without waking the brain) */
export const BRAIN_IDLE_CLOSE_MS = 5 * 60_000;
/** what a `hello` replays at most; further behind, the brain sends `resync` and the app reads the chats again */
export const BRAIN_REPLAY_MAX = 500;
/** limits of what an app sends */
export const BRAIN_LIMITS = { text: 32_000, clientId: 64, title: 200 } as const;
/** a file read from the saved home is this big at most, whatever the plan */
export const BRAIN_FILE_READ_MAX = 25 * 1024 * 1024;
/** an app's `ping` (answered `pong`) at least this often keeps its socket open: well under BRAIN_IDLE_CLOSE_MS */
export const BRAIN_PING_EVERY_MS = 60_000;

const Id = z.string().min(1).max(64);

/** the REST routes under `BRAIN_API_PREFIX`: all signed in (bearer), except `socket`, which takes a ticket */
export const BRAIN_ROUTES = {
  /** `BrainStatusSchema` */
  status: { method: 'GET', path: '' },
  /** `BrainTicketSchema` */
  ticket: { method: 'POST', path: '/ticket' },
  /** `?ticket=`: the socket (`BrainClientFrameSchema` in, `BrainServerFrameSchema` out) */
  socket: { method: 'GET', path: '/socket' },
  /** `BrainBotsSchema`: the account's cloud bots */
  bots: { method: 'GET', path: '/bots' },
  /** `BrainChatsSchema` */
  chats: { method: 'GET', path: '/chats' },
  /** `BrainChatPatchSchema` in, `BrainChatSchema` out */
  chatPatch: { method: 'PATCH', path: '/chats/:id' },
  /** the chat and its entries go; `{ ok: true }` */
  chatDelete: { method: 'DELETE', path: '/chats/:id' },
  /** `?after=<seq>&chat=<id>&limit=<n>` (limit up to 500): `BrainEntriesSchema`, oldest first */
  entries: { method: 'GET', path: '/entries' },
  /** `BrainTasksSchema`: those still going first, then the last ended ones */
  tasks: { method: 'GET', path: '/tasks' },
  /** `?path=` (a folder of the last saved home, `/` is the home): `BrainFilesSchema` */
  files: { method: 'GET', path: '/files' },
  /**
   * `?path=` (a file of the last saved home): its bytes with a `content-type` by name, for every app. A file over
   * `BRAIN_FILE_READ_MAX` (or the plan's `uploadMaxBytes`, whichever is smaller) answers 413 `too_large`.
   */
  fileRead: { method: 'GET', path: '/files/read' },
  /** `BrainPushRegisterSchema` in, `{ ok: true }`: a phone's notifications while the app is closed */
  pushRegister: { method: 'POST', path: '/push' },
  /** `BrainPushRemoveSchema` in, `{ ok: true }` */
  pushRemove: { method: 'DELETE', path: '/push' },
  /** `BrainMemoriesSchema` */
  memory: { method: 'GET', path: '/memory' },
  /** `{ ok: true }` */
  memoryDelete: { method: 'DELETE', path: '/memory/:id' },
  /** `BrainRoutinesSchema` */
  routines: { method: 'GET', path: '/routines' },
  /** `{ ok: true }` */
  routineDelete: { method: 'DELETE', path: '/routines/:id' },
} as const;
export type BrainRoute = keyof typeof BRAIN_ROUTES;

/** where a message came from or a reply goes, beside the apps */
export const BrainChannelKind = z.enum(['telegram', 'imessage', 'slack', 'discord', 'whatsapp', 'email']);
export type BrainChannelKind = z.infer<typeof BrainChannelKind>;

export const BrainPlan = z.enum(['free', 'starter', 'pro', 'ultra']);
export type BrainPlan = z.infer<typeof BrainPlan>;

/** What an account's plan allows on the brain and its computer. `null`: no limit. */
export const BrainCapsSchema = z.object({
  messagesPerDay: z.number().int().nullable(),
  /** messages a day on AppuBot's own model; own keys and plans aren't counted */
  aiMessagesPerDay: z.number().int().nullable(),
  historyDays: z.number().int().nullable(),
  brainStorageBytes: z.number().int(),
  /** the computer's home, saved between tasks */
  storageBytes: z.number().int(),
  /** saved versions of the home kept, the latest included */
  versions: z.number().int(),
  uploadMaxBytes: z.number().int(),
  computer: z.object({ cpu: z.number().int(), memory: z.number().int() }),
  /** computer time this account may still use, in ms, net of what it used (the free plan's one hour); null: no limit */
  computerMsLeft: z.number().int().nullable(),
  /** chat on the brain ends then: the free plan's start plus its days (`free.cloudDays`); null on a paid plan */
  cloudEndsAt: z.number().int().nullable(),
  /** channels (Telegram and the rest) on the brain */
  channels: z.boolean(),
});
export type BrainCaps = z.infer<typeof BrainCapsSchema>;

export const BrainUsageSchema = z.object({
  /** today's messages (UTC day) */
  messagesToday: z.number().int(),
  aiMessagesToday: z.number().int(),
  storageBytes: z.number().int(),
  brainStorageBytes: z.number().int(),
  computerMsUsed: z.number().int(),
});
export type BrainUsage = z.infer<typeof BrainUsageSchema>;

/** `GET /v1/brain`: whether the brain is on for this account, and what its plan allows */
export const BrainStatusSchema = z.object({
  enabled: z.boolean(),
  plan: BrainPlan.nullable(),
  caps: BrainCapsSchema.nullable(),
  usage: BrainUsageSchema.nullable(),
  /** the last saved home, if any: what the Files view shows */
  home: z.object({ version: z.number().int(), savedAt: z.number().int(), bytes: z.number().int() }).nullable(),
  /** phones and the web come with a plan, and this person is on none */
  reach: z.literal('plan').optional().catch(undefined),
  /** beside `reach`: this person had no free week and can't start one */
  week: z.literal('none').optional().catch(undefined),
  /** the free week is over and what the bots keep is still there, to take back to a computer: deleted soon after this */
  keptUntil: z.number().int().optional(),
});
export type BrainStatus = z.infer<typeof BrainStatusSchema>;

export const BrainTicketSchema = z.object({ ticket: z.string(), url: z.string(), expiresAt: z.number().int() });
export type BrainTicket = z.infer<typeof BrainTicketSchema>;

export const BrainChatSchema = z.object({
  id: Id,
  title: z.string().max(BRAIN_LIMITS.title),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  /** the seq of the chat's newest entry */
  lastSeq: z.number().int(),
  /** the cloud bot this chat is with (`BotSchema.id`, one of `ready.bots`) */
  botId: Id,
  /** a chat that is a channel's conversation (a Telegram chat…): replies go there too */
  channel: z.object({ kind: BrainChannelKind, id: Id, conversation: z.string().min(1).max(256), name: z.string().max(BRAIN_LIMITS.title).optional() }).optional(),
});
export type BrainChat = z.infer<typeof BrainChatSchema>;

export const BrainToolStatus = z.enum(['running', 'done', 'failed']);
export type BrainToolStatus = z.infer<typeof BrainToolStatus>;

/**
 * A task's life: `queued` (waiting for the account's one computer) → `starting` (a computer is being made) →
 * `restoring` (its home is coming back from the last save) → `running` (the agent works; `waiting` while it needs the
 * person, a question or a sign-in, with a `needs_you` notice; it leaves `waiting` at the next entry in its chat) → `saving` (the home goes back to storage) → `done`, `failed` or `cancelled`.
 */
export const BrainTaskState = z.enum(['queued', 'starting', 'restoring', 'running', 'waiting', 'saving', 'done', 'failed', 'cancelled']);
export type BrainTaskState = z.infer<typeof BrainTaskState>;
export const BRAIN_TASK_ENDED: readonly BrainTaskState[] = ['done', 'failed', 'cancelled'];

/**
 * One committed entry of a chat. `tool` entries carry the call's id; a call's later states (done, failed) are new
 * entries with the same `callId`, so an app keeps the newest per id.
 */
export const BrainEntrySchema = z.object({
  seq: z.number().int(),
  id: Id,
  chatId: Id,
  turnId: Id.optional(),
  at: z.number().int(),
  kind: z.enum(['user', 'assistant', 'tool', 'note', 'task', 'error']),
  text: z.string().optional(),
  /** the app's own id for a message it sent (`send.clientId`) */
  clientId: z.string().max(BRAIN_LIMITS.clientId).optional(),
  tool: z.object({
    callId: Id,
    name: z.string(),
    title: z.string().optional(),
    status: BrainToolStatus,
    /** set on a step of a task's computer */
    taskId: Id.optional(),
  }).optional(),
  task: z.object({ taskId: Id, state: BrainTaskState, title: z.string() }).optional(),
  /** a `user` entry that came from a channel, not an app */
  source: z.object({ channel: BrainChannelKind, from: z.string().max(BRAIN_LIMITS.title).optional() }).optional(),
});
export type BrainEntry = z.infer<typeof BrainEntrySchema>;

export const BrainTaskSchema = z.object({
  id: Id,
  chatId: Id,
  title: z.string(),
  state: BrainTaskState,
  agent: z.string(),
  createdAt: z.number().int(),
  startedAt: z.number().int().nullable(),
  endedAt: z.number().int().nullable(),
  steps: z.number().int(),
  error: z.string().nullable(),
  /** the id of the chat tool call that started it (its `tool` entries carry the same id), null when a routine did */
  callId: Id.nullable(),
  /** what the task is waiting for while `waiting` (shown to the person) */
  waitingFor: z.string().nullable(),
});
export type BrainTask = z.infer<typeof BrainTaskSchema>;

export const BrainTurnState = z.enum(['queued', 'running', 'done', 'failed', 'cancelled']);
export type BrainTurnState = z.infer<typeof BrainTurnState>;

export const BrainNoticeCode = z.enum([
  /** a task finished, failed or was stopped */
  'task_ended',
  /** a turn ended with a reply while no app of the person's had a socket open (a scheduled prompt's answer…) */
  'reply',
  /** a task waits for the person (a question, a sign-in) */
  'needs_you',
  /** the free week ends soon (`daysLeft`) */
  'free_ending',
  /** the free week ended: chat on the brain stopped and its cloud data was removed */
  'free_ended',
  /** a plan limit was reached (`limit` names it) */
  'limit',
  /** the home is nearly full or full */
  'storage',
  /** a plan the person signed in to stopped working on the cloud computers and needs a new sign-in (`plan` names it) */
  'plan_reconnect',
]);
export type BrainNoticeCode = z.infer<typeof BrainNoticeCode>;

/** a notice; `needs_you`, `task_ended` and `reply` always name their chat, `plan_reconnect` its plan */
export const BrainNoticeSchema = z.object({
  code: BrainNoticeCode,
  at: z.number().int(),
  chatId: Id.optional(),
  taskId: Id.optional(),
  daysLeft: z.number().int().optional(),
  limit: z.enum(['messages', 'ai', 'storage', 'computer', 'brain_storage', 'credits']).optional(),
  /** `limit: 'credits'`: how many Usage Credits are left (0: none). `limit: 'computer'`: 0 where a computer had none left to run on, absent where as many as the plan allows are on */
  creditsLeft: z.number().nonnegative().optional(),
  /** `limit: 'computer'` on Free: the day's free computers are used up for everyone */
  day: z.literal(true).optional(),
  plan: PlanId.optional(),
}).refine((n) => !(n.code === 'needs_you' || n.code === 'task_ended' || n.code === 'reply') || !!n.chatId, { message: 'chatId: required for this notice', path: ['chatId'] })
  .refine((n) => n.code !== 'plan_reconnect' || !!n.plan, { message: 'plan: required for this notice', path: ['plan'] });
export type BrainNotice = z.infer<typeof BrainNoticeSchema>;

/**
 * What a person with no brain socket open is sent, on the apps' push socket (`GET /v1/presence`) and the phone's
 * notifications: one per notice. Apps open the chat or task it names.
 */
export const BrainPushSchema = z.object({ type: z.literal('brain'), at: z.number().int(), notice: BrainNoticeSchema, text: z.string().max(200).optional() });
export type BrainPush = z.infer<typeof BrainPushSchema>;

/** `POST /v1/brain/push`: a phone's FCM token and which notifications it wants while the app is closed */
export const BrainPushRegisterSchema = z.object({
  token: z.string().min(1).max(4096),
  platform: z.enum(['ios', 'android']),
  kinds: z.object({ done: z.boolean(), needsYou: z.boolean() }).default({ done: true, needsYou: true }),
  /** the notification shows what the bot said */
  previews: z.boolean().default(true),
});
export type BrainPushRegister = z.infer<typeof BrainPushRegisterSchema>;
export const BrainPushRemoveSchema = z.object({ token: z.string().min(1).max(4096) });
export type BrainPushRemove = z.infer<typeof BrainPushRemoveSchema>;

/**
 * The data of a brain notification sent through the relay's `/push` (FCM), beside its title and body: the same keys
 * a computer's notifications carry, with `deviceId` `brain` and the chat as the thread, so the phone opens it the same way.
 * For someone on a shared plan or a team it is `brain:<account id>`: whose cloud the chat is in.
 */
export const BrainRelayPushDataSchema = z.object({
  nid: z.string().min(1).max(64),
  kind: PushKindSchema,
  deviceId: z.string().regex(/^brain(:[\w-]{1,100})?$/),
  threadId: Id,
  taskId: Id.optional(),
});
export type BrainRelayPushData = z.infer<typeof BrainRelayPushDataSchema>;

// --- channels (the backend's channel webhooks and senders, not the apps) ---
/** a channel connection and one conversation on it: one chat per (`id`, `conversation`) */
export const BrainChannelRefSchema = z.object({
  kind: BrainChannelKind,
  /** the account's connection to the channel (a Telegram bot…) */
  id: Id,
  /** the conversation on it (a Telegram chat id, a Slack channel…) */
  conversation: z.string().min(1).max(256),
});
export type BrainChannelRef = z.infer<typeof BrainChannelRefSchema>;

/**
 * A message from a channel, as the backend hands it to the brain (the object's `POST /channel/in`). `clientId` is
 * `<channel id>:<update id>` and makes a redelivery safe, like `send.clientId`. The brain keeps one chat per
 * conversation (its `chat.channel` set), commits the message as a `user` entry with its `source`, counts it in
 * the day's messages and queues a turn. Errors: `brain_off`, `limit`, `free_ended`.
 */
export const BrainChannelInboundSchema = z.object({
  clientId: z.string().min(1).max(BRAIN_LIMITS.clientId),
  channel: BrainChannelRefSchema.extend({ name: z.string().max(BRAIN_LIMITS.title).optional() }),
  /** who wrote it, as the channel names them */
  from: z.string().max(BRAIN_LIMITS.title).optional(),
  text: z.string().min(1).max(BRAIN_LIMITS.text),
  /** the channel's id of the message it answers */
  replyTo: z.string().max(256).optional(),
});
export type BrainChannelInbound = z.infer<typeof BrainChannelInboundSchema>;
/** `duplicate`: this `clientId` was taken before; the ids are the first delivery's */
export const BrainChannelInboundResultSchema = z.object({ chatId: Id, turnId: Id, duplicate: z.boolean() });
export type BrainChannelInboundResult = z.infer<typeof BrainChannelInboundResultSchema>;

/**
 * What the brain sends out on a channel conversation's chat: the turn's reply once committed, its error when it
 * failed, or a task there waiting on the person (`needs_you`). `replyTo` is the inbound message's id it answers.
 */
export const BrainChannelOutboundSchema = z.object({
  channel: BrainChannelRefSchema,
  chatId: Id,
  turnId: Id,
  kind: z.enum(['reply', 'error', 'needs_you']),
  text: z.string().max(BRAIN_LIMITS.text),
  replyTo: z.string().max(256).optional(),
});
export type BrainChannelOutbound = z.infer<typeof BrainChannelOutboundSchema>;

// --- import of a computer's bots (the backend's migration, not the apps) ---
/** a routine from a computer: its cron and zone as they were there, or `once` for a one-off at the cron's next time */
export const BrainImportRoutineSchema = z.object({
  /** its id on the computer: the same import never adds it twice */
  sourceId: z.string().min(1).max(128),
  botName: z.string().max(BRAIN_LIMITS.title),
  title: z.string().min(1).max(BRAIN_LIMITS.title),
  prompt: z.string().min(1).max(BRAIN_LIMITS.text),
  cron: z.string().min(1).max(120),
  timeZone: z.string().min(1).max(64),
  enabled: z.boolean(),
  /** where its answers went on the computer (a chat, a channel), kept as a hint for the chat it lands in */
  deliverTo: z.string().max(256).nullable(),
  once: z.boolean().optional(),
});
export type BrainImportRoutine = z.infer<typeof BrainImportRoutineSchema>;
/** a channel connection from a computer; its tokens are already in the vault (`secretIds`) */
export const BrainImportChannelSchema = z.object({
  kind: z.enum(['telegram', 'slack', 'discord', 'whatsapp', 'imessage']),
  sourceId: z.string().min(1).max(128),
  botName: z.string().max(BRAIN_LIMITS.title),
  secretIds: z.array(Id).max(16),
  allowedUsers: z.array(z.string().max(256)).max(500),
  /** the channel's own name for it (@bot, a workspace…) */
  handle: z.string().max(256),
});
export type BrainImportChannel = z.infer<typeof BrainImportChannelSchema>;
/** the home saved to storage from the computer: becomes the brain's newest home */
export const BrainHomePointerSchema = z.object({ version: z.number().int().min(1), savedAt: z.number().int(), bytes: z.number().int().min(0) });
export type BrainHomePointer = z.infer<typeof BrainHomePointerSchema>;
/**
 * The object's `POST /import` (backend only): what a computer had, added to the brain. The same `importId` again
 * changes nothing; `POST /import/undo` (`BrainImportUndoSchema`) removes exactly what that import added.
 */
export const BrainImportSchema = z.object({
  importId: Id,
  routines: z.array(BrainImportRoutineSchema).max(500),
  channels: z.array(BrainImportChannelSchema).max(100),
  home: BrainHomePointerSchema.nullable(),
});
export type BrainImport = z.infer<typeof BrainImportSchema>;
export const BrainImportResultSchema = z.object({ importId: Id, duplicate: z.boolean(), routines: z.number().int(), channels: z.number().int(), home: z.boolean() });
export type BrainImportResult = z.infer<typeof BrainImportResultSchema>;
export const BrainImportUndoSchema = z.object({ importId: Id });
export type BrainImportUndo = z.infer<typeof BrainImportUndoSchema>;

// --- frames an app sends ---
export const BrainClientFrameSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), v: z.number().int(), lastSeq: z.number().int().min(0).optional() }),
  /** a message: to a chat, or (no `chatId`) to a new one with the bot `botId` names. `clientId` makes a resend safe */
  z.object({ t: z.literal('send'), clientId: z.string().min(1).max(BRAIN_LIMITS.clientId), chatId: Id.optional(), botId: Id.optional(), text: z.string().min(1).max(BRAIN_LIMITS.text) }),
  z.object({ t: z.literal('cancel'), turnId: Id }),
  z.object({ t: z.literal('task.cancel'), taskId: Id }),
  /** an answer to a `waiting` task, or a word to a running one */
  z.object({ t: z.literal('task.message'), taskId: Id, text: z.string().min(1).max(BRAIN_LIMITS.text) }),
]).superRefine((f, ctx) => {
  if (f.t === 'send' && !f.chatId && !f.botId) ctx.addIssue({ code: 'custom', message: 'botId: required for a new chat', path: ['botId'] });
});
export type BrainClientFrame = z.infer<typeof BrainClientFrameSchema>;

// --- frames the brain sends ---
export const BrainServerFrameSchema = z.discriminatedUnion('t', [
  /** the answer to `hello`: the newest seq, then the entries after the app's `lastSeq` follow as `entry` frames */
  z.object({ t: z.literal('ready'), v: z.number().int(), seq: z.number().int(), bots: z.array(BotSchema), chats: z.array(BrainChatSchema), tasks: z.array(BrainTaskSchema) }),
  /** a cloud bot was added or changed, or (`removed`) taken away */
  z.object({ t: z.literal('bot'), bot: BotSchema, removed: z.boolean().optional() }),
  z.object({ t: z.literal('entry'), entry: BrainEntrySchema }),
  z.object({ t: z.literal('chat'), chat: BrainChatSchema }),
  z.object({ t: z.literal('task'), task: BrainTaskSchema }),
  /** a turn in progress, as it streams; may be dropped */
  z.object({ t: z.literal('live'), chatId: Id, turnId: Id, text: z.string().optional(), reasoning: z.string().optional() }),
  z.object({ t: z.literal('turn'), chatId: Id, turnId: Id, state: BrainTurnState }),
  /** a `send` was taken (once per `clientId`, a resend gets the same answer) */
  z.object({ t: z.literal('accepted'), clientId: z.string(), chatId: Id, turnId: Id }),
  z.object({ t: z.literal('notice'), notice: BrainNoticeSchema }),
  /** the app was too far behind to replay: read `/v1/brain/chats` and entries again */
  z.object({ t: z.literal('resync'), seq: z.number().int() }),
  z.object({ t: z.literal('error'), code: z.string(), message: z.string(), clientId: z.string().optional() }),
]);
export type BrainServerFrame = z.infer<typeof BrainServerFrameSchema>;

// --- REST answers ---
export const BrainBotsSchema = z.object({ bots: z.array(BotSchema) });
export type BrainBots = z.infer<typeof BrainBotsSchema>;
export const BrainChatsSchema = z.object({ chats: z.array(BrainChatSchema) });
export type BrainChats = z.infer<typeof BrainChatsSchema>;
export const BrainEntriesSchema = z.object({ entries: z.array(BrainEntrySchema), more: z.boolean() });
export type BrainEntries = z.infer<typeof BrainEntriesSchema>;
export const BrainTasksSchema = z.object({ tasks: z.array(BrainTaskSchema) });
export type BrainTasks = z.infer<typeof BrainTasksSchema>;
export const BrainChatPatchSchema = z.object({ title: z.string().min(1).max(BRAIN_LIMITS.title) });
export type BrainChatPatch = z.infer<typeof BrainChatPatchSchema>;

/** what the brain remembers about the person (it keeps and drops these itself; the person can drop one) */
export const BrainMemorySchema = z.object({ id: Id, text: z.string(), createdAt: z.number().int() });
export type BrainMemory = z.infer<typeof BrainMemorySchema>;
export const BrainMemoriesSchema = z.object({ memories: z.array(BrainMemorySchema) });
export type BrainMemories = z.infer<typeof BrainMemoriesSchema>;

/**
 * A scheduled prompt, run in its chat: by `cron` (5 or 6 fields, seconds first when 6) in `timeZone` (IANA), every
 * `everyMs`, or once at `nextAt` (`once`). `nextAt` is always the next run.
 */
export const BrainRoutineSchema = z.object({
  id: Id,
  chatId: Id,
  title: z.string(),
  prompt: z.string(),
  cron: z.string().max(120).nullable(),
  timeZone: z.string().max(64).nullable(),
  everyMs: z.number().int().nullable(),
  once: z.boolean(),
  enabled: z.boolean(),
  nextAt: z.number().int().nullable(),
  lastRunAt: z.number().int().nullable(),
  runs: z.number().int(),
});
export type BrainRoutine = z.infer<typeof BrainRoutineSchema>;
export const BrainRoutinesSchema = z.object({ routines: z.array(BrainRoutineSchema) });
export type BrainRoutines = z.infer<typeof BrainRoutinesSchema>;

/** the Files view: a folder of the last saved home, read without a computer */
export const BrainFileSchema = z.object({ name: z.string(), kind: z.enum(['file', 'dir', 'link']), size: z.number().int(), mtime: z.number().int() });
export type BrainFile = z.infer<typeof BrainFileSchema>;
export const BrainFilesSchema = z.object({ path: z.string(), version: z.number().int(), savedAt: z.number().int(), files: z.array(BrainFileSchema) });
export type BrainFiles = z.infer<typeof BrainFilesSchema>;

/** the brain's errors, on REST answers and in `error` frames */
export const BRAIN_ERRORS = {
  /** the brain isn't on for this account */
  off: 'brain_off',
  /** a plan limit (the message says which) */
  limit: 'limit',
  /** the free week is over */
  freeEnded: 'free_ended',
  badFrame: 'invalid_request',
  notFound: 'not_found',
  /** a file read over the cap */
  tooLarge: 'too_large',
  busy: 'busy',
} as const;
