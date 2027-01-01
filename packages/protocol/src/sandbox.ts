import { z } from 'zod';
import { Id, Timestamp } from './entities';
import { CloudShapeSchema, type CloudShape } from './cloud';

/*
 * The computer on demand of an account whose bots live in AppuBot Cloud with no computer of their own: one is made
 * when a bot's turn needs hands or the person opens the computer, its home comes back from the last save, and when
 * nothing needs it any more the home is saved and the computer deleted. The apps' computer entry reads where it is
 * (`GET SANDBOX_PATHS.status`, then the `sandbox.status` event), starts one (`POST …/start`) and asks for its
 * screen (`POST …/screen`): links straight to that computer, signed for a minute, that never pass through AppuBot's
 * own servers.
 */

/**
 * Where it is: `none` (no computer now), `starting` (being made), `restoring` (its home is coming back), `ready`,
 * `saving` (its home is being saved before it goes).
 */
export const SandboxPhase = z.enum(['none', 'starting', 'restoring', 'ready', 'saving']);
export type SandboxPhase = z.infer<typeof SandboxPhase>;

export const SandboxStatusSchema = z.object({
  phase: SandboxPhase,
  /** when this phase began */
  since: Timestamp.optional(),
  /** `starting` only: there is no room for a computer right now, and it is tried again each minute */
  waiting: z.literal('room').optional(),
  /** `none` only: why the last one didn't start, or why one can't (`limit`: the plan's computer time is used up; `no_credits`: its credits are) */
  error: z.object({ code: z.enum(['limit', 'failed', 'no_credits']), message: z.string().max(300), /** `no_credits` on Free: the day's free computers are used up for everyone, not this account's own credit */ day: z.literal(true).optional() }).optional(),
  /** `ready`: someone is working on it (a bot's turn, a person watching or in control); it stays while they are */
  busy: z.boolean().optional(),
  /** `ready` and idle: when it will be saved and deleted unless something uses it first */
  endsAt: Timestamp.optional(),
  /** people with its screen open, and whether one of them has control */
  viewers: z.number().int().nonnegative().optional(),
  control: z.boolean().optional(),
  shape: CloudShapeSchema.optional(),
});
export type SandboxStatus = z.infer<typeof SandboxStatusSchema>;

/** how long a screen link is good for opening (the connection it opens stays) */
export const SANDBOX_SCREEN_TTL_S = 60;

/**
 * The screen of a `ready` computer. `desktop`: the VNC socket with the viewers' control channel
 * (`viewerControl.ts`), for a viewer with an RFB client; `?screen=<bot id>` added to it is that bot's own screen.
 * `live`: a gateway socket that answers only the screen's methods (`SANDBOX_LIVE_METHODS`) and sends only its
 * events, for live view and Take control on a device with no RFB client; it takes `connect` with an empty token.
 */
export const SandboxScreenSchema = z.object({
  desktop: z.string().url(),
  live: z.string().url(),
  expiresAt: Timestamp,
});
export type SandboxScreen = z.infer<typeof SandboxScreenSchema>;

/** what the live socket answers; every other method is `unknown_method` there */
export const SANDBOX_LIVE_METHODS: readonly string[] = [
  'system.ping', 'computer.status', 'computer.watch', 'computer.liveAck', 'computer.liveKey', 'computer.control', 'computer.liveInput',
  'browser.status', 'browser.watch', 'browser.control', 'browser.input', 'teach.status', 'teach.input',
];
/** and the events it sends */
export const SANDBOX_LIVE_EVENTS: readonly string[] = [
  'computer.status', 'computer.frame', 'computer.live', 'computer.liveVideo', 'computer.liveState', 'computer.action',
  'browser.frame', 'browser.state', 'teach.updated',
];

