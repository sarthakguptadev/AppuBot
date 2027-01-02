/**
 * The agents offered to someone who picked this computer in the first run: the ones AppuBot Cloud has (Claude, ChatGPT,
 * Grok), so both places offer the same. Another one is listed only while a bot runs on it, and OpenCode also once a key
 * or a model server is saved, which its models run on. Everyone else, and every other computer, has its whole list.
 */
import { useCallback } from 'react';
import { isFreeAgent, type Provider } from '@appubot/protocol';
import { useStore } from '../../lib/store';
import { useCloudLink } from '../cloud/cloudClient';
import { useStaysHere } from '../cloud/signInFirst';
import { useEndpoints } from './endpoints';

/** in the order the first run shows them */
export const HERE_AGENTS: readonly string[] = ['claude-code', 'codex', 'grok'];

type Listed = Pick<Provider, 'id' | 'profile' | 'keysSaved'>;

export const offeredHere = (p: Listed, o: { used: readonly string[]; endpoints: boolean }): boolean =>
  HERE_AGENTS.includes(p.profile?.of ?? p.id) || o.used.includes(p.id) || (isFreeAgent(p.id) && (o.endpoints || p.keysSaved.length > 0));

/** Whether this window lists the cloud's agents alone. */
export const useFewAgents = (): boolean => {
  const local = useCloudLink((s) => s.computer === 'local');
  return useStaysHere((s) => s.on) && local;
};

export function useOfferedHere(): (p: Listed) => boolean {
  const few = useFewAgents();
  const used = useStore((s) => s.bots.map((b) => b.providerId).sort().join('\n'));
  const endpoints = useEndpoints().length > 0;
  return useCallback((p) => !few || offeredHere(p, { used: used.split('\n'), endpoints }), [few, used, endpoints]);
}
