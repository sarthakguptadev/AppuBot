/**
 * The agents every picker of an AI lists (chat-core `pickerAgents`): on the new cloud only those that can answer this
 * person now, and with no list of its own yet, the models an agent is known to offer.
 */
import { useMemo } from 'react';
import { agentModels, catalogModel, knownModels, type AgentCatalog, type CatalogModel, type Provider } from '@appubot/protocol';
import { CLOUD_AI_ID, pickerAgents } from '@appubot/chat-core';
import { useOfferedHere } from './offeredHere';
import { useStore } from '../../lib/store';
import { useBrainCloud } from '../brain/BrainChatNotice';
import { useCatalog } from './useChoices';

/** The agents to pick from, `current` always among them. */
export function usePickerAgents(current?: string): Provider[] {
  const providers = useStore((s) => s.providers);
  const cloud = useBrainCloud();
  const here = useOfferedHere();
  return useMemo(() => pickerAgents(cloud ? providers : providers.filter((p) => p.id === current || here(p)), { cloud, ...(current ? { current } : {}) }), [providers, cloud, current, here]);
}

/**
 * The model an agent runs while none is picked, where its list says it for certain: AppuBot AI's. The pickers name it
 * and check its row; any other agent's own pick is "Default".
 */
export const modelWithNoPick = (providerId: string, catalog: AgentCatalog | undefined): CatalogModel | undefined => (providerId === CLOUD_AI_ID ? catalogModel(catalog, '') : undefined);

/** Has the list `modelWithNoPick` reads asked for where a model is named before any picker was opened. */
export function useNamedModel(providerId: string): void {
  useCatalog(providerId === CLOUD_AI_ID ? providerId : '');
}

/**
 * The catalogs with a stand-in for each of these agents that has none: the new cloud reads an agent's models only once
 * it has run there, so one just connected gets the models it is known to offer (as a computer gives an agent it
 * couldn't read). None for an agent without a known list.
 */
export function withKnownModels(catalogs: Record<string, AgentCatalog>, agents: readonly Pick<Provider, 'id'>[]): Record<string, AgentCatalog> {
  const out = { ...catalogs };
  for (const { id } of agents) {
    if (out[id]?.models.length || out[id]?.error) continue;
    const { models, defaultModelId } = agentModels({ providerId: id, rows: knownModels(id) });
    if (models.length) out[id] = { providerId: id, models, ...(defaultModelId ? { defaultModelId } : {}), modes: out[id]?.modes ?? [], checkedAt: 0, refreshing: false };
  }
  return out;
}
