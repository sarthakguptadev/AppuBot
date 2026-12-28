/**
 * Settings › Agents › Add: one list of everything that can be added, agents and model providers alike, by brand. A
 * brand with more than one way in is one row (Claude: its agent, or a key; Ollama: on this computer, or its cloud plan),
 * opened to pick the way. The agents come from the ACP registry (the ones that can't run here too, each with why), the
 * built-ins from the agents list, the providers from @appubot/connections' presets.
 */
import { PROVIDER_PRESETS, type ProviderPreset } from '@appubot/connections';
import type { PlanId, PlanOption, Provider, RegistryAgent, RegistryUnavailableAgent } from '@appubot/protocol';
import { CLOUD_AI_ID, offeredInCloud, providerLogin } from '@appubot/chat-core';

/** An agent: one built into AppuBot (`provider`), one from the registry to add, or one that can't run here. */
export interface AgentWay {
  kind: 'agent';
  name: string;
  description: string;
  /** the agent as it is on this computer: a built-in, or a registry agent already added */
  provider?: Provider;
  registry?: RegistryAgent;
  unavailable?: RegistryUnavailableAgent;
}

export type Way =
  | AgentWay
  | { kind: 'key'; preset: ProviderPreset }
  /** the person's own plan, signed in for the cloud computers (only while the account's brain is on) */
  | { kind: 'plan'; plan: PlanId }
  | { kind: 'local'; type: 'ollama' | 'lmstudio' }
  | { kind: 'server' }
  | { kind: 'command' };

export interface AddItem {
  key: string;
  name: string;
  /** what draws its mark: an agent's (built-in or registry icon), a connection's, or a line icon */
  mark: { agentId?: string; iconSvg?: string; connection?: string; icon?: 'server' | 'command' };
  ways: Way[];
  /** lower-case words it is found by */
  terms: string;
}

/** Brands with more than one way in, by the agent's registry id and the providers' preset ids. */
const BRANDS: readonly { key: string; name: string; agent?: string; builtin?: string; presets?: readonly string[]; local?: 'ollama' }[] = [
  { key: 'claude', name: 'Claude', builtin: 'claude-code', presets: ['anthropic'] },
  { key: 'openai', name: 'OpenAI', builtin: 'codex', presets: ['openai'] },
  { key: 'grok', name: 'Grok', builtin: 'grok', presets: ['xai'] },
  { key: 'gemini', name: 'Gemini', agent: 'gemini', presets: ['google'] },
  { key: 'kimi', name: 'Kimi', agent: 'kimi-code', presets: ['kimi-code'] },
  { key: 'opencode', name: 'OpenCode', builtin: 'opencode', presets: ['opencode-go', 'opencode-zen'] },
  { key: 'ollama', name: 'Ollama', local: 'ollama', presets: ['ollama-cloud'] },
];

/** First in the list, in this order (the most asked for); the rest by name. */
const FIRST = ['claude', 'openai', 'grok', 'copilot', 'gemini', 'openrouter', 'cursor', 'opencode'];

/** The registry ids of the built-ins (their row is the built-in's). */
const BUILTIN_OF_REGISTRY: Record<string, string> = { 'claude-acp': 'claude-code', 'codex-acp': 'codex', cursor: 'cursor', 'github-copilot-cli': 'copilot', 'grok-build': 'grok', opencode: 'opencode' };

/** Each cloud plan's row: the brand it belongs to, and the row it makes when that brand isn't listed. */
const PLAN_ROWS: readonly { plan: PlanId; key: string; name: string; agentId: string }[] = [
  { plan: 'claude', key: 'claude', name: 'Claude', agentId: 'claude-code' },
  { plan: 'chatgpt', key: 'openai', name: 'OpenAI', agentId: 'codex' },
  { plan: 'grok', key: 'grok', name: 'Grok', agentId: 'grok' },
  { plan: 'copilot', key: 'copilot', name: 'GitHub Copilot', agentId: 'copilot' },
  { plan: 'cursor', key: 'cursor', name: 'Cursor', agentId: 'cursor' },
];
const PLAN_TERMS: Record<PlanId, string> = { chatgpt: 'chatgpt plus pro codex', claude: 'claude pro max', copilot: 'github copilot', grok: 'grok supergrok', cursor: 'cursor pro' };

