/** Settings › Agents › Add's one list (addCatalog.ts): every registry agent and every provider, each once, by brand. */
import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS } from '@appubot/connections';
import type { PlanOption, Provider } from '@appubot/protocol';
import { MOCK_REGISTRY, MOCK_UNAVAILABLE } from '../../dev/mockRegistry';
import { buildAddCatalog, isAdded, isLocked, isUnavailable, isWayLocked, planItem, searchAdd } from './addCatalog';

const builtin = (id: string, name: string): Provider => ({ id, name, builtin: true, enabled: id !== 'grok' } as Provider);
const PROVIDERS = [builtin('claude-code', 'Claude Code'), builtin('codex', 'Codex'), builtin('grok', 'Grok'), builtin('copilot', 'GitHub Copilot'), builtin('cursor', 'Cursor'), builtin('opencode', 'OpenCode')];
const items = buildAddCatalog({ providers: PROVIDERS, agents: MOCK_REGISTRY, unavailable: MOCK_UNAVAILABLE });

describe('the Add list', () => {
  it('lists every provider preset once', () => {
    const presets = items.flatMap((i) => i.ways).flatMap((w) => (w.kind === 'key' ? [w.preset.id] : []));
    expect(presets.sort()).toEqual(PROVIDER_PRESETS.map((p) => p.id).sort());
  });

  it('lists every registry agent once, the built-ins under their own row and old ids not at all', () => {
    const agents = items.flatMap((i) => i.ways).flatMap((w) => (w.kind === 'agent' ? [w.registry?.id ?? w.unavailable?.id ?? w.provider!.id] : []));
    expect(new Set(agents).size).toBe(agents.length);
    for (const a of MOCK_REGISTRY) if (!a.builtinId) expect(agents).toContain(a.id);
    for (const u of MOCK_UNAVAILABLE) expect(agents.includes(u.id)).toBe(u.reason !== 'alias');
    expect(agents).not.toContain('claude-acp');
  });

  it('puts a brand with several ways in on one row', () => {
    const claude = items.find((i) => i.key === 'claude')!;
    expect(claude.ways.map((w) => w.kind)).toEqual(['agent', 'key']);
    expect(items.find((i) => i.key === 'kimi')!.ways.map((w) => w.kind)).toEqual(['agent', 'key']);
    expect(items.find((i) => i.key === 'ollama')!.ways.map((w) => w.kind)).toEqual(['local', 'key']);
    expect(items.find((i) => i.key === 'opencode')!.ways.flatMap((w) => (w.kind === 'key' ? [w.preset.id] : []))).toEqual(['opencode-go', 'opencode-zen']);
  });

  it('starts with the most asked for, ends with a server and an agent of your own, and puts the ones that cannot run last among the rest', () => {
    expect(items.slice(0, 3).map((i) => i.key)).toEqual(['claude', 'openai', 'grok']);
    expect(items.slice(-2).map((i) => i.key)).toEqual(['server', 'command']);
    const rest = items.slice(0, -2);
    const firstOff = rest.findIndex(isUnavailable);
    expect(firstOff).toBeGreaterThan(0);
    expect(rest.slice(firstOff).every(isUnavailable)).toBe(true);
  });

  it('finds by any word, in any order', () => {
    expect(searchAdd(items, 'coding plan glm').map((i) => i.key)).toEqual(['agent:glm-acp-agent', 'zai']);
    expect(searchAdd(items, 'OPENROUTER').map((i) => i.key)).toEqual(['openrouter']);
    expect(searchAdd(items, 'nothing like this')).toEqual([]);
  });

  it('offers each plan for the cloud computers on its brand\'s row only while the account\'s brain is on', () => {
    expect(items.flatMap((i) => i.ways).some((w) => w.kind === 'plan')).toBe(false);
    const withPlans = buildAddCatalog({ providers: PROVIDERS, agents: MOCK_REGISTRY, unavailable: MOCK_UNAVAILABLE, plans: ['chatgpt', 'claude', 'copilot', 'grok', 'cursor'] });
    expect(withPlans.length).toBe(items.length);
    expect(withPlans.find((i) => i.key === 'claude')!.ways.map((w) => w.kind)).toEqual(['agent', 'key', 'plan']);
    expect(withPlans.find((i) => i.key === 'openai')!.ways.map((w) => w.kind)).toEqual(['agent', 'key', 'plan']);
    expect(withPlans.find((i) => i.key === 'grok')!.ways.map((w) => w.kind)).toEqual(['agent', 'key', 'plan']);
    expect(withPlans.find((i) => i.key === 'copilot')!.ways.map((w) => w.kind)).toEqual(['agent', 'plan']);
    expect(withPlans.find((i) => i.key === 'cursor')!.ways.map((w) => w.kind)).toEqual(['agent', 'plan']);
    expect(planItem(withPlans, 'chatgpt')).toMatchObject({ item: { key: 'openai' }, way: 2 });
    expect(searchAdd(withPlans, 'chatgpt').map((i) => i.key)).toEqual(['openai']);
    // a brand not on this computer still gets its plan's row
    const bare = buildAddCatalog({ providers: [], agents: [], unavailable: [], plans: ['copilot'] });
    expect(planItem(bare, 'copilot')).toMatchObject({ item: { key: 'copilot', name: 'GitHub Copilot' }, way: 0 });
    // a plan the backend doesn't offer (Claude until its switch is on) isn't listed
    expect(planItem(bare, 'claude')).toBeNull();
  });
});

