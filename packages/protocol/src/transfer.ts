/**
 * Transfer: copying bots, their memory and skills, and the Mac's own shared skills from this Mac to an AppuBot computer
 * (the person's own or a team's). One way only: the Mac packs (`bots.exportable` says what it has and how big,
 * `bots.export` with `include` packs only what was picked, `skills.getShared` reads a shared skill), the desktop app
 * carries each bundle over the cloud's end-to-end channel and the cloud unpacks it with the `bots.import` it has
 * always had, so it works on every cloud image. The Mac keeps its originals. Secrets never travel (agent keys and
 * logins, the Vault, apps' and Telegram's tokens): see `BotBundleManifestSchema`.
 */
import { z } from 'zod';
import { BotSchema, type TransferTakes } from './entities';
import { CharacterSchema } from './characters';

/** What of a bot goes into its bundle; every part absent = included (the Move dialog's whole bot). */
export const BotExportIncludeSchema = z.object({
  /** MEMORY.md in its folder */
  memory: z.boolean().optional(),
  /** its own skills (`.claude/skills/<name>/` in its folder) */
  skills: z.boolean().optional(),
  /** the rest of its folder: inbox, outbox and the user's files (tool scratch is always left out) */
  files: z.boolean().optional(),
  routines: z.boolean().optional(),
  /** its chats, whole, with the files in them */
  chats: z.boolean().optional(),
});
export type BotExportInclude = z.infer<typeof BotExportIncludeSchema>;
export type BotExportPart = keyof BotExportInclude;
export const BOT_EXPORT_PARTS: readonly BotExportPart[] = ['memory', 'skills', 'files', 'routines', 'chats'];

/** what `bots.export` packed: every part as it applied, and the shared skills it added (a Mac from before says nothing) */
export const BotExportIncludedSchema = z.object({
  memory: z.boolean(), skills: z.boolean(), files: z.boolean(), routines: z.boolean(), chats: z.boolean(),
  sharedSkills: z.array(z.string()),
});
export type BotExportIncluded = z.infer<typeof BotExportIncludedSchema>;

/** One of this computer's bots as a transfer would carry it, part by part, with sizes (bytes as stored here). */
export const ExportableBotSchema = z.object({
  bot: z.lazy(() => BotSchema),
  /** the character it wears, so another computer's screen can draw it */
  character: CharacterSchema.optional(),
  memory: z.object({ bytes: z.number().int() }),
  skills: z.object({ names: z.array(z.string()), bytes: z.number().int() }),
  files: z.object({ count: z.number().int(), bytes: z.number().int() }),
  routines: z.object({ count: z.number().int() }),
  /** `text`: the messages alone, without the files in them (absent from a computer that predates it) */
  chats: z.object({ threads: z.number().int(), messages: z.number().int(), bytes: z.number().int(), text: z.number().int().optional() }),
});
export type ExportableBot = z.infer<typeof ExportableBotSchema>;

/**
 * A skill the person keeps for every agent on this computer, outside any bot: Claude Code's `~/.claude/skills`, the
 * shared `~/.agents/skills` and Codex's `~/.codex/skills` (the first of a name wins).
 */
export const SharedSkillSchema = z.object({
  name: z.string(),
  description: z.string().default(''),
  from: z.enum(['claude', 'agents', 'codex']),
  /** files in its folder, SKILL.md included */
  files: z.number().int(),
  bytes: z.number().int(),
});
export type SharedSkill = z.infer<typeof SharedSkillSchema>;

export const ExportableSchema = z.object({
  hostName: z.string(),
  bots: z.array(ExportableBotSchema),
  sharedSkills: z.array(SharedSkillSchema),
});
export type Exportable = z.infer<typeof ExportableSchema>;

/** what a bundle may weigh (`bots.export` `fit`): files that would take it past `bytes`, or are past `file` alone, stay out */
export const BotExportFitSchema = z.object({ bytes: z.number().int().positive(), file: z.number().int().positive().optional() });
export type BotExportFit = z.infer<typeof BotExportFitSchema>;
/** the files `fit` left out, the biggest first (`LEFT_NAMED` of them by name) */
export const BotExportLeftSchema = z.object({ count: z.number().int(), bytes: z.number().int(), files: z.array(z.object({ name: z.string(), bytes: z.number().int() })) });
export type BotExportLeft = z.infer<typeof BotExportLeftSchema>;
export const LEFT_NAMED = 20;

