import { z } from 'zod';
import { SandboxComputersSchema, SandboxPickSchema, SandboxScreenSchema, SandboxStartSchema, SandboxStatusSchema } from './sandbox';

/**
 * The computer on demand of an account whose cloud is its brain (`sandbox.ts`), as a window asks for it through
 * this computer's cloud account (the Mac's core, or the web app's own): where it is (the window then follows its
 * `sandbox.status` events), a start, a stop and its screen's links. `team`: a shared plan's or team's in place of the
 * person's own. Apart from `cloud.ts`, which `sandbox.ts` reads.
 */
const OfTeam = z.object({ team: z.string().min(1).max(100).optional() });
export const SandboxAccountMethods = {
  'cloudAccount.sandbox': { params: OfTeam, result: SandboxStatusSchema },
  /** all of them; null while the backend keeps only the one */
  'cloudAccount.sandboxComputers': { params: OfTeam, result: SandboxComputersSchema.nullable() },
  /** made now unless one is there or on its way */
  'cloudAccount.sandboxStart': { params: SandboxStartSchema.extend(OfTeam.shape), result: SandboxStatusSchema },
  /** saved and deleted now, unless a bot is working on it */
  'cloudAccount.sandboxStop': { params: SandboxPickSchema.extend(OfTeam.shape), result: SandboxStatusSchema },
  /** its screen's links (`desktop` for a viewer with an RFB client, `live` the screen's own gateway socket); `not_ready` until it is */
  'cloudAccount.sandboxScreen': { params: SandboxPickSchema.extend(OfTeam.shape), result: SandboxScreenSchema },
} as const;
