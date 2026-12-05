import { useStore } from '../../lib/store';
import { cloudLacks, serverLacks, type CloudLacks, type ServerLacks } from './cloudView';
import { useCloudLink } from './cloudClient';

/**
 * What the computer on screen can't do because it is an AppuBot Cloud computer (its `SystemInfo.cloud`): voice, power
 * and lid, the system's permissions, teach recording, the agent cursor, Vault payment cards. Nothing, on this Mac.
 */
export function useCloudLacks(): CloudLacks {
  return cloudLacks({ cloud: useStore((s) => s.system?.cloud) });
}

/** What the computer on screen can't do because it is one of the person's own servers (`serverLacks`). Nothing elsewhere. */
export function useServerLacks(): ServerLacks {
  const cloud = useStore((s) => s.system?.cloud);
  const team = useCloudLink((s) => (s.computer === 'cloud' ? s.team : undefined));
  return serverLacks({ system: { cloud }, team });
}