/**
 * A bot of this computer on its way to the account's cloud, or there (Bring your bots), kept on this computer's disk:
 * - `moving`: silent here (no routine, messenger or turn) while it is packed and carried. Nothing of it runs there yet,
 *   so when nobody goes on with it (`BOT_AWAY_LEASE_MS`, a restart) it is this computer's again.
 * - `switching`: the cloud has it whole and may run it from here on; it stays silent here until that is finished.
 * - `away`: finished. The one here is a backup the lists leave out, whole, until it is taken back (`bots.away.back`).
 * - `left`: this computer's again after a move that stopped; half of it may be in the cloud still (`trying`).
 *
 * And one of the account's bots on its way back to this computer, a new bot here (a group or a workflow the same way):
 * - `coming`: silent and in no list. The cloud's still runs, and until it is silenced (`half`) this one is only a copy.
 * - `back`: this computer's. The one in the cloud (`from`) goes as soon as the cloud can be asked, unless someone wrote
 *   to it since.
 */
const BotAwayFields = z.object({
  id: z.string(),
  name: z.string(),
  state: z.enum(['moving', 'switching', 'away', 'left', 'coming', 'back']),
  /** the account it goes to */
  account: z.string(),
  /** the bot it is there, once it is whole */
  to: z.string().optional(),
  /** the one in the cloud it came back from (`coming`, `back`) */
  from: z.string().optional(),
  /** `coming`: nothing is decided yet, gone at the next start */
  half: z.boolean().optional(),
  /** what the cloud had just before it was sent there, and the name it was sent under */
  trying: z.object({ name: z.string(), before: z.array(z.string()) }).optional(),
  /** when it went silent here; coming back, when the cloud packed it (its clock) */
  at: z.number().int(),
  /** the routines that were on here: the ones to be on there. `owed`: its time came while it was on its way */
  routines: z.array(z.object({ name: z.string(), schedule: z.string(), once: z.number().optional(), owed: z.boolean().optional() })),
  /** the messengers it answered on here, silent now: their sign-ins stay on this computer */
  channels: z.array(z.object({ id: z.string(), kind: z.string(), handle: z.string().optional() })),
  /** a group that went without these of its bots, which stayed: each joins it again once, wherever the two meet */
  without: z.array(z.string()).optional(),
});
export type BotAway = z.infer<typeof BotAwayFields>;
/** its type by name: spelled out in each of its calls, `Methods` (wire.ts) is more than the compiler can write */
export interface BotAwayType extends z.ZodType<BotAway, BotAway> {}
export const BotAwaySchema: BotAwayType = BotAwayFields;

/** how long a move may say nothing before its bot is this computer's again (`bots.away.hold` said again keeps it) */
export const BOT_AWAY_LEASE_MS = 3 * 60_000;

/** `skills.getShared`: one shared skill's text (its other files only travel inside a bot's bundle) */
export const SharedSkillTextSchema = z.object({ name: z.string(), description: z.string(), body: z.string(), files: z.number().int() });
export type SharedSkillText = z.infer<typeof SharedSkillTextSchema>;

/** a bundle the desktop carries at once (the gateway's `/api/files` takes 512 MB) */
export const TRANSFER_BUNDLE_MAX = 500 * 1024 * 1024;

/** the biggest upload a computer takes at once: the gateway's `/api/files` and AppuBot Connect's channel alike */
export const UPLOAD_MAX = 512 * 1024 * 1024;
/**
 * what a computer from before `SystemInfo.transfer` takes: its channel refused a request body over 300 MB (every cloud
 * image up to revision 13), though its `/api/files` took 512 MB
 */
export const UPLOAD_MAX_BEFORE = 300 * 1024 * 1024;
/** room left under a computer's upload limit for the multipart form around the bundle (a few hundred bytes) and rounding */
export const UPLOAD_MARGIN = 4 * 1024 * 1024;

/**
 * The biggest bundle a transfer sends to a computer that says `takes` (its `SystemInfo.transfer`; absent: a computer
 * from before, which takes `UPLOAD_MAX_BEFORE`): within `TRANSFER_BUNDLE_MAX`, with `UPLOAD_MARGIN` to spare.
 */
export function transferLimit(takes?: Pick<TransferTakes, 'uploadMax' | 'bundleMax'> | null): number {
  return Math.min(TRANSFER_BUNDLE_MAX, (takes?.bundleMax ?? takes?.uploadMax ?? UPLOAD_MAX_BEFORE) - UPLOAD_MARGIN);
}
