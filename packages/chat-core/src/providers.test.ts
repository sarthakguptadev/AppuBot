import { afterEach, describe, expect, it } from 'vitest';
import { ProviderSchema, type Provider } from '@appubot/protocol';
import { PROVIDER_MARKS, agentDisplayName, modelMarkId, deviceSignIn, signsInHere, agentProfileLabel, genericModeId, permissionModeKind, pickerAgents, plansToConnect, providerInitials, providerLogin, providerLoginLine, providerMark, shownMode, modeText, offeredInCloud, REGISTRY_MARKS } from './providers';
import { effortText, shownEffortSteps } from './efforts';
import { addTranslations, setLocale } from './i18n';
import { TRANSLATIONS } from './i18n/translations';

type P = Pick<Provider, 'installed' | 'authStatus' | 'auth'>;
const p = (x: Partial<P>): P => ({ installed: true, authStatus: 'unknown', ...x });

describe('provider marks', () => {
  it('has the brand marks of the registry agents it knows, in the brands’ colours', () => {
    expect(Object.keys(REGISTRY_MARKS).sort()).toEqual(['gemini', 'kimi']);
    expect(providerMark('gemini')?.color).toBe('#3186FF');
    expect(providerMark('kimi')?.paths.map((p) => p.color)).toEqual(['#1783FF', undefined]);
    expect(providerMark('goose')).toBeUndefined();
  });

  it('has a mark for each built-in; only Claude keeps a brand colour', () => {
    expect(Object.keys(PROVIDER_MARKS).sort()).toEqual(['claude-code', 'codex', 'copilot', 'cursor', 'grok', 'opencode']);
    expect(providerMark('claude-code')?.color).toBe('#D97757');
    for (const id of ['codex', 'cursor', 'grok', 'copilot', 'opencode']) expect(providerMark(id)?.color).toBeUndefined();
    // a model's maker's mark where its agent runs other makers' models, else the router's, else the agent's
    expect(modelMarkId('opencode', { id: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash (Free)' })).toBe('deepseek');
    expect(modelMarkId('opencode', { id: 'opencode/nemotron-3.5-super-vl-free', name: 'Nemotron 3.5 Super VL (Free)' })).toBe('nvidia');
    expect(modelMarkId('cursor', { id: 'claude-5.5-sonnet' })).toBe('claude-code');
    expect(modelMarkId('opencode', { id: 'openrouter/mistralai/devstral' })).toBe('openrouter');
    expect(modelMarkId('opencode', { id: 'opencode/big-pickle', name: 'Big Pickle' })).toBe('opencode');
    for (const id of ['deepseek', 'nvidia', 'openrouter']) expect(providerMark(id)?.paths.length).toBe(1);
    for (const m of Object.values(PROVIDER_MARKS)) for (const path of m.paths) expect(path.d).toMatch(/^[Mm][\d\s.,a-zA-Z-]+$/);
    expect(providerMark('my-agent')).toBeUndefined();
  });
  it('initials for the rest', () => {
    expect(providerInitials('My Agent')).toBe('MA');
    expect(providerInitials('ollama')).toBe('O');
    expect(providerInitials('!!')).toBe('?');
  });
});

describe('providerLogin', () => {
  it('not installed wins', () => {
    expect(providerLogin(p({ installed: false, auth: { state: 'logged_in', checkedAt: 1 } })).kind).toBe('not_installed');
    expect(providerLogin(p({ authStatus: 'not_installed' })).label).toBe('Not installed');
  });
  it('logged in, with who and the plan', () => {
    const v = providerLogin(p({ auth: { state: 'logged_in', account: 's***@example.com', plan: 'Max', checkedAt: 1 } }));
    expect(v).toEqual({ kind: 'logged_in', label: 'Logged in', tone: 'success', detail: 's***@example.com · Max' });
    expect(providerLoginLine(p({ auth: { state: 'logged_in', plan: 'API key', checkedAt: 1 } }))).toBe('Logged in · API key');
    expect(providerLoginLine(p({ auth: { state: 'logged_in', checkedAt: 1 } }))).toBe('Logged in');
  });
  it('logged out, with the account its folder was last signed in to', () => {
    expect(providerLogin(p({ auth: { state: 'logged_out', account: 's***@example.com', checkedAt: 1 } }))).toEqual({ kind: 'logged_out', label: 'Not logged in', tone: 'warning', login: 'primary', detail: 's***@example.com' });
    expect(providerLoginLine(p({ auth: { state: 'logged_out', account: 's***@example.com', checkedAt: 1 } }))).toBe('Not logged in · s***@example.com');
    expect(providerLoginLine(p({ auth: { state: 'logged_out', checkedAt: 1 } }))).toBe('Not logged in');
  });
  it('the CLI check beats a stale ACP verdict; without a check the ACP verdict stands in', () => {
    expect(providerLogin(p({ authStatus: 'authenticated', auth: { state: 'logged_out', checkedAt: 1 } })).kind).toBe('logged_out');
    expect(providerLogin(p({ authStatus: 'needs_auth' }))).toMatchObject({ kind: 'logged_out', label: 'Not logged in', login: 'primary' });
    expect(providerLogin(p({ authStatus: 'authenticated' })).kind).toBe('logged_in');
  });
  it('unknown is neutral with Log in on the side', () => {
    expect(providerLogin(p({}))).toEqual({ kind: 'unknown', label: 'Installed', tone: 'neutral', login: 'secondary' });
    expect(providerLogin(p({ auth: { state: 'unknown', checkedAt: 1 } })).detail).toBe("Couldn't check the login");
    expect(providerLogin(p({ authStatus: 'error' })).kind).toBe('error');
  });
});

describe('profiles', () => {
  it('draw their agent’s mark', () => {
    expect(providerMark('claude-code@work')).toBe(providerMark('claude-code'));
    expect(providerMark('codex@two')).toBe(providerMark('codex'));
  });
});

describe('agent profiles and permission modes', () => {
  const all = [
    { id: 'claude-code', name: 'Claude Code' },
    { id: 'claude-code@work', name: 'Claude Code · work', profile: { of: 'claude-code', name: 'work', home: '/h', source: 'appubot' as const } },
    { id: 'codex', name: 'Codex' },
  ];

  it('names agents with profiles "<agent> · <profile>", the built-in "Main" until renamed', () => {
    expect(agentProfileLabel(all[0]!, all)).toBe('Main');
    expect(agentDisplayName(all[0]!, all)).toBe('Claude Code · Main');
    expect(agentDisplayName({ ...all[0]!, profileName: 'home' }, all)).toBe('Claude Code · home');
    expect(agentDisplayName(all[1]!, all)).toBe('Claude Code · work');
    expect(agentProfileLabel(all[2]!, all)).toBe('');
    expect(agentDisplayName(all[2]!, all)).toBe('Codex');
  });

  it('shows a saved mode as the agent\'s own mode of the same level', () => {
    const codex = [{ id: 'read-only' }, { id: 'workspace-write' }, { id: 'agent' }, { id: 'agent-full-access' }];
    expect(shownMode(codex, 'default')).toBe('read-only');
    expect(shownMode(codex, 'acceptEdits')).toBe('workspace-write');
    expect(shownMode(codex, 'auto')).toBe('agent');
    expect(shownMode(codex, 'bypassPermissions')).toBe('agent-full-access');
    expect(shownMode(codex, 'agent')).toBe('agent');
    expect(shownMode([], 'auto')).toBe('auto');
    expect(shownMode(codex, 'plan')).toBe('plan');
  });

  it('stores modes as Claude Code ids', () => {
    expect(genericModeId('agent')).toBe('auto');
    expect(genericModeId('read-only')).toBe('default');
    expect(genericModeId('workspace-write')).toBe('acceptEdits');
    expect(genericModeId('agent-full-access')).toBe('bypassPermissions');
    expect(genericModeId('bypassPermissions')).toBe('bypassPermissions');
    expect(genericModeId('plan')).toBe('plan');
    expect(permissionModeKind('agent-full-access')).toBe('full');
    expect(permissionModeKind('acceptEdits')).toBe('edits');
    expect(permissionModeKind('plan')).toBeUndefined();
  });
});

describe('deviceSignIn', () => {
  it('runs the built-ins’ own logins for another device, Codex with a code', () => {
    expect(deviceSignIn({ id: 'codex' })).toBe('code');
    expect(deviceSignIn({ id: 'claude-code' })).toBe('browser');
    expect(deviceSignIn({ id: 'claude-code@work' })).toBe('browser');
    expect(deviceSignIn({ id: 'copilot', builtin: true })).toBe('browser');
    // OpenCode's login is a menu of its own: on its desktop
    expect(deviceSignIn({ id: 'opencode', builtin: true })).toBeNull();
  });
  it('an added agent with a browser login of its own; one that takes keys is typed instead', () => {
    expect(deviceSignIn({ id: 'antigravity-acp', authMethods: [{ kind: 'agent' }] })).toBe('browser');
    expect(deviceSignIn({ id: 'gemini', authMethods: [{ kind: 'agent', vars: [{}] }, { kind: 'env_var', vars: [{}] }] })).toBeNull();
    expect(deviceSignIn({ id: 'custom', authMethods: [] })).toBeNull();
    // a terminal login runs on the computer, its link or code shown on the device
    expect(deviceSignIn({ id: 'kimi-acp', authMethods: [{ kind: 'terminal' }] })).toBe('browser');
  });
});

describe('signsInHere', () => {
  it('signs a built-in agent in to its account in the app, on every OS, and leaves keys and tokens to their dialogs', () => {
    const claude = { id: 'claude-code', builtin: true };
    expect(signsInHere(claude, { id: 'claude-ai-login' })).toBe(true);
    expect(signsInHere(claude, undefined)).toBe(true);
    expect(signsInHere({ id: 'codex', builtin: true }, { id: 'chat-gpt' })).toBe(true);
    expect(signsInHere({ id: 'copilot', builtin: true }, { id: 'github-login' })).toBe(true);
    expect(signsInHere({ id: 'claude-code@work', profile: { of: 'claude-code' } }, { id: 'claude-ai-login' })).toBe(true);
    expect(signsInHere(claude, { id: 'claude-token', vars: [{}] })).toBe(false);
    expect(signsInHere(claude, { id: 'anthropic-api-key', vars: [{}] })).toBe(false);
    // OpenCode asks which provider in a menu of its own; an added agent keeps its own login
    expect(signsInHere({ id: 'opencode', builtin: true }, { id: 'opencode-login' })).toBe(false);
    expect(signsInHere({ id: 'antigravity-acp' }, { id: 'oauth' })).toBe(false);
  });
});

describe('modeText and effortText', () => {
  afterEach(() => setLocale('en'));

  it('translates AppuBot’s own mode wording and effort levels, and keeps an agent’s own', () => {
    addTranslations({ de: TRANSLATIONS.de });
    setLocale('de');
    expect(modeText({ id: 'bypassPermissions', name: 'Full access', description: 'Never asks' }))
      .toEqual({ id: 'bypassPermissions', name: 'Voller Zugriff', description: 'Fragt nie' });
    expect(modeText({ id: 'acceptEdits', name: 'Edits', description: 'Edits files, asks before the rest' }))
      .toEqual({ id: 'acceptEdits', name: 'Bearbeiten', description: 'Bearbeitet Dateien, fragt beim Rest' });
    expect(modeText({ id: 'plan', name: 'Plan', description: 'Plans first' })).toEqual({ id: 'plan', name: 'Plan', description: 'Plans first' });
    expect(effortText({ id: 'medium', name: 'Medium' }).name).toBe('Mittel');
    expect(effortText({ id: 'turbo', name: 'Turbo' }).name).toBe('Turbo');
    expect(shownEffortSteps('claude-code', 'claude-opus-4-5', []).levels.map((l) => l.name)).toEqual(['Niedrig', 'Mittel', 'Hoch']);
  });
});


describe('what a picker lists', () => {
  const agent = (id: string, more: Partial<Provider> = {}): Provider => ProviderSchema.parse({ id, name: id, command: id, builtin: true, installed: true, authStatus: 'needs_auth', auth: { state: 'logged_out', checkedAt: 1 }, ...more });
  const on: Partial<Provider> = { authStatus: 'authenticated', auth: { state: 'logged_in', checkedAt: 1 } };
  const ids = (list: readonly Provider[]) => list.map((p) => p.id);
  const ai = agent('appubot-ai', { authStatus: 'authenticated', auth: undefined });
  const claude = agent('claude-code');
  const codex = agent('codex', on);
  const grok = agent('grok');
  const copilot = agent('copilot');
  const server = agent('endpoint:ep1', { builtin: false, authStatus: 'authenticated', auth: undefined });
  const credit = agent('claude-code@appubot-ai', { ...on, profile: { of: 'claude-code', name: 'AppuBot AI', home: '/h', source: 'credit' } });

  it('on the new cloud: AppuBot AI, the plans connected and the servers of their own', () => {
    expect(ids(pickerAgents([ai, claude, codex, grok, copilot, credit, server], { cloud: true, current: 'appubot-ai' }))).toEqual(['appubot-ai', 'codex', 'endpoint:ep1']);
  });

  it('keeps the agent in use, disconnected or not', () => {
    expect(ids(pickerAgents([ai, claude, codex, grok], { cloud: true, current: 'grok' }))).toEqual(['appubot-ai', 'codex', 'grok']);
  });

  it('leaves out one whose sign-in nobody has read, unless it has a key', () => {
    const unread: Partial<Provider> = { authStatus: 'unknown', auth: undefined };
    const list = [ai, agent('claude-code', unread), agent('codex', { ...unread, keysSaved: ['OPENAI_API_KEY'] })];
    expect(ids(pickerAgents(list, { cloud: true }))).toEqual(['appubot-ai', 'codex']);
  });

  it('has the free agent on the new cloud only with a key saved for it, or in use', () => {
    const free = agent('opencode', { authStatus: 'authenticated', auth: { state: 'logged_in', account: 'Free models', checkedAt: 1 } });
    const keyed = { ...free, keysSaved: ['OPENROUTER_API_KEY'] };
    expect([free, keyed, credit, codex].map(offeredInCloud)).toEqual([false, true, false, true]);
    expect(ids(pickerAgents([ai, free], { cloud: true }))).toEqual(['appubot-ai']);
    expect(ids(pickerAgents([ai, { ...free, locked: true as const }], { cloud: true }))).toEqual(['appubot-ai']);
    expect(ids(pickerAgents([ai, keyed], { cloud: true }))).toEqual(['appubot-ai', 'opencode']);
    expect(ids(pickerAgents([ai, free], { cloud: true, current: 'opencode' }))).toEqual(['appubot-ai', 'opencode']);
    expect(ids(pickerAgents([free]))).toEqual(['opencode']);
  });

  it('leaves out a server without its key, and an agent switched off', () => {
    expect(ids(pickerAgents([agent('endpoint:ep1', { auth: undefined }), agent('codex', { ...on, enabled: false })], { cloud: true }))).toEqual([]);
  });

  it('lists what the plan does not have, which opens the plans', () => {
    const locked = [ai, ...[claude, codex, grok, copilot, credit].map((p) => ({ ...p, locked: true as const }))];
    expect(ids(pickerAgents(locked, { cloud: true }))).toEqual(['appubot-ai', 'claude-code', 'codex', 'grok', 'copilot']);
    expect(plansToConnect(locked)).toBe(false);
  });

  it('lists every agent installed and on where a computer runs them, signed out ones too', () => {
    expect(ids(pickerAgents([claude, codex, agent('grok', { enabled: false }), agent('copilot', { installed: false }), credit]))).toEqual(['claude-code', 'codex', 'claude-code@appubot-ai']);
  });

  it('has a plan to connect until every one is', () => {
    expect(plansToConnect([ai, claude, codex])).toBe(true);
    expect(plansToConnect([ai, codex, credit, agent('grok', { enabled: false })])).toBe(false);
  });
});

describe("AppuBot AI's mark", () => {
  it('is the orange tile with two white eyes, and never the initials', () => {
    const mark = providerMark('appubot-ai')!;
    expect(mark.paths.map((p) => p.color)).toEqual(['#F28327', '#FFFFFF', '#FFFFFF']);
    expect(mark.viewBox).toBe('0 0 1024 1024');
    // the credit's profile of Claude Code keeps Claude's
    expect(providerMark('claude-code@appubot-ai')).toBe(providerMark('claude-code'));
  });
});
