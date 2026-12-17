/**
 * Which agents and models Hey Appu can plan and check with, read the same way by the desktop's model resolver and by
 * Settings › Hey Appu (which marks Slow ones and greys out the few that can't): the ids chat's model picker saves,
 * the API model each Claude id runs, and what each agent's pick supports with the keys saved for it.
 */
import { APPUBOT_AI_DEFAULT_MODEL, APPUBOT_AI_PROVIDER_ID } from './cloud';
import { providerBase } from './util';

/** Claude Code's aliases, as a picker may save them, and the model each runs */
const CLAUDE_ALIASES: Record<string, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-1',
  default: APPUBOT_AI_DEFAULT_MODEL,
};

/** A Claude model's API id: an alias resolved, a context suffix (`[1m]`) and a cloud prefix taken off. Absent: Haiku. */
export function claudeApiModel(id: string | undefined): string {
  if (!id) return APPUBOT_AI_DEFAULT_MODEL;
  const bare = id.trim().toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/^(?:[a-z]{2,4}\.)?anthropic\./, '');
  return CLAUDE_ALIASES[bare] ?? bare;
}

/** Claude's bigger models take well over a second a turn: Slow. Haiku isn't. */
export function claudeSlow(apiModel: string): boolean {
  return !/^claude-haiku-/.test(apiModel);
}

/**
 * An OpenCode model id (`openrouter/google/gemini-3.1-flash-lite`, `ollama/qwen3`) split into the provider it goes
 * through and the model's own id there.
 */
export function openCodeModel(id: string): { provider: string; model: string } | undefined {
  const at = id.indexOf('/');
  if (at <= 0 || at === id.length - 1) return undefined;
  return { provider: id.slice(0, at), model: id.slice(at + 1) };
}

/** How fast a model serves: `fast`, `slow` (marked Slow) or `none` (greyed out: it can't). */
export type HeyAppuSpeed = 'fast' | 'slow' | 'none';
/** How a picked agent and model can serve Hey Appu, as planner and as fast checks. */
export interface HeyAppuPickSupport { planner: HeyAppuSpeed; fastCheck: HeyAppuSpeed }

/** the keys OpenCode reaches a provider with (`OPENCODE_KEYS` in the desktop's resolver) */
const OPENCODE_KEY_NAMES: Record<string, readonly string[]> = {
  openrouter: ['OPENROUTER_API_KEY'], groq: ['GROQ_API_KEY'], google: ['GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY'], openai: ['OPENAI_API_KEY'], xai: ['XAI_API_KEY'],
};

/**
 * What an agent's model supports, given the names of the keys saved for that agent (`Provider.keysSaved`): with a
 * key, the company's API (fast); without one, the agent itself, signed in as it is (Slow). Every model of an agent
 * that runs can plan and check; only AppuBot AI's models past Sonnet can't (its plan doesn't serve them here).
 */
export function heyAppuPickSupport(providerId: string, modelId?: string, keys: readonly string[] = []): HeyAppuPickSupport {
  const base = providerBase(providerId);
  const has = (k: string) => keys.includes(k);
  const both = (s: HeyAppuSpeed): HeyAppuPickSupport => ({ planner: s, fastCheck: s });
  if (providerId === APPUBOT_AI_PROVIDER_ID) {
    const model = claudeApiModel(modelId);
    if (model !== APPUBOT_AI_DEFAULT_MODEL && !/^claude-(haiku|sonnet)-/.test(model)) return both('none');
    return both(claudeSlow(model) ? 'slow' : 'fast');
  }
  if (base === 'claude-code') return both(has('ANTHROPIC_API_KEY') && !claudeSlow(claudeApiModel(modelId)) ? 'fast' : 'slow');
  if (base === 'codex') return { planner: 'slow', fastCheck: has('OPENAI_API_KEY') ? 'fast' : 'slow' };
  if (base === 'grok') return both(has('XAI_API_KEY') ? 'fast' : 'slow');
  if (base === 'opencode') {
    const m = modelId ? openCodeModel(modelId) : undefined;
    if (!m || m.provider === 'opencode' || LOCAL_PROVIDERS.has(m.provider)) return both('slow');
    const names = OPENCODE_KEY_NAMES[m.provider];
    // a custom server of the person's own answers straight away; a known company only with its key
    return both(!names || names.some(has) ? 'fast' : 'slow');
  }
  return both('slow');
}

/** the companies OpenCode reaches with the person's own key, by its provider key */
const OPENCODE_COMPANIES: Record<string, string> = { openrouter: 'OpenRouter', groq: 'Groq', google: 'Google', openai: 'OpenAI', xai: 'xAI' };
/** the companies other agents send what they're given to, by agent */
const AGENT_COMPANIES: Record<string, string> = { cursor: 'Cursor', copilot: 'GitHub', gemini: 'Google' };

/** OpenCode providers that are servers on this computer */
const LOCAL_PROVIDERS = new Set(['ollama', 'lmstudio']);

/**
 * The company a pick sends the screen to (consent is per company), as the desktop's planners and fast checks name it;
 * null when no screen leaves this computer (a local server). OpenCode's free models go to OpenCode; any other agent to its own company. Automatic (no pick) is
 * AppuBot AI: Anthropic. A custom model server is its provider key unless the caller knows it runs on this computer.
 */
export function heyAppuCompany(providerId: string | undefined, modelId?: string, opts: { localServer?: boolean } = {}): string | null {
  if (!providerId || providerId === APPUBOT_AI_PROVIDER_ID) return 'Anthropic';
  const base = providerBase(providerId);
  if (base === 'claude-code') return 'Anthropic';
  if (base === 'codex') return 'OpenAI';
  if (base === 'grok') return 'xAI';
  if (base === 'opencode') {
    const m = modelId ? openCodeModel(modelId) : undefined;
    if (!m || m.provider === 'opencode') return 'OpenCode';
    const known = OPENCODE_COMPANIES[m.provider];
    if (known) return known;
    return opts.localServer || LOCAL_PROVIDERS.has(m.provider) ? null : m.provider;
  }
  return AGENT_COMPANIES[base] ?? base;
}
