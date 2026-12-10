import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { APPUBOT_AI_PROVIDER_ID, type ProviderOptionDescriptor } from '@appubot/protocol';
import {
  ACP_EMPTY_OPTION_VALUE, ACP_SESSION_MODE_OPTION_ID, acpRegistryCurrentModelOptions, createAgentRuntime,
  type AgentRuntime, type ProviderSpec, type SessionInfo, type TurnOp,
} from './index';

const FAKE = resolve(fileURLToPath(new URL('.', import.meta.url)), '../test/fake-agent.mjs');

async function waitFor(cond: () => boolean, ms = 15_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('session options against the fake ACP agent', () => {
  let dir: string;
  let runtime: AgentRuntime;
  let ops: { sessionId: string; op: TurnOp }[];
  let states: SessionInfo[];
  let logs: string[];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-options-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  afterEach(async () => {
    await runtime?.shutdown();
  });

  function makeRuntime(env: Record<string, string> = {}, more: ProviderSpec[] = []): AgentRuntime {
    ops = [];
    states = [];
    logs = [];
    const rt = createAgentRuntime({
      hooks: {
        requestPermission: async () => 'allow',
        onTurnOp: (sessionId, op) => ops.push({ sessionId, op }),
        onSessionState: (info) => states.push(info),
        log: (_level, msg) => logs.push(msg),
      },
    });
    rt.setProviders([{ id: 'fake', name: 'Fake', command: '$node', args: [FAKE], env: { FAKE_LOG_WRITES: '1', ...env } }, ...more]);
    return rt;
  }
  /** every `session/set_config_option` the agent got, as `id=value` */
  const writes = (): string[] => logs.flatMap((l) => l.match(/fake: set_config (.*)$/)?.[1] ?? []);
  /** the same once `count` of them are in (the agent's log trails its answers), after a moment for any more */
  const sent = async (count: number): Promise<string[]> => {
    await waitFor(() => writes().length >= count);
    await new Promise((r) => setTimeout(r, 60));
    return writes();
  };
  const said = async (id: string, text: string): Promise<string> => {
    ops = [];
    await runtime.prompt(id, [{ type: 'text', text }]);
    return ops.filter((o) => o.op.op === 'delta').map((o) => (o.op as { delta: string }).delta).join('');
  };
  const descriptor = (info: SessionInfo | undefined, id: string): ProviderOptionDescriptor | undefined => info?.optionDescriptors?.find((d) => d.id === id);
  const current = (info: SessionInfo | undefined, id: string): string | boolean | undefined => descriptor(info, id)?.currentValue;

  const EFFORT = { id: 'effort', label: 'Effort', type: 'select', options: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }], currentValue: 'high', role: 'reasoning' };
  const MODE = {
    id: ACP_SESSION_MODE_OPTION_ID, label: 'Mode', description: 'Session mode advertised by the ACP agent.', type: 'select',
    options: [{ id: 'default', label: 'Default' }, { id: 'plan', label: 'Plan', description: 'Plan only' }, { id: 'yolo', label: 'YOLO', description: 'Approve everything' }],
    currentValue: 'default', role: 'mode',
  };

  it("reports a session's options other than its model as descriptors, and which of them are the model's own", async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir, modeId: 'auto' });
    // the fast model has no option of its own: only the agent's modes, which it lists outside its options
    expect(info.optionDescriptors).toEqual([MODE]);
    expect(info.modelOptionIds).toEqual([]);
    expect(info.modelsFromModelSelect).toBe(true);
    expect(info.modelCapabilities).toBeUndefined();

    const smart = await runtime.setModel(info.id, 'smart');
    expect(smart.optionDescriptors).toEqual([EFFORT, MODE]);
    expect(smart.modelOptionIds).toEqual(['effort']);
    // what was there before is still there
    expect(smart).toMatchObject({ currentModelId: 'smart', currentEffortId: 'high', effortsModelId: 'smart', fastAvailable: false });
    expect(smart.efforts.map((e) => e.id)).toEqual(['low', 'medium', 'high']);
    expect(states[states.length - 1]!.optionDescriptors).toEqual([EFFORT, MODE]);
  }, 30000);

  it('sets an option by its descriptor, through the same write as the setters', async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir, modelId: 'smart' });
    expect(await sent(1)).toEqual(['model="smart"']);

    const low = await runtime.setOption!(info.id, 'effort', 'low');
    expect(low.currentEffortId).toBe('low');
    expect(current(low, 'effort')).toBe('low');
    // the value an option already has is not sent again
    await runtime.setOption!(info.id, 'effort', 'low');
    expect(await sent(2)).toEqual(['model="smart"', 'effort="low"']);

    // a value the option doesn't offer and an option the session doesn't have are left as the agent has them
    expect(current(await runtime.setOption!(info.id, 'effort', 'max'), 'effort')).toBe('low');
    expect((await runtime.setOption!(info.id, 'thinking', 'high')).optionDescriptors!.map((d) => d.id)).toEqual(['effort', ACP_SESSION_MODE_OPTION_ID]);
    expect(await sent(2)).toEqual(['model="smart"', 'effort="low"']);

    // the setters and the model's own option take the same path
    expect(current(await runtime.setEffort(info.id, 'medium'), 'effort')).toBe('medium');
    const fast = await runtime.setOption!(info.id, 'model', 'fast');
    expect(fast).toMatchObject({ currentModelId: 'fast', efforts: [], modelOptionIds: [] });
    expect(fast.optionDescriptors!.map((d) => d.id)).toEqual([ACP_SESSION_MODE_OPTION_ID]);
    expect(await sent(4)).toEqual(['model="smart"', 'effort="low"', 'effort="medium"', 'model="fast"']);
    await expect(runtime.setOption!('nope', 'effort', 'low')).rejects.toThrow(/Unknown agent session/);
  }, 30000);

  it('sets a switch with true and false, as fast mode does', async () => {
    runtime = makeRuntime({ FAKE_BOOLEAN_FAST: '1' });
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir });
    expect(info.fastAvailable).toBe(true);
    expect(descriptor(info, 'fast')).toEqual({ id: 'fast', label: 'Fast mode', type: 'boolean', currentValue: false });
    expect(info.modelOptionIds).toEqual(['fast']);

    const on = await runtime.setOption!(info.id, 'fast', true);
    expect(on.fastEnabled).toBe(true);
    expect(current(on, 'fast')).toBe(true);
    const off = await runtime.setFast(info.id, false);
    expect(off.fastEnabled).toBe(false);
    expect(current(off, 'fast')).toBe(false);
    expect(await sent(2)).toEqual(['fast=true', 'fast=false']);
    // a switch takes no choice id
    await expect(runtime.setOption!(info.id, 'fast', 'on')).rejects.toThrow(/expected boolean/);
    expect(await sent(2)).toEqual(['fast=true', 'fast=false']);
  }, 30000);

  it("puts the agent on one of its own modes through the session-mode option", async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir, modeId: 'auto' });
    expect(await said(info.id, 'which-mode')).toBe('default');
    const planned = await runtime.setOption!(info.id, ACP_SESSION_MODE_OPTION_ID, 'plan');
    expect(current(planned, ACP_SESSION_MODE_OPTION_ID)).toBe('plan');
    expect(await said(info.id, 'which-mode')).toBe('plan');
    // AppuBot's own permission choice is another thing, and stays
    expect(planned.currentModeId).toBe('auto');
    // a mode the agent doesn't list is not sent; modes go through session/set_mode, never an option write
    expect(current(await runtime.setOption!(info.id, ACP_SESSION_MODE_OPTION_ID, 'nope'), ACP_SESSION_MODE_OPTION_ID)).toBe('plan');
    expect(await said(info.id, 'which-mode')).toBe('plan');
    expect(await sent(0)).toEqual([]);

    // AppuBot's level never puts the agent on its no-questions mode: Full access answers its asks instead
    expect(current(await runtime.setMode(info.id, 'bypassPermissions'), ACP_SESSION_MODE_OPTION_ID)).toBe('plan');
  }, 30000);

  it('reports a mode the agent left itself so picking it again is sent', async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir, modeId: 'auto' });
    expect(current(await runtime.setOption!(info.id, ACP_SESSION_MODE_OPTION_ID, 'plan'), ACP_SESSION_MODE_OPTION_ID)).toBe('plan');
    // the agent leaves the mode itself: it is not put back
    await said(info.id, 'leave-mode');
    expect(current(runtime.getSession(info.id), ACP_SESSION_MODE_OPTION_ID)).toBe('default');
    expect(await said(info.id, 'which-mode')).toBe('default');
    // picking the mode it left reaches the agent
    expect(current(await runtime.setOption!(info.id, ACP_SESSION_MODE_OPTION_ID, 'plan'), ACP_SESSION_MODE_OPTION_ID)).toBe('plan');
    expect(await said(info.id, 'which-mode')).toBe('plan');
  }, 30000);

  it('reapplies a selection after a switch away from it failed partway', async () => {
    runtime = makeRuntime({ FAKE_FAIL_OPTION: 'effort' });
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir });
    // the switch: the agent takes its model and refuses its effort
    await runtime.setModel(info.id, 'smart');
    await expect(runtime.setOption!(info.id, 'effort', 'low')).rejects.toThrow(/cannot set effort/);
    // the refused level is not taken as set
    expect(runtime.getSession(info.id)).toMatchObject({ currentModelId: 'smart', currentEffortId: 'high' });
    expect(current(runtime.getSession(info.id), 'effort')).toBe('high');
    // the session was left on the switch's model, so going back sets the first one again
    expect((await runtime.setModel(info.id, 'fast')).currentModelId).toBe('fast');
    expect(await sent(3)).toEqual(['model="smart"', 'effort="low"', 'model="fast"']);
  }, 30000);

  it("keeps an agent's empty-valued default choice selectable", async () => {
    runtime = makeRuntime({ FAKE_EMPTY_AGENT_OPTION: '1' });
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir });
    expect(descriptor(info, 'agent')).toEqual({
      id: 'agent',
      label: 'Agent',
      type: 'select',
      options: [
        { id: ACP_EMPTY_OPTION_VALUE, label: 'Copilot' },
        { id: 'example', label: 'example' },
      ],
      currentValue: ACP_EMPTY_OPTION_VALUE,
    });
    expect(current(await runtime.setOption!(info.id, 'agent', 'example'), 'agent')).toBe('example');
    expect(current(await runtime.setOption!(info.id, 'agent', ACP_EMPTY_OPTION_VALUE), 'agent')).toBe(ACP_EMPTY_OPTION_VALUE);
    expect(await sent(2)).toEqual(['agent="example"', 'agent=""']);
  }, 30000);

  it('gives AppuBot AI no fast mode among its descriptors, and its models and fast mode keep their rules through setOption', async () => {
    runtime = makeRuntime({ FAKE_CLAUDE: '1' }, [
      { id: APPUBOT_AI_PROVIDER_ID, name: 'AppuBot AI', command: '$node', args: [FAKE], env: { FAKE_CLAUDE: '1', FAKE_LOG_WRITES: '1', CLAUDE_CODE_EXECUTABLE: process.execPath } },
    ]);
    const plain = await runtime.createSession({ providerId: 'fake', cwd: dir });
    expect(descriptor(plain, 'fast')).toEqual({ id: 'fast', label: 'Fast mode', type: 'select', options: [{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' }], currentValue: 'off' });
    expect(plain.modelOptionIds).toEqual(['fast']);

    const credit = await runtime.createSession({ providerId: APPUBOT_AI_PROVIDER_ID, cwd: dir });
    expect(credit.fastAvailable).toBe(false);
    expect(descriptor(credit, 'fast')).toBeUndefined();
    expect(credit.modelOptionIds).toEqual([]);
    expect(credit.models.map((m) => m.id).sort()).toEqual(['claude-sonnet-4-6', 'haiku', 'sonnet']);
    await expect(runtime.setOption!(credit.id, 'fast', 'on')).rejects.toThrow(/no fast mode/);
    await expect(runtime.setOption!(credit.id, 'model', 'opus')).rejects.toThrow(/Sonnet and Haiku only/);
    const haiku = await runtime.setOption!(credit.id, 'model', 'haiku');
    expect(haiku.currentModelId).toBe('haiku');
    // the agent's answer to the write names its fast mode again: it stays out
    expect(descriptor(haiku, 'fast')).toBeUndefined();
    expect(haiku.modelOptionIds).toEqual([]);
    expect(await sent(1)).toEqual(['model="haiku"']);
  }, 30000);

  it('tells GitHub Copilot its model at every start, as its new session may name another than it runs', async () => {
    runtime = makeRuntime({}, [{ id: 'copilot-test', name: 'Copilot', command: '$node', args: [FAKE], env: { FAKE_LOG_WRITES: '1' }, registry: { id: 'github-copilot-cli', version: '1.0.0' } }]);
    // another agent that says it runs the model is taken at its word
    await runtime.createSession({ providerId: 'fake', cwd: dir, modelId: 'fast' });
    expect(await sent(0)).toEqual([]);
    const info = await runtime.createSession({ providerId: 'copilot-test', cwd: dir, modelId: 'fast' });
    expect(await sent(1)).toEqual(['model="fast"']);
    expect(info.currentModelId).toBe('fast');
  }, 30000);

  it("names what each model offers where the agent says so up front, by model", async () => {
    runtime = makeRuntime({ FAKE_INIT_MODELS: '1' });
    const named = await runtime.createSession({ providerId: 'fake', cwd: dir });
    // no reasoning option in the session, so the levels its models advertise have no option to be choices of
    expect(named.modelCapabilities).toBeUndefined();
    expect(named.modelsFromModelSelect).toBeUndefined();
    expect(named.modelEfforts?.['grok-4.6']).toMatchObject({ defaultEffort: 'high' });
  }, 30000);

  it("names each model's own reasoning levels where the agent's model list carries them", async () => {
    runtime = makeRuntime({ FAKE_LISTED_MODELS: '1', FAKE_MODEL_LEVELS: '1' });
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir });
    // the fast model's session has no reasoning option for the levels to be choices of
    expect(info.modelCapabilities).toBeUndefined();
    await runtime.setModel(info.id, 'smart');
    // the smart model's options come a moment after the switch
    await waitFor(() => runtime.getSession(info.id)?.modelCapabilities !== undefined);
    const smart = runtime.getSession(info.id)!;
    expect(smart.modelCapabilities).toEqual({
      fast: [],
      smart: [{ id: 'reasoning_effort', label: 'Reasoning', type: 'select', options: [{ id: 'low', label: 'Low Effort' }, { id: 'high', label: 'High Effort' }], currentValue: 'high', role: 'reasoning' }],
    });
    // its models are the session's own list, not the choices of a model option
    expect(smart.modelsFromModelSelect).toBeUndefined();
    expect(smart.modelOptionIds).toEqual(['reasoning_effort']);
  }, 30000);

  it("reads each model's own options by opening it once, and puts the session back on its model", async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'fake', cwd: dir });
    const learned = new Map<string, string[]>();
    const probed: string[][] = [];
    await runtime.discoverModelOptions!(info.id, {
      onProbed: (result) => {
        probed.push(result.probe.models.map((m) => m.id));
        return ['smart', 'fast', 'unlisted'].filter((model) => !learned.has(model));
      },
      onDiscovered: (configuration) => {
        const reported = acpRegistryCurrentModelOptions(configuration);
        if (reported) learned.set(reported.modelId, reported.options.map((o) => o.id));
      },
    });
    expect([...learned]).toEqual([['smart', ['effort']]]);
    expect(probed).toEqual([['fast', 'smart'], ['fast', 'smart']]);
    expect(await sent(2)).toEqual(['model="smart"', 'model="fast"']);
    expect(runtime.getSession(info.id)).toMatchObject({ currentModelId: 'fast', efforts: [], modelOptionIds: [] });
  }, 30000);

  it('starts Claude Code with the switches a session is given, beside its model catalog; other agents start as they are', async () => {
    runtime = makeRuntime({}, [{ id: 'claude-code@test', name: 'Claude test', command: '$node', args: [FAKE], env: { CLAUDE_CODE_EXECUTABLE: process.execPath } }]);
    const claude = await runtime.createSession({ providerId: 'claude-code@test', cwd: dir, sessionSettings: { alwaysThinkingEnabled: true, ultracode: false } });
    const settings = JSON.parse(await said(claude.id, 'meta')).claudeCode.options.settings;
    expect(settings).toMatchObject({ alwaysThinkingEnabled: true, ultracode: false });
    expect(settings.modelPicker.options.length).toBeGreaterThan(0);
    const other = await runtime.createSession({ providerId: 'fake', cwd: dir, sessionSettings: { alwaysThinkingEnabled: true } });
    expect(JSON.parse(await said(other.id, 'meta'))).toBeNull();
  }, 30000);
});

