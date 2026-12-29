import { z } from 'zod';
import { ComputerActionSchema, ComputerFrameSchema, Id, Timestamp } from './entities';

/**
 * What a person's own computer lends their AppuBot computer (Settings › Transfer), beside bots:
 *
 *  - **Git and GitHub** (`github.*`): the name and email git signs commits with and the GitHub sign-in, carried by
 *    the computer's own window from one to the other. The private SSH key never travels: the other computer makes a
 *    key of its own.
 *  - **Files on this computer** (`macLink.*` here, `macFiles.*` there): the bots on the AppuBot computer may read
 *    the folders the person picks on this one, while it is on. This computer hands the other a token and where to
 *    find it on AppuBot Connect; the other dials in when a bot asks, through the same end-to-end channel a phone uses.
 *    The picked folders only, checked on this computer. Read-only unless the person switches a folder to "Bots can
 *    save changes here" (`macLink.setWritable`): then a bot may create a file there or replace one (`/api/link/put`),
 *    the old version going to this computer's Trash. Never a delete, rename or move.
 *  - **Using this computer** (`macLink.setControl` here, the bridge's `desktop_*` tools there): over the same link,
 *    a bot there may run a command, look at the screen, open an app or an address, and work in an app's windows
 *    here (`/api/link/control`). Each bot is off until the person gives it a level on this computer: `ask` (every
 *    command and every app or address opened waits for their Allow in the chat, the screen once per chat) or `full`
 *    (nothing asks). While a bot works here this computer shows it, with a Stop that ends what runs and pauses every
 *    bot's use of it until the person resumes it.
 */

/* ---------- git and GitHub ---------- */

/** what this computer's git has, never the token itself */
export const GitLocalSchema = z.object({
  /** git is installed here */
  git: z.boolean(),
  name: z.string().optional(),
  email: z.string().optional(),
  /** a GitHub sign-in was found: in the GitHub CLI (`gh`) or git's own saved credentials */
  hasToken: z.boolean(),
  via: z.enum(['gh', 'git']).optional(),
});
export type GitLocal = z.infer<typeof GitLocalSchema>;

/** how git and GitHub stand on a computer */
export const GitSetupSchema = z.object({
  git: z.boolean(),
  name: z.string().optional(),
  email: z.string().optional(),
  /** the GitHub account git signs in as here */
  login: z.string().optional(),
  /** this computer's own SSH public key (`~/.ssh/id_ed25519.pub`), to add at GitHub or another host */
  sshKey: z.string().optional(),
});
export type GitSetup = z.infer<typeof GitSetupSchema>;

export const GitSetupParamsSchema = z.object({
  name: z.string().trim().max(200).optional(),
  email: z.string().trim().max(200).optional(),
  /** a GitHub token: checked with GitHub, then saved for git over https */
  token: z.string().trim().min(1).max(400).optional(),
  /** make this computer an SSH key of its own if it has none */
  sshKey: z.boolean().optional(),
});

/* ---------- files on this computer, for the bots on another ---------- */

/** the most folders a person may lend */
export const MAC_LINK_FOLDERS_MAX = 20;
/** the largest file a bot may bring over in one go */
export const MAC_FILE_MAX_BYTES = 100 * 1024 * 1024;
/** entries one listing answers with */
export const MAC_LIST_MAX = 500;
/** results one search answers with */
export const MAC_FIND_MAX = 100;

/** the gateway's paths for the linked computer (its token as a Bearer; never the owner's or a phone's) */
export const LINK_ROOTS_PATH = '/api/link/roots';
export const LINK_LIST_PATH = '/api/link/list';
export const LINK_FIND_PATH = '/api/link/find';
export const LINK_FILE_PATH = '/api/link/file';
/** `POST ?path=` with the file's bytes: creates or replaces it, only in a folder switched to take changes */
export const LINK_PUT_PATH = '/api/link/put';
/** the most text a bot may save in one go without a file of its own (`agent.mac.put {text}`) */
export const MAC_PUT_TEXT_MAX = 1024 * 1024;

/** a computer that may read this one's folders */
export const MacLinkSchema = z.object({
  id: Id,
  /** what it is, in the person's words ("Sarthak’s Cloud Computer") */
  name: z.string(),
  createdAt: Timestamp,
  lastUsedAt: Timestamp.optional(),
  /** when a bot there last saved a file here, and its name */
  lastSavedAt: Timestamp.optional(),
  lastSavedName: z.string().optional(),
});
export type MacLink = z.infer<typeof MacLinkSchema>;

