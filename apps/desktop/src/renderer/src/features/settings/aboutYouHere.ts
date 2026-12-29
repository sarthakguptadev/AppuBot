import { activeComputer, connectionRole, gateway } from '../../lib/gateway';
import { isBrainWireClient } from '../brain/brainWire';

/** About you is there to read and write: on the account's own cloud its owner's alone, so nobody else on a shared plan has it (yes until the connection says who this is). */
export function aboutYouHere(): boolean {
  if (activeComputer() !== 'cloud' || (connectionRole() ?? 'owner') === 'owner') return true;
  try { return !isBrainWireClient(gateway()); } catch { return true; }
}