/** `plans`: the cloud plans the account's brain offers (`brain.plans`): each brand's row offers its plan for the cloud computers too. `cloud`: on the new cloud, where AppuBot AI is built in and nothing to add, and a plan has a row only while its agent runs there. */
export function buildAddCatalog(input: { providers: readonly Provider[]; agents: readonly RegistryAgent[]; unavailable: readonly RegistryUnavailableAgent[]; plans?: readonly PlanId[]; cloud?: boolean }): AddItem[] {
  const items: AddItem[] = [];
  const builtins = new Map(input.providers.filter((p) => p.builtin && !p.profile && !(input.cloud && p.id === CLOUD_AI_ID)).map((p) => [p.id, p]));
  const usedAgents = new Set<string>();
  const usedPresets = new Set<string>();

  const agentWay = (a: RegistryAgent): AgentWay => ({
    kind: 'agent', name: a.name, description: a.description, registry: a,
    ...(a.providerId ? { provider: input.providers.find((p) => p.id === a.providerId) } : {}),
  });
  const builtinWay = (p: Provider): AgentWay => ({ kind: 'agent', name: p.name, description: p.description ?? '', provider: p });
  const keyWay = (id: string): Way | undefined => { const preset = PROVIDER_PRESETS.find((p) => p.id === id); if (!preset) return undefined; usedPresets.add(id); return { kind: 'key', preset }; };

  for (const b of BRANDS) {
    const ways: Way[] = [];
    let agentId: string | undefined;
    let iconSvg: string | undefined;
    if (b.builtin) {
      const p = builtins.get(b.builtin);
      if (p) { ways.push(builtinWay(p)); agentId = p.id; }
      usedAgents.add(b.builtin);
    }
    if (b.agent) {
      const a = input.agents.find((x) => x.id === b.agent);
      if (a) { ways.push(agentWay(a)); agentId = a.providerId ?? a.id; iconSvg = a.iconSvg; }
      usedAgents.add(b.agent);
    }
    if (b.local) ways.push({ kind: 'local', type: b.local });
    for (const id of b.presets ?? []) { const key = keyWay(id); if (key) ways.push(key); }
    if (!ways.length) continue;
    const terms = [b.name, ...ways.map(wayTerms)].join(' ');
    items.push({ key: b.key, name: b.name, mark: agentId || iconSvg ? { ...(agentId ? { agentId } : {}), ...(iconSvg ? { iconSvg } : {}) } : { connection: b.presets?.[0] ?? b.local! }, ways, terms: terms.toLowerCase() });
  }

  for (const p of builtins.values()) {
    if (usedAgents.has(p.id)) continue;
    items.push({ key: p.id, name: p.name, mark: { agentId: p.id }, ways: [builtinWay(p)], terms: `${p.name} ${p.id} ${p.description ?? ''}`.toLowerCase() });
  }
  for (const a of input.agents) {
    if (usedAgents.has(a.id) || a.builtinId || BUILTIN_OF_REGISTRY[a.id]) continue;
    items.push({ key: `agent:${a.id}`, name: a.name, mark: { agentId: a.providerId ?? a.id, ...(a.iconSvg ? { iconSvg: a.iconSvg } : {}) }, ways: [agentWay(a)], terms: `${a.name} ${a.id} ${a.description}`.toLowerCase() });
  }
  for (const u of input.unavailable) {
    // another entry's old id is the same agent, listed once already
    if (u.reason === 'alias' || usedAgents.has(u.id)) continue;
    items.push({ key: `agent:${u.id}`, name: u.name, mark: { agentId: u.id, ...(u.iconSvg ? { iconSvg: u.iconSvg } : {}) }, ways: [{ kind: 'agent', name: u.name, description: u.description, unavailable: u }], terms: `${u.name} ${u.id} ${u.description}`.toLowerCase() });
  }
  for (const preset of PROVIDER_PRESETS) {
    if (usedPresets.has(preset.id)) continue;
    items.push({ key: preset.id, name: preset.name, mark: { connection: preset.id }, ways: [{ kind: 'key', preset }], terms: `${preset.name} ${preset.id}`.toLowerCase() });
  }
  items.push({ key: 'lmstudio', name: 'LM Studio', mark: { connection: 'lmstudio' }, ways: [{ kind: 'local', type: 'lmstudio' }], terms: 'lm studio lmstudio local' });

  if (input.plans?.length) {
    for (const r of PLAN_ROWS) {
      if (!input.plans.includes(r.plan) || (input.cloud && !input.providers.some((p) => p.id === r.agentId))) continue;
      const way: Way = { kind: 'plan', plan: r.plan };
      const terms = `cloud plan ${PLAN_TERMS[r.plan]}`;
      const at = items.find((i) => i.key === r.key);
      if (at) { at.ways.push(way); at.terms = `${at.terms} ${terms}`; }
      else items.push({ key: r.key, name: r.name, mark: { agentId: r.agentId }, ways: [way], terms: `${r.name} ${terms}`.toLowerCase() });
    }
  }

  const rank = (i: AddItem) => { const n = FIRST.indexOf(i.key); return n < 0 ? FIRST.length : n; };
  items.sort((a, b) => rank(a) - rank(b) || Number(isUnavailable(a)) - Number(isUnavailable(b)) || a.name.localeCompare(b.name));
  items.push(
    { key: 'server', name: '', mark: { icon: 'server' }, ways: [{ kind: 'server' }], terms: 'own server custom endpoint openai anthropic compatible base url vllm llama.cpp' },
    { key: 'command', name: '', mark: { icon: 'command' }, ways: [{ kind: 'command' }], terms: 'own agent custom command acp stdio' },
  );
  return items;
}