describe('what the account’s plan doesn’t have', () => {
  const plan = (p: Partial<PlanOption>): PlanOption => ({ plan: 'copilot', signIn: 'device', available: true, connection: null, ...p });
  const at = (providers: Provider[], key: string) => buildAddCatalog({ providers, agents: [], unavailable: [], plans: ['copilot', 'claude'] }).find((i) => i.key === key)!;
  const cursor = builtin('cursor', 'Cursor');

  it('locks a row whose every way in is locked', () => {
    expect(isLocked(at([{ ...cursor, locked: true }], 'cursor'))).toBe(true);
    expect(isLocked(at([cursor], 'cursor'))).toBe(false);
    expect(isLocked(at([], 'copilot'), [plan({ locked: true })])).toBe(true);
    expect(isLocked(at([], 'copilot'), [plan({})])).toBe(false);
  });

  it('leaves a row open for its key, and for a plan or an agent still signed in', () => {
    expect(isLocked(at([{ ...builtin('claude-code', 'Claude Code'), locked: true }], 'claude'), [plan({ plan: 'claude', locked: true })])).toBe(false);
    expect(isLocked(at([], 'copilot'), [plan({ locked: true, connection: { plan: 'copilot', state: 'connected', account: null, tier: null, connectedAt: 1, lastUsedAt: null } })])).toBe(false);
    expect(isLocked(at([{ ...cursor, locked: true, auth: { state: 'logged_in', checkedAt: 1 } }], 'cursor'))).toBe(false);
  });

  it('locks every key, server and agent of the person’s own on a plan without them, what can’t run here aside', () => {
    const list = buildAddCatalog({ providers: [{ ...cursor, locked: true }], agents: MOCK_REGISTRY, unavailable: MOCK_UNAVAILABLE });
    expect(list.filter((i) => !isLocked(i, [], true)).every(isUnavailable)).toBe(true);
    for (const key of ['openrouter', 'opencode', 'lmstudio', 'server', 'command']) expect(isLocked(list.find((i) => i.key === key)!, [], true), key).toBe(true);
    // one still signed in opens for it, its key way locked
    const claude = at([{ ...builtin('claude-code', 'Claude Code'), locked: true, auth: { state: 'logged_in', checkedAt: 1 } }], 'claude');
    expect(isLocked(claude, [], true)).toBe(false);
    expect(claude.ways.map((w) => isWayLocked(w, [], true))).toEqual([false, true, false]);
  });

  it('never reads as added for an agent the plan doesn’t have, only for the person’s own key', () => {
    const claude = builtin('claude-code', 'Claude Code');
    const none = new Set<string>();
    expect(isAdded(at([claude], 'claude'), none)).toBe(true);
    expect(isAdded(at([{ ...claude, locked: true }], 'claude'), none)).toBe(false);
    expect(isAdded(at([{ ...claude, locked: true }], 'claude'), new Set(['anthropic']))).toBe(true);
  });
});

describe('where the bots run in the cloud itself', () => {
  const agent = (id: string, name: string, more: Partial<Provider> = {}): Provider => ({ ...builtin(id, name), installed: true, enabled: true, authStatus: 'needs_auth', keysSaved: [], ...more });
  const at = (p: Provider, key: string) => buildAddCatalog({ providers: [p], agents: [], unavailable: [], cloud: true }).find((i) => i.key === key)!;
  const none = new Set<string>();

  it('has no row for AppuBot AI, which a computer still lists', () => {
    const own = agent('appubot-ai', 'AppuBot AI', { authStatus: 'authenticated' });
    const found = (cloud: boolean) => searchAdd(buildAddCatalog({ providers: [own, ...PROVIDERS], agents: [], unavailable: [], cloud }), 'appubot').length;
    expect([found(true), found(false)]).toEqual([0, 1]);
  });

  it('has a plan\'s row only while its agent runs there', () => {
    const keys = (providers: Provider[], cloud: boolean) => buildAddCatalog({ providers, agents: [], unavailable: [], plans: ['copilot', 'cursor'], cloud }).map((i) => i.key).filter((k) => k === 'copilot' || k === 'cursor');
    expect(keys([agent('copilot', 'GitHub Copilot')], true)).toEqual(['copilot']);
    expect(keys([agent('copilot', 'GitHub Copilot'), agent('cursor', 'Cursor')], true)).toEqual(['copilot', 'cursor']);
    expect(keys([], false)).toEqual(['copilot', 'cursor']);
  });

  it('reads as added only for an agent signed in or with a key saved', () => {
    expect(isAdded(at(agent('codex', 'Codex'), 'openai'), none, true)).toBe(false);
    expect(isAdded(at(agent('codex', 'Codex', { auth: { state: 'logged_in', checkedAt: 1 } }), 'openai'), none, true)).toBe(true);
    expect(isAdded(at(agent('codex', 'Codex', { keysSaved: ['OPENAI_API_KEY'] }), 'openai'), none, true)).toBe(true);
    // the free agent answers with no sign-in, and is there only once it has a key
    expect(isAdded(at(agent('opencode', 'OpenCode', { authStatus: 'authenticated' }), 'opencode'), none, true)).toBe(false);
    // a computer's rule stays: an agent that is on
    expect(isAdded(at(agent('codex', 'Codex'), 'openai'), none)).toBe(true);
  });
});