export const MacLinkStatusSchema = z.object({
  /** the folders lent, as absolute paths */
  folders: z.array(z.string()),
  /** the lent folders whose files the bots may also change (create or replace; never delete): off for each by default */
  writable: z.array(z.string()).optional(),
  links: z.array(MacLinkSchema),
  /** why the other computer can't reach this one right now (AppuBot Connect off, signed out…); absent when it can */
  blocked: z.string().optional(),
  /** bots there using this computer (absent from a computer from before) */
  control: z.lazy(() => MacControlStatusSchema).optional(),
});
export type MacLinkStatus = z.infer<typeof MacLinkStatusSchema>;

/** what `macLink.create` hands the window to give the other computer; the token is shown this once */
export const MacLinkGrantSchema = z.object({
  id: Id,
  token: z.string(),
  /** this computer's room on AppuBot Connect and the key that pins it */
  connectId: z.string(),
  connectKey: z.string(),
  hostName: z.string(),
});
export type MacLinkGrant = z.infer<typeof MacLinkGrantSchema>;

export const MacFilesLinkParamsSchema = z.object({
  linkId: Id,
  token: z.string().min(16).max(200),
  connectId: z.string().min(8).max(80),
  connectKey: z.string().min(16).max(120),
  /** the lending computer's name ("Sarthak’s MacBook Pro") */
  name: z.string().trim().min(1).max(120),
  /** the lending computer has one level for every bot there (`LAPTOP_BOTS`): it becomes one of the person's devices (`workDevices.ts`) */
  everyBot: z.boolean().optional(),
});

/** the lending computer as the reading one knows it (never the token) */
export const MacFilesStatusSchema = z.object({
  linked: z.object({ linkId: Id, name: z.string(), since: Timestamp }).optional(),
});
export type MacFilesStatus = z.infer<typeof MacFilesStatusSchema>;

export const MacFolderSchema = z.object({
  name: z.string(),
  path: z.string(),
  /** the bots may save changes in it (absent: read-only, and from a computer from before) */
  writable: z.boolean().optional(),
});
export type MacFolder = z.infer<typeof MacFolderSchema>;

export const MacEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  dir: z.boolean(),
  /** bytes (a file) */
  size: z.number().optional(),
  modified: Timestamp.optional(),
});
export type MacEntry = z.infer<typeof MacEntrySchema>;

/** `GET /api/link/roots` */
export const LinkRootsSchema = z.object({
  hostName: z.string(),
  folders: z.array(MacFolderSchema),
  /** the lending computer takes saves (`LINK_PUT_PATH`) in the folders marked `writable`; absent from one from before */
  saves: z.boolean().optional(),
});
/** `GET /api/link/list?path=` and `/api/link/find?q=&path=` */
export const LinkEntriesSchema = z.object({ path: z.string().optional(), entries: z.array(MacEntrySchema), truncated: z.boolean().optional() });
/** `POST /api/link/put?path=`: what was saved; a file replaced kept its old version in the Trash (`trash`) or in AppuBot's own folder (`kept`) */
export const LinkPutSchema = z.object({
  path: z.string(),
  bytes: z.number(),
  replaced: z.boolean(),
  oldVersion: z.enum(['trash', 'kept']).optional(),
});
export type LinkPut = z.infer<typeof LinkPutSchema>;

/** whether the lending computer answers right now (the reading computer asked it) */
export const MacFilesCheckSchema = z.object({
  ok: z.boolean(),
  name: z.string().optional(),
  folders: z.array(MacFolderSchema).optional(),
  error: z.string().optional(),
});

/* ---------- using this computer, for the bots on another ---------- */

/** `POST` JSON (`LinkControlRequestSchema`): a bot there using this computer; answers `LinkControlResultSchema` */
export const LINK_CONTROL_PATH = '/api/link/control';
/** what one stream of a command's output keeps (its end, where the errors are) */
export const CONTROL_OUTPUT_MAX = 64 * 1024;
/** how long a command may run before it is ended; 2 minutes unless the bot asks for more */
export const CONTROL_RUN_DEFAULT_SEC = 120;
export const CONTROL_RUN_MAX_SEC = 600;
/** how many bots one computer keeps levels for */
export const CONTROL_BOTS_MAX = 100;