function wayTerms(w: Way): string {
  if (w.kind === 'agent') return `${w.name} ${w.registry?.id ?? w.provider?.id ?? ''}`;
  if (w.kind === 'key') return `${w.preset.name} ${w.preset.id}`;
  if (w.kind === 'local') return w.type;
  if (w.kind === 'plan') return w.plan;
  return '';
}

/** The row of a cloud plan, and where its way is. */
export function planItem(items: readonly AddItem[], plan: PlanId): { item: AddItem; way: number } | null {
  for (const item of items) {
    const way = item.ways.findIndex((w) => w.kind === 'plan' && w.plan === plan);
    if (way >= 0) return { item, way };
  }
  return null;
}

export function isUnavailable(i: AddItem): boolean {
  return i.ways.length === 1 && i.ways[0]!.kind === 'agent' && !!i.ways[0]!.unavailable;
}

/** Whether a way in is one the account's plan doesn't have (`own`: it has no AI of the person's own). One in use still opens, to disconnect it. */
export function isWayLocked(w: Way, plans: readonly PlanOption[] = [], own = false): boolean {
  if (w.kind === 'agent') return !w.unavailable && (own || !!w.provider?.locked) && w.provider?.auth?.state !== 'logged_in';
  if (w.kind !== 'plan') return own;
  const o = plans.find((p) => p.plan === w.plan);
  return !!o?.locked && !o.connection;
}
/** Whether every way in is locked: the row opens the plans. */
export const isLocked = (i: AddItem, plans: readonly PlanOption[] = [], own = false): boolean => i.ways.every((w) => isWayLocked(w, plans, own));

/** Whether an agent is already here: one that's on; on the new cloud, which lists every agent it can run, one signed in or with a key saved. Never one the plan doesn't have. */
function agentHere(p: Provider, cloud: boolean): boolean {
  if (p.locked) return false;
  if (cloud && p.builtin) return offeredInCloud(p) && (providerLogin(p).kind === 'logged_in' || p.keysSaved.length > 0);
  return !p.builtin || p.enabled;
}

/** Whether something of it is already here: an agent (`agentHere`), or (`endpointPresets`) a provider with a key saved. */
export function isAdded(i: AddItem, endpointPresets: ReadonlySet<string>, cloud = false): boolean {
  return i.ways.some((w) => (w.kind === 'agent' ? !!w.provider && agentHere(w.provider, cloud) : w.kind === 'key' ? endpointPresets.has(w.preset.id) : w.kind === 'local' ? endpointPresets.has(w.type) : false));
}

/** The items whose words have every word of `query` (any order). */
export function searchAdd(items: readonly AddItem[], query: string, label: (i: AddItem) => string = (i) => i.name): AddItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((i) => { const t = `${label(i).toLowerCase()} ${i.terms}`; return words.every((w) => t.includes(w)); });
}