describe('Kiro against the fake ACP agent', () => {
  let dir: string;
  let runtime: AgentRuntime;
  let logs: string[];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-kiro-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  afterEach(async () => {
    await runtime?.shutdown();
  });

  function makeRuntime(kiro = '1'): AgentRuntime {
    logs = [];
    const rt = createAgentRuntime({
      hooks: { requestPermission: async () => 'allow', onTurnOp: () => undefined, onSessionState: () => undefined, log: (_level, msg) => logs.push(msg) },
    });
    // Kiro as it is added from the ACP registry
    rt.setProviders([{ id: 'kiro-test', name: 'Kiro', command: '$node', args: [FAKE], env: { FAKE_KIRO: kiro, FAKE_LOG_WRITES: '1' }, registry: { id: 'kiro', version: '3.8.0' } }]);
    return rt;
  }
  const writes = (): string[] => logs.flatMap((l) => l.match(/fake: set_config (.*)$/)?.[1] ?? []);
  const sent = async (count: number): Promise<string[]> => {
    await waitFor(() => writes().length >= count);
    await new Promise((r) => setTimeout(r, 60));
    return writes();
  };
  const session = (id: string): SessionInfo => runtime.getSession(id)!;

  it("writes Kiro's model before Kiro advertises one, and the session's effort once Kiro has advertised that model", async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'kiro-test', cwd: dir, modelId: 'claude-opus-5.5', effortId: 'high' });
    expect(await sent(2)).toEqual(['model="claude-opus-5.5"', 'effortLevel="high"']);
    expect(info).toMatchObject({ currentModelId: 'claude-opus-5.5', currentEffortId: 'high', modelsFromModelSelect: true, modelOptionIds: ['effortLevel'] });
    expect(info.models.map((m) => m.id)).toEqual(['auto', 'claude-opus-5.5', 'claude-opus-4.6', 'claude-sonnet-4.5']);
    expect(info.efforts.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  }, 30000);

  it("sets the session's effort again after a model switch, and none on a model without levels", async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'kiro-test', cwd: dir, modelId: 'claude-opus-5.5', effortId: 'high' });
    // a model without effort drops the option; no effort write
    await runtime.setModel(info.id, 'claude-sonnet-4.5');
    expect(await sent(3)).toEqual(['model="claude-opus-5.5"', 'effortLevel="high"', 'model="claude-sonnet-4.5"']);
    expect(session(info.id)).toMatchObject({ currentModelId: 'claude-sonnet-4.5', efforts: [], modelOptionIds: [] });
    // back on an effort model, Kiro starts at its default again
    const back = await runtime.setModel(info.id, 'claude-opus-5.5');
    expect((await sent(5)).slice(3)).toEqual(['model="claude-opus-5.5"', 'effortLevel="high"']);
    expect(back).toMatchObject({ currentModelId: 'claude-opus-5.5', currentEffortId: 'high' });
  }, 30000);

  it('never sends an effort level the model does not offer', async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'kiro-test', cwd: dir, modelId: 'claude-opus-4.6', effortId: 'xhigh' });
    expect(await sent(1)).toEqual(['model="claude-opus-4.6"']);
    // the model's own level stands
    expect(info).toMatchObject({ currentModelId: 'claude-opus-4.6', currentEffortId: 'high' });
    expect(info.efforts.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'max']);
  }, 30000);

  it("sends a model Kiro does not list, and fails with Kiro's own message", async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'kiro-test', cwd: dir, modelId: 'claude-opus-9' });
    // Kiro takes the write and fails the prompt
    expect(await sent(1)).toEqual(['model="claude-opus-9"']);
    expect(info.currentModelId).toBe('claude-opus-9');
    await expect(runtime.prompt(info.id, [{ type: 'text', text: 'hello' }])).rejects.toThrow(/'claude-opus-9' is not available/);
  }, 30000);

  it("switches back to Kiro's default model after a named one, and sends a model Kiro does not list", async () => {
    runtime = makeRuntime();
    const info = await runtime.createSession({ providerId: 'kiro-test', cwd: dir });
    await waitFor(() => session(info.id).models.length > 0);
    expect(session(info.id).currentModelId).toBe('auto');
    // The session already runs `auto`, so its default sends no write.
    await runtime.setModel(info.id, 'default');
    expect(await sent(0)).toEqual([]);
    await runtime.setModel(info.id, 'claude-sonnet-4.5');
    // Kiro names the model it was put on a moment after the write
    await waitFor(() => session(info.id).modelsFromModelSelect === true && session(info.id).currentModelId === 'claude-sonnet-4.5');
    // "Kiro default" is Kiro's `auto`, so the session leaves the named model.
    expect((await runtime.setModel(info.id, 'default')).currentModelId).toBe('auto');
    await runtime.setModel(info.id, 'claude-retired');
    expect(await sent(3)).toEqual(['model="claude-sonnet-4.5"', 'model="auto"', 'model="claude-retired"']);
  }, 30000);

  it("keeps what Kiro advertised while a write was on its way over the write's own answer", async () => {
    // the answer to a model write names no model; here the advert is handled before that answer is
    runtime = makeRuntime('early');
    const info = await runtime.createSession({ providerId: 'kiro-test', cwd: dir, modelId: 'claude-opus-5.5', effortId: 'high' });
    expect(await sent(2)).toEqual(['model="claude-opus-5.5"', 'effortLevel="high"']);
    const switched = await runtime.setModel(info.id, 'claude-opus-4.6');
    expect(switched).toMatchObject({ currentModelId: 'claude-opus-4.6', currentEffortId: 'high', modelsFromModelSelect: true, modelOptionIds: ['effortLevel'] });
    expect(switched.efforts.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'max']);
  }, 30000);
});
