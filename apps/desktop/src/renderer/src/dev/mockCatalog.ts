/**
 * Each agent's model catalog in the mock (main `modelCatalog.ts` reads the real ones): the models a session of the
 * agent lists, each with the levels it reported, made into the catalog the way main does (protocol `agentModels`). A
 * profile lists what its agent does.
 */
import { mockLocked } from './mockBrain';
import { agentModels, knownModels, type AgentCatalog, type Provider, type SessionModel } from '@appubot/protocol';
import { MODES } from './mockIds';

const lv = (...ids: string[]): SessionModel[] => ids.map((id) => ({ id, name: id === 'xhigh' ? 'Extra High' : id[0]!.toUpperCase() + id.slice(1) }));
const CLAUDE_LEVELS = [{ id: 'default', name: 'Default' }, ...lv('low', 'medium', 'high', 'xhigh', 'max')];

const MODELS: Record<string, Pick<AgentCatalog, 'models' | 'defaultModelId'> & { error?: string }> = {
  'claude-code': {
    defaultModelId: 'default',
    models: [
      { id: 'default', name: 'Default (recommended)', efforts: CLAUDE_LEVELS },
      { id: 'fable', name: 'Fable 5.2', efforts: CLAUDE_LEVELS },
      { id: 'opus', name: 'Opus 5.5', efforts: CLAUDE_LEVELS },
      { id: 'claude-opus-4-6', name: 'Opus 4.6', efforts: [{ id: 'default', name: 'Default' }, ...lv('low', 'medium', 'high', 'max')] },
      { id: 'sonnet', name: 'Sonnet 5.5', efforts: CLAUDE_LEVELS },
      { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', efforts: [{ id: 'default', name: 'Default' }, ...lv('low', 'medium', 'high', 'max')] },
      { id: 'haiku', name: 'Haiku 5.5', efforts: CLAUDE_LEVELS },
      { id: 'claude-haiku-4-5', name: 'Haiku 4.5', efforts: [] },
    ],
  },
  codex: {
    defaultModelId: 'gpt-6.2-sol',
    models: [
      { id: 'gpt-6.2-sol', name: '6.2 Sol', efforts: lv('low', 'medium', 'high', 'xhigh', 'max', 'ultra'), defaultEffort: 'medium' },
      { id: 'gpt-6.2-astra', name: '6.2 Astra', efforts: lv('low', 'medium', 'high', 'xhigh', 'max', 'ultra'), defaultEffort: 'medium' },
      { id: 'gpt-6-luna', name: '6 Luna', efforts: lv('low', 'medium', 'high', 'xhigh', 'max'), defaultEffort: 'medium' },
      { id: 'gpt-5.5', name: '5.5', efforts: lv('low', 'medium', 'high', 'xhigh'), defaultEffort: 'medium' },
    ],
  },
  copilot: {
    defaultModelId: 'claude-sonnet-5.5',
    models: [
      { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', efforts: [] },
      { id: 'gpt-6.2', name: 'GPT-6.2', efforts: lv('low', 'medium', 'high'), defaultEffort: 'medium' },
      { id: 'gemini-3.5-pro', name: 'Gemini 3.5 Pro', efforts: [] },
    ],
  },
  opencode: {
    defaultModelId: 'opencode/seaglass-alpha-free',
    models: [
      { id: 'opencode/big-pickle', name: 'OpenCode / Big Pickle (Free)', efforts: [] },
      { id: 'opencode/deepseek-v4.1-flash-free', name: 'OpenCode / DeepSeek V4.1 Flash (Free)', efforts: [...lv('low', 'high', 'max'), { id: 'default', name: 'Default' }] },
      { id: 'opencode/seaglass-alpha-free', name: 'OpenCode / Seaglass Alpha (Free)', efforts: [...lv('minimal', 'low', 'medium', 'high', 'xhigh', 'max'), { id: 'default', name: 'Default' }] },
    ],
  },
  goose: { models: [] },
  grok: { models: [], error: 'Grok: Authentication required' },
};

export function mockCatalogs(providers: readonly Provider[], ids?: readonly string[]): AgentCatalog[] {
  return providers.filter((p) => !ids || ids.includes(p.id)).map((p) => {
    const m = MODELS[p.profile?.of ?? p.id] ?? { models: [] };
    // a signed-in Grok whose list isn't read: like main's, the models it's known to offer stand in
    if (p.id === 'grok' && p.authStatus === 'authenticated') return { providerId: p.id, models: agentModels({ providerId: p.id, rows: knownModels(p.id) }).models, modes: MODES, checkedAt: 0, refreshing: false };
    const { models, defaultModelId } = agentModels({ providerId: p.id, rows: m.models, ...(m.defaultModelId ? { startModelId: m.defaultModelId } : {}) });
    const locks = mockLocked() && p.profile?.source === 'credit';
    return { providerId: p.id, models: locks ? models.map((x) => (x.id.startsWith('claude') ? { ...x, locked: true as const } : x)) : models, ...(defaultModelId ? { defaultModelId } : {}), modes: p.id === 'codex' ? [] : MODES, checkedAt: Date.now(), refreshing: false, ...(m.error ? { error: m.error } : {}) };
  });
}