/** A computer's size: its cores and its memory in GB. */
export const SandboxSize = z.enum(['2x4', '4x8', '4x16', '4x32']);
export type SandboxSize = z.infer<typeof SandboxSize>;
/** each size's shape: cores, GB of memory, GB of disk */
export const SANDBOX_SIZES: Record<SandboxSize, CloudShape> = {
  '2x4': { cpu: 2, memory: 4, disk: 12 },
  '4x8': { cpu: 4, memory: 8, disk: 20 },
  '4x16': { cpu: 4, memory: 16, disk: 40 },
  '4x32': { cpu: 4, memory: 32, disk: 80 },
};

/**
 * One of the computers an account has now: a bot's, or one the person opened. A start that failed stays, as `none`
 * with its `error`, until that bot's next start or for a day at most.
 */
export const SandboxComputerSchema = SandboxStatusSchema.extend({
  /** what a stop and its screen take; the same id as in the credits history */
  id: z.string().min(1).max(128),
  size: SandboxSize,
  /** when it was made (`since` is its phase's) */
  startedAt: Timestamp,
  /** whose it is; absent: the person opened it with no bot */
  botId: Id.optional(),
  botName: z.string().optional(),
  /** which of its bot's computers it is, from 2; absent: the bot's first, or one the person opened */
  number: z.number().int().positive().optional(),
  /** Usage Credits it has used so far, and what it uses an hour, to two decimals; absent while credits are off */
  credits: z.number().nonnegative().optional(),
  creditsPerHour: z.number().nonnegative().optional(),
});
export type SandboxComputer = z.infer<typeof SandboxComputerSchema>;

/** every computer the account has now, and how many its plan allows at once */
export const SandboxComputersSchema = z.object({ computers: z.array(SandboxComputerSchema), max: z.number().int().nonnegative() });
export type SandboxComputers = z.infer<typeof SandboxComputersSchema>;

/** `POST …/start`: for which bot and in which size (the smallest unless said); nothing: the account's one computer, as before */
export const SandboxStartSchema = z.object({ botId: Id.optional(), size: SandboxSize.optional() });
export type SandboxStart = z.infer<typeof SandboxStartSchema>;
/** a start's refusals: `at_limit` (409), as many as the plan allows are in use; `no_credits` (402), no Usage Credits are left */
export const SANDBOX_REFUSALS = ['at_limit', 'no_credits'] as const;
/**
 * `POST …/stop` and `…/screen`: which computer; nothing: the account's one computer, as before. `…/screen` takes a
 * device's id too (`workDevices.ts`), with the bot whose screen of it is meant: its links open that one.
 */
export const SandboxPickSchema = z.object({ id: z.string().min(1).max(128).optional(), botId: Id.optional() });
export type SandboxPick = z.infer<typeof SandboxPickSchema>;

/** the backend's routes for it, with the account's session */
export const SANDBOX_PATHS = {
  /** `GET` → `SandboxStatus` */
  status: '/v1/brain/sandbox',
  /** `GET` → `SandboxComputers`: all of them */
  computers: '/v1/brain/sandbox/computers',
  /**
   * `POST` `SandboxStart` → `SandboxStatus` (a `SandboxComputer` when it names a bot or a size): one is made unless one
   * is there or on its way. Refused as `SANDBOX_REFUSALS` says
   */
  start: '/v1/brain/sandbox/start',
  /** `POST` `SandboxPick` → `SandboxStatus`: saved and deleted now, unless a bot is working on it */
  stop: '/v1/brain/sandbox/stop',
  /** `POST` `SandboxPick` → `SandboxScreen`; `409 not_ready` until it is `ready` */
  screen: '/v1/brain/sandbox/screen',
} as const;

/** who has the screen open on the computer itself, as it says it (it changes when a viewer comes or goes) */
export const SandboxPresenceSchema = z.object({ viewers: z.number().int().nonnegative(), control: z.boolean() });
export type SandboxPresence = z.infer<typeof SandboxPresenceSchema>;

export const SandboxEvents = {
  'sandbox.status': SandboxStatusSchema,
  'sandbox.presence': SandboxPresenceSchema,
  /** all of them, on each change and about once a minute while one runs */
  'sandbox.computers': SandboxComputersSchema,
} as const;
