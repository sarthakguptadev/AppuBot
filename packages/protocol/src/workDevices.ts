import { z } from 'zod';
import { CloudShapeSchema, type CloudShape } from './cloud';
import { Id, Timestamp } from './entities';

/*
 * The devices a person's bots can work on, for an account whose cloud is its brain (Settings › Devices). No bot belongs
 * to one: each of the person's bots may use any of them and picks for the work in hand, the one the person names, the one
 * the work is already on, or a new computer that is thrown away afterwards (`sandbox.ts`). One chat may use several.
 *
 * Asked over the brain's gateway like any other call. A device is its person's: the others on a shared plan neither see
 * it nor have bots on it. Its screen is `SANDBOX_PATHS.screen` with its `id` and the bot whose screen of it is meant,
 * once it is `on`.
 *
 * Apart from `Device` (`entities.ts`), which is a phone, a browser or an app that is signed in.
 */

/** `stays`: a computer in AppuBot Cloud that keeps its disk. `server` and `laptop`: the person's own; one this build doesn't know is shown by its name */
export const WORK_DEVICE_KINDS = ['stays', 'server', 'laptop'] as const;

/**
 * `starting`: being made, or waking up. `on`. `asleep`: it wakes by itself when a bot, a routine or a viewer needs it.
 * `offline`: one of the person's own that isn't reachable. `failed`: it couldn't be made, and `error` says why.
 */
export const WorkDeviceState = z.enum(['starting', 'on', 'asleep', 'offline', 'failed']);
export type WorkDeviceState = z.infer<typeof WorkDeviceState>;

export const WORK_DEVICE_NAME_MAX = 60;
/** how much a bot may do on it without asking: `ask`, nothing but look; `full`, as much as the bot's own level lets it anywhere */
export const WorkDeviceAsks = z.enum(['ask', 'full']);
export type WorkDeviceAsks = z.infer<typeof WorkDeviceAsks>;
const Name = z.string().trim().min(1).max(WORK_DEVICE_NAME_MAX);

export const WorkDeviceSchema = z.object({
  id: Id,
  kind: z.string(),
  name: z.string(),
  state: WorkDeviceState,
  /** when this state began */
  since: Timestamp,
  /** `starting`: there is no room for it right now, and it is tried again each minute */
  waiting: z.literal('room').optional(),
  /** `failed`, or `asleep` when the last try to wake it didn't work */
  error: z.object({ code: z.string(), message: z.string().max(300) }).optional(),
  /** cores, GB of memory, GB of disk; absent for one of the person's own that hasn't said */
  shape: CloudShapeSchema.optional(),
  /** `laptop`: the id its app has on the account, so that app knows itself */
  linkId: z.string().max(128).optional(),
  asks: WorkDeviceAsks,
  /** the chats a bot is working on it for now: where its screen can be watched from */
  using: z.array(z.object({ botId: Id, threadId: Id })),
  /** `on`: a bot works on it, or someone has its screen open; it can't be put to sleep then */
  busy: z.boolean().optional(),
  /** `on`: people with a screen of it open, and whether one of them has control */
  viewers: z.number().int().nonnegative().optional(),
  control: z.boolean().optional(),
  /** `on` and idle: when it goes to sleep unless something uses it first */
  sleepsAt: Timestamp.optional(),
  /** it is kept asleep because the credits are used up or the plan ended, and deleted with all that is on it at `deletesAt`; none: it isn't deleted by itself for now */
  held: z.object({ why: z.enum(['credits', 'plan']), deletesAt: Timestamp.optional() }).optional(),
  /** a computer that became one of these has chats or files of before that are nowhere else: its person hears it before they delete it */
  onlyHere: z.boolean().optional(),
  createdAt: Timestamp,
});
export type WorkDevice = z.infer<typeof WorkDeviceSchema>;

/** one size a computer that stays can have: its disk is any whole number of GB in `disk` */
export const WorkDeviceOfferSchema = z.object({ cpu: z.number().int().positive(), memory: z.number().int().positive(), disk: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }) });
export type WorkDeviceOffer = z.infer<typeof WorkDeviceOfferSchema>;
/** what one uses of the Usage Credits an hour, by the part, not rounded */
export const WorkDeviceRatesSchema = z.object({ cpu: z.number().nonnegative(), memoryGb: z.number().nonnegative(), diskGb: z.number().nonnegative() });
export type WorkDeviceRates = z.infer<typeof WorkDeviceRatesSchema>;

/** credits an hour, to two decimals: awake it uses all of it, asleep its disk alone. They go down as the time passes */
export function workDevicePrice(shape: CloudShape, r: WorkDeviceRates): { awakePerHour: number; asleepPerHour: number } {
  const disk = shape.disk * r.diskGb;
  const cents = (n: number): number => Math.round(n * 100) / 100;
  return { awakePerHour: cents(shape.cpu * r.cpu + shape.memory * r.memoryGb + disk), asleepPerHour: cents(disk) };
}

export const WorkDevicesSchema = z.object({
  devices: z.array(WorkDeviceSchema),
  /** the sizes to pick from, the smallest first; empty where none can be made */
  offers: z.array(WorkDeviceOfferSchema),
  rates: WorkDeviceRatesSchema,
  /** computers that stay a person may have at once */
  max: z.number().int().nonnegative(),
  /** why a make would be refused now (`WORK_DEVICE_REFUSALS`); absent: it wouldn't be */
  refused: z.string().optional(),
  /** why a laptop can't be added now; absent: it can */
  laptops: z.literal('plan').optional(),
});
export type WorkDevices = z.infer<typeof WorkDevicesSchema>;

/**
 * Why one isn't made or woken: `plan` (Free: choose a plan), `no_credits`, `at_limit` (as many as a person may have).
 * `busy`: it can't be put to sleep while something runs on it.
 */
export const WORK_DEVICE_REFUSALS = ['plan', 'no_credits', 'at_limit', 'busy'] as const;

const Pick = z.object({ id: Id });

export const WorkDeviceMethods = {
  'workDevices.list': { params: z.object({}).default({}), result: WorkDevicesSchema },
  /** `requestId`: the app's own, the same for a second press or a retry, which answers the same device */
  'workDevices.make': { params: z.object({ requestId: z.string().min(8).max(80), name: Name, shape: CloudShapeSchema }), result: WorkDeviceSchema },
  'workDevices.update': { params: Pick.extend({ name: Name.optional(), asks: WorkDeviceAsks.optional() }), result: WorkDeviceSchema },
  /** with everything on it */
  'workDevices.delete': { params: Pick, result: z.object({ ok: z.literal(true) }) },
  /** answered at once: it is `on` when `workDevices.updated` says so */
  'workDevices.wake': { params: Pick, result: WorkDeviceSchema },
  'workDevices.sleep': { params: Pick, result: WorkDeviceSchema },
} as const;

export const WorkDeviceEvents = {
  /** the person's devices, on each change */
  'workDevices.updated': z.object({ devices: z.array(WorkDeviceSchema) }),
} as const;