/**
 * The `botId` that stands for every bot of an account in the cloud, where a laptop is a device any of them may use: the
 * laptop's app gives it a level (`macLink.setControl`), and each request comes with it and the acting bot's own name.
 */
export const LAPTOP_BOTS = 'every-bot';

/** what a bot there may do here: nothing (`off`, every bot until the person picks), ask first, or everything */
export const ControlLevel = z.enum(['off', 'ask', 'full']);
export type ControlLevel = z.infer<typeof ControlLevel>;

/** a bot there, as this computer knows it */
export const ControlBotSchema = z.object({
  linkId: Id,
  /** its id on the other computer */
  botId: z.string().min(1).max(80),
  name: z.string(),
  level: ControlLevel,
  /** when it last asked to use this computer (allowed or not) */
  lastAt: Timestamp.optional(),
});
export type ControlBot = z.infer<typeof ControlBotSchema>;

/** what a bot there does here right now: `run` a command, `look` at the screen, `open` an app or address, `act` in a window */
export const ControlActivitySchema = z.object({
  linkId: Id,
  botId: z.string(),
  botName: z.string(),
  /** its look there (an avatar's colour and shape), when that computer sent it */
  botColor: z.string().optional(),
  botShape: z.string().optional(),
  /** the other computer's name, as the link knows it */
  computer: z.string(),
  kind: z.enum(['run', 'look', 'open', 'act']),
  /** in a line: the command, the app or address, the step */
  what: z.string(),
  /** a command or a step is running now (else the bot is between steps) */
  busy: z.boolean(),
  since: Timestamp,
  at: Timestamp,
});
export type ControlActivity = z.infer<typeof ControlActivitySchema>;

/** how using this computer stands: the bots' levels, whether the person stopped it, what goes on now */
export const MacControlStatusSchema = z.object({
  bots: z.array(ControlBotSchema),
  /** the person pressed Stop: every bot is refused until they resume */
  paused: z.boolean(),
  active: ControlActivitySchema.optional(),
  /** the last thing a bot did here, once it is over */
  last: ControlActivitySchema.optional(),
});
export type MacControlStatus = z.infer<typeof MacControlStatusSchema>;

const ControlOpSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('run'), command: z.string().min(1).max(8000), cwd: z.string().max(2048).optional(), timeoutSec: z.number().int().min(1).max(CONTROL_RUN_MAX_SEC).optional() }),
  z.object({ kind: z.literal('screenshot'), maxWidth: z.number().int().min(320).max(2560).optional() }),
  z.object({ kind: z.literal('open'), app: z.string().trim().min(1).max(200).optional(), url: z.string().trim().min(1).max(4096).optional() }),
  z.object({ kind: z.literal('act'), action: ComputerActionSchema }),
  z.object({ kind: z.literal('batch'), steps: z.array(ComputerActionSchema).min(1).max(60), look: z.enum(['window', 'picture', 'none']).default('window') }),
]);
export type ControlOp = z.infer<typeof ControlOpSchema>;

export const LinkControlRequestSchema = z.object({
  bot: z.object({ id: z.string().min(1).max(80), name: z.string().trim().min(1).max(120), color: z.string().max(40).optional(), shape: z.string().max(40).optional() }),
  /** the person allowed this step in the chat there (a bot at `ask`); absent, a bot at `ask` is answered 428 */
  approved: z.boolean().optional(),
  op: ControlOpSchema,
});
export type LinkControlRequest = z.infer<typeof LinkControlRequestSchema>;

export const LinkControlResultSchema = z.object({
  ok: z.boolean(),
  /** what happened, for the bot (a step's report, the app's window, why it failed) */
  text: z.string().optional(),
  frame: ComputerFrameSchema.optional(),
  /** a command: how it ended (null: ended by a signal), its output's ends, and why it ended early */
  exitCode: z.number().int().nullable().optional(),
  stdout: z.string().optional(),
  stderr: z.string().optional(),
  timedOut: z.boolean().optional(),
  /** the person pressed Stop */
  stopped: z.boolean().optional(),
});
export type LinkControlResult = z.infer<typeof LinkControlResultSchema>;

/** what a bot asks for (`agent.desktop.*`), as the bridge sends it */
export const DesktopControlParamsSchema = z.object({ op: ControlOpSchema });
export const DesktopControlResultSchema = LinkControlResultSchema.extend({ mac: z.string() });
