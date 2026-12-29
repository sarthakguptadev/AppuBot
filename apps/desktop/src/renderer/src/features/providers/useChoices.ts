/**
 * Each agent's model catalog for the pickers (protocol `modelCatalog.ts`): its models, each with its own effort levels
 * and default, as the computer keeps them (main `modelCatalog.ts`). Asked for when a picker opens: the computer answers
 * with what it has and reads again from any agent whose catalog is over five minutes old; those reads come back as
 * `providers.catalog` events. A chat's own lists (what its running agent reports) still win for that chat.
 */
import { useEffect } from 'react';
import { catalogModel, offeredModels, type AgentCatalog, type SessionModel } from '@appubot/protocol';
import { call } from '../../lib/actions';
import { getState, setState, useStore } from '../../lib/store';
import { t } from '../../lib/i18n';

let lastAsk = 0;
/** the read of every agent's catalog still on its way */
let asking: Promise<void> | null = null;
/** a stale read is asked at most this often from the window (the computer keeps its own five minutes) */
const STALE_ASK_MS = 30_000;

/** Put catalogs the computer sent into the store (an answer, or a `providers.catalog` event). */
function noteCatalogs(list: readonly AgentCatalog[]): void {
  setState((s) => ({ catalogs: { ...s.catalogs, ...Object.fromEntries(list.map((c) => [c.providerId, c])) } }));
}

/** Ask for the catalogs (every agent's, or these); `stale` reads again what's over five minutes old, `force` all of them. Done once the answer is in the store. */
export function refreshCatalog(mode: 'stale' | 'force' = 'stale', ids?: string[]): Promise<void> {
  if (mode === 'stale' && !ids && Date.now() - lastAsk < STALE_ASK_MS) return asking ?? Promise.resolve();
  if (!ids) lastAsk = Date.now();
  const read = call('providers.catalog', { refresh: mode, ...(ids ? { ids } : {}) }, { timeoutMs: 30_000, ...(mode === 'force' ? { errorTitle: t('agents.model.readFailed') } : {}) })
    .then((res) => { if (res) noteCatalogs(res.catalogs); });
  if (!ids) asking = read.finally(() => { asking = null; });
  return read;
}

/** An agent's catalog as the store has it (asked for once when none is there yet). */
export function useCatalog(providerId: string): AgentCatalog | undefined {
  const c = useStore((s) => s.catalogs[providerId]);
  const connected = useStore((s) => s.conn === 'connected');
  useEffect(() => {
    if (providerId && connected && !getState().catalogs[providerId]) void refreshCatalog('stale', [providerId]);
  }, [providerId, connected]);
  return c;
}

/** The models to offer for an agent: its catalog's (AppuBot AI's narrowed to what its credit pays for). */
export function catalogModels(providerId: string, c: AgentCatalog | undefined): SessionModel[] {
  return offeredModels(providerId, c?.models ?? []);
}

/**
 * An agent's models, the levels of its default model and its permission modes, for pickers without a chat of their own
 * (PermissionPicker). `enabled: false`: nothing is asked.
 */
export function useChoices(providerId: string, enabled = true): { models: SessionModel[]; efforts: SessionModel[]; modes: SessionModel[]; loading: boolean } {
  const c = useCatalog(enabled ? providerId : '');
  if (!enabled) return { models: [], efforts: [], modes: [], loading: false };
  return { models: catalogModels(providerId, c), efforts: catalogModel(c, '')?.efforts ?? [], modes: c?.modes ?? [], loading: !c || (c.refreshing && !c.models.length) };
}

/** Forget the catalogs of these agents (their models changed: OpenCode's custom models), and read them again. */
export function forgetChoices(match: (providerId: string) => boolean): void {
  const ids = Object.keys(getState().catalogs).filter(match);
  if (ids.length) void refreshCatalog('force', ids);
}
