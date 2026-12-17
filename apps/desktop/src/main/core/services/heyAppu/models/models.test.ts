import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPUBOT_AI_DEFAULT_MODEL, APPUBOT_AI_PROVIDER_ID, HEY_APPU_SETTINGS_DEFAULTS, heyAppuCompany, type HeyAppuAnswer, type HeyAppuCloudToken, type HeyAppuPlanRequest, type HeyAppuSettings } from '@appubot/protocol';
import type { CloudLane } from '../cloudLane';
import { readAnswers } from '../decider';
import { DecisionUnavailable, MalformedDecision, PlannerError, type Decider, type PlanDelta, type PlannerModel } from '../contracts';
import { AnthropicKeyPlanner } from './anthropicKey';
import { claudeApiModel, claudeSlow, coordinateSpaceOf, modelLabel, openCodeModel } from './catalog';
import { AgentSessionPlanner, agentMessage, type AgentTurn, type AgentTurns } from './agentSession';
import { ClaudeCliPlanner, claudeCliArgs } from './claudeCli';
import { CodexAppServerPlanner, LINES_TOOL, toolLines } from './codexAppServer';
import { FallbackPlanner, HeyAppuModels, chainDecider, fastCheckFor, pickSupport, plannerFor, type AgentState, type ModelDeps } from './index';
import { OpenAiCompatiblePlanner, isLocalUrl } from './openaiCompatible';
import { decisionsQuestion, openaiDecisionsDecider } from './openaiDecisions';
import { plannerDecider } from './plannerDecider';
import { IDLE_EXIT_MS, IdleTimer, type ProgramCli } from './process';

const request: HeyAppuPlanRequest = { system: 'sys', text: 'open a new tab', images: [{ mime: 'image/jpeg', data: 'AAAA' }], maxTokens: 300 };
const never = new AbortController().signal;

async function collect(it: AsyncIterable<string | PlanDelta>): Promise<(string | PlanDelta)[]> {
  const out: (string | PlanDelta)[] = [];
  for await (const p of it) out.push(p);
  return out;
}
const text = (pieces: (string | PlanDelta)[]) => pieces.map((p) => (typeof p === 'string' ? p : p.text)).join('');

/** a fetch answering with a server-sent event stream, recording what it was asked */
function sseFetch(events: string[], init: { status?: number } = {}) {
  const calls: { url: string; body: Record<string, unknown> | undefined; headers: Record<string, string> }[] = [];
  const f = vi.fn(async (url: string | URL | Request, req?: RequestInit) => {
    calls.push({ url: String(url), body: req?.body ? JSON.parse(String(req.body)) as Record<string, unknown> : undefined, headers: (req?.headers ?? {}) as Record<string, string> });
    const body = events.map((e) => `data: ${e}\n\n`).join('');
    return new Response(body, { status: init.status ?? 200, headers: { 'content-type': 'text/event-stream' } });
  });
  return { f: f as unknown as typeof fetch, calls };
}

/** a planner that answers with the given pieces, or fails before writing */
function fakePlanner(id: string, behaviour: string[] | PlannerError, company = 'Anthropic'): PlannerModel & { closed: boolean } {
  return {
    id, label: id, company, space: 'pixels', closed: false,
    warm: async () => undefined,
    async *plan() { if (behaviour instanceof PlannerError) throw behaviour; for (const p of behaviour) yield p; },
    close() { this.closed = true; },
  };
}

describe('catalog', () => {
  it('maps the ids the picker saves to API model ids', () => {
    expect(claudeApiModel(undefined)).toBe(APPUBOT_AI_DEFAULT_MODEL);
    expect(claudeApiModel('haiku')).toBe('claude-haiku-5-5');
    expect(claudeApiModel('sonnet')).toBe('claude-sonnet-5-5');
    expect(claudeApiModel('default')).toBe(APPUBOT_AI_DEFAULT_MODEL);
    expect(claudeApiModel('claude-opus-5-5[1m]')).toBe('claude-opus-5-5');
    expect(claudeApiModel('us.anthropic.claude-haiku-5-5')).toBe('claude-haiku-5-5');
    expect(claudeApiModel(' Claude-Haiku-5-5 ')).toBe('claude-haiku-5-5');
    expect(openCodeModel('openrouter/google/gemini-3.1-flash-lite')).toEqual({ provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' });
    expect(openCodeModel('ollama/qwen3')).toEqual({ provider: 'ollama', model: 'qwen3' });
    expect(openCodeModel('nothing')).toBeUndefined();
    expect(openCodeModel('trailing/')).toBeUndefined();
  });

  it('labels models and knows which write on a 0–1000 grid', () => {
    expect(modelLabel('claude-haiku-5-5')).toBe('Haiku 5.5');
    expect(modelLabel('google/gemini-3.1-flash-lite')).toBe('gemini-3.1-flash-lite');
    expect(coordinateSpaceOf('google/gemini-3.1-flash-lite')).toBe('grid1000');
    expect(coordinateSpaceOf('gpt-5.5-mini')).toBe('pixels');
  });
});

describe('slow-model tagging', () => {
  it('marks every Claude model but Haiku Slow', () => {
    expect(claudeSlow('claude-haiku-5-5')).toBe(false);
    expect(claudeSlow('claude-sonnet-5-5')).toBe(true);
    expect(claudeSlow('claude-opus-5-5')).toBe(true);
  });

  it('tags picker rows fast or Slow, and greys out only what can’t serve', () => {
    expect(pickSupport(APPUBOT_AI_PROVIDER_ID)).toEqual({ planner: 'fast', fastCheck: 'fast' });
    expect(pickSupport(APPUBOT_AI_PROVIDER_ID, 'sonnet')).toEqual({ planner: 'slow', fastCheck: 'slow' });
    expect(pickSupport(APPUBOT_AI_PROVIDER_ID, 'opus')).toEqual({ planner: 'none', fastCheck: 'none' });
    expect(pickSupport('claude-code', 'haiku', ['ANTHROPIC_API_KEY'])).toEqual({ planner: 'fast', fastCheck: 'fast' });
    expect(pickSupport('claude-code', 'haiku')).toEqual({ planner: 'slow', fastCheck: 'slow' });
    expect(pickSupport('codex', 'gpt-5.5')).toEqual({ planner: 'slow', fastCheck: 'slow' });
    expect(pickSupport('grok')).toEqual({ planner: 'slow', fastCheck: 'slow' });
    expect(pickSupport('opencode', 'opencode/big-pickle')).toEqual({ planner: 'slow', fastCheck: 'slow' });
    expect(pickSupport('cursor')).toEqual({ planner: 'slow', fastCheck: 'slow' });
  });

  it('marks planners Slow as they are made', () => {
    expect(new AnthropicKeyPlanner({ apiKey: 'k' }).slow).toBe(false);
    expect(new AnthropicKeyPlanner({ apiKey: 'k', model: 'sonnet' }).slow).toBe(true);
    expect(new OpenAiCompatiblePlanner({ provider: 'ollama', company: 'This computer', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3' }).slow).toBe(true);
    expect(new OpenAiCompatiblePlanner({ provider: 'openai', company: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.5-mini' }).slow).toBe(false);
    expect(new CodexAppServerPlanner({ cli: async () => undefined, cwd: tmpdir() }).slow).toBe(true);
    expect(isLocalUrl('http://localhost:1234/v1')).toBe(true);
    expect(isLocalUrl('http://studio.local:1234')).toBe(true);
    expect(isLocalUrl('https://openrouter.ai/api/v1')).toBe(false);
  });
});

describe('the Anthropic key planner', () => {
  const events = [
    JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 900, cache_read_input_tokens: 40 } } }),
    JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'press cmd+t\n' } }),
    JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'done "ok"\n' } }),
    JSON.stringify({ type: 'message_delta', usage: { output_tokens: 12 } }),
    JSON.stringify({ type: 'message_stop' }),
  ];

  it('streams the text with thinking off and no temperature, and counts usage', async () => {
    const { f, calls } = sseFetch(events);
    const p = new AnthropicKeyPlanner({ apiKey: 'sk-ant-secret', fetch: f });
    expect(text(await collect(p.plan(request, never)))).toBe('press cmd+t\ndone "ok"\n');
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0]!.headers['x-api-key']).toBe('sk-ant-secret');
    expect(calls[0]!.body).toMatchObject({ model: 'claude-haiku-5-5', stream: true, thinking: { type: 'disabled' } });
    expect(calls[0]!.body).not.toHaveProperty('temperature');
    expect(p.usage()).toEqual({ input: 900, output: 12, cacheRead: 40 });
  });

  it('turns refusals into codes the fallback reads, without the key', async () => {
    for (const [status, code] of [[401, 'auth'], [429, 'limit'], [529, 'limit'], [500, 'unavailable'], [400, 'refused']] as const) {
      const p = new AnthropicKeyPlanner({ apiKey: 'sk-ant-secret', fetch: sseFetch([], { status }).f });
      const e = await collect(p.plan(request, never)).catch((x: unknown) => x) as PlannerError;
      expect(e).toBeInstanceOf(PlannerError);
      expect(e.code).toBe(code);
      expect(e.message).not.toContain('sk-ant-secret');
    }
  });

  it('fails a reply that ends before its stop', async () => {
    const p = new AnthropicKeyPlanner({ apiKey: 'k', fetch: sseFetch(events.slice(0, 2)).f });
    await expect(collect(p.plan(request, never))).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('the OpenAI-compatible planner', () => {
  it('sends one turn with the frame as a data URL and streams the text', async () => {
    const { f, calls } = sseFetch([
      JSON.stringify({ choices: [{ delta: { content: 'click 4 5' } }] }),
      JSON.stringify({ choices: [{ delta: { content: '\n' }, finish_reason: 'stop' }] }),
      JSON.stringify({ choices: [], usage: { prompt_tokens: 700, completion_tokens: 6 } }),
      '[DONE]',
    ]);
    const p = new OpenAiCompatiblePlanner({ provider: 'openai', company: 'OpenAI', baseUrl: 'https://api.openai.com/v1/', model: 'gpt-5.5-mini', apiKey: 'sk-x', completionTokens: true, fetch: f });
    expect(text(await collect(p.plan(request, never)))).toBe('click 4 5\n');
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[0]!.headers.authorization).toBe('Bearer sk-x');
    expect(calls[0]!.body).toMatchObject({ model: 'gpt-5.5-mini', stream: true, max_completion_tokens: 300 });
    const user = (calls[0]!.body!.messages as { content: { type: string; image_url?: { url: string } }[] }[])[1]!;
    expect(user.content[0]!.image_url!.url).toBe('data:image/jpeg;base64,AAAA');
    expect(p.usage()).toEqual({ input: 700, output: 6 });
  });

  it('sends no key to a server that has none, and reads a 401 as auth', async () => {
    const { f, calls } = sseFetch([], { status: 401 });
    const p = new OpenAiCompatiblePlanner({ provider: 'lmstudio', company: 'This computer', baseUrl: 'http://127.0.0.1:1234/v1', model: 'm', fetch: f });
    await expect(collect(p.plan(request, never))).rejects.toMatchObject({ code: 'auth' });
    expect(calls[0]!.headers).not.toHaveProperty('authorization');
    expect(calls[0]!.body).toHaveProperty('max_tokens', 300);
  });
});

describe('OpenAI Decisions fast checks', () => {
  it('asks each question as the API takes it and hands the answers to the strict read', async () => {
    expect(decisionsQuestion({ name: 'stepDone' })).toMatchObject({ name: 'stepDone', type: 'predicate' });
    expect(decisionsQuestion({ name: 'target', options: ['#1 a', '#2 b'] })).toMatchObject({ type: 'choice', choices: [{ value: '#1 a' }, { value: '#2 b' }] });
    expect((decisionsQuestion({ name: 'risk' }).levels as unknown[]).length).toBe(5);
    let sent: Record<string, unknown> = {};
    const f = (async (_u: string, init: RequestInit) => { sent = JSON.parse(String(init.body)) as Record<string, unknown>; return Response.json({ answers: [{ name: 'stepDone', type: 'predicate', probability: 0.9 }, { name: 'risk', type: 'choice', choice: 'x' }] }); }) as unknown as typeof fetch;
    const answers = await openaiDecisionsDecider({ apiKey: 'sk', fetch: f }).decide([{ name: 'stepDone' }, { name: 'risk' }], { text: 'did the tab open?' }, never);
    expect(sent.model).toBe('gpt-6-luna');
    expect(answers).toEqual([expect.objectContaining({ name: 'stepDone', probability: 0.9, backend: 'openai-decisions' })]);
  });

  it('is unavailable on a refusal and malformed without answers', async () => {
    const down = (async () => new Response('no', { status: 503 })) as unknown as typeof fetch;
    await expect(openaiDecisionsDecider({ apiKey: 'sk', fetch: down }).decide([{ name: 'stepDone' }], { text: '' }, never)).rejects.toBeInstanceOf(DecisionUnavailable);
    const odd = (async () => Response.json({ nope: 1 })) as unknown as typeof fetch;
    await expect(openaiDecisionsDecider({ apiKey: 'sk', fetch: odd }).decide([{ name: 'stepDone' }], { text: '' }, never)).rejects.toBeInstanceOf(MalformedDecision);
  });
});

describe('fallback order', () => {
  it('gives way to the next model when one fails before writing', async () => {
    const heard: string[] = [];
    const a = fakePlanner('a', new PlannerError('limit', 'busy'));
    const b = fakePlanner('b', new PlannerError('unavailable', 'down'));
    const c = fakePlanner('c', ['press cmd+t\n']);
    const chain = new FallbackPlanner([a, b, c], (to, from, e) => heard.push(`${from.id}>${to.id}:${e.code}`));
    expect(text(await collect(chain.plan(request, never)))).toBe('press cmd+t\n');
    expect(heard).toEqual(['a>b:limit', 'b>c:unavailable']);
    expect(chain.active.id).toBe('c');
    chain.close();
    expect([a.closed, b.closed, c.closed]).toEqual([true, true, true]);
  });

  it('keeps a turn on the model that started writing, and stops on a refusal', async () => {
    const half: PlannerModel = { ...fakePlanner('half', []), async *plan() { yield 'click 1 2\n'; throw new PlannerError('unavailable', 'cut'); } };
    await expect(collect(new FallbackPlanner([half, fakePlanner('b', ['x'])]).plan(request, never))).rejects.toMatchObject({ code: 'unavailable' });
    await expect(collect(new FallbackPlanner([fakePlanner('a', new PlannerError('refused', 'no')), fakePlanner('b', ['x'])]).plan(request, never))).rejects.toMatchObject({ code: 'refused' });
    expect(() => new FallbackPlanner([])).toThrow(PlannerError);
  });

  it('asks fast checks of each backend in turn, but a malformed answer stops there', async () => {
    const down: Decider = { name: 'down', decide: async () => { throw new DecisionUnavailable('down'); } };
    const odd: Decider = { name: 'odd', decide: async () => { throw new MalformedDecision('odd'); } };
    const up: Decider = { name: 'up', decide: async () => [{ name: 'stepDone', probability: 1 } as HeyAppuAnswer] };
    expect(await chainDecider([down, up]).decide([{ name: 'stepDone' }], { text: '' }, never)).toHaveLength(1);
    await expect(chainDecider([odd, up]).decide([{ name: 'stepDone' }], { text: '' }, never)).rejects.toBeInstanceOf(MalformedDecision);
    await expect(chainDecider([]).decide([{ name: 'stepDone' }], { text: '' }, never)).rejects.toBeInstanceOf(DecisionUnavailable);
  });
});

/** the resolver's world: agents, their keys, AppuBot AI's lane */
function world(o: { settings?: Partial<HeyAppuSettings>; agents?: AgentState[]; env?: Record<string, Record<string, string>>; lane?: 'ready' | 'unpaid' | 'none'; check?: () => Promise<HeyAppuAnswer[]>; offlineRisk?: number; codexCli?: boolean; botsDefault?: { providerId: string; modelId?: string } }): ModelDeps {
  const settings: HeyAppuSettings = { ...HEY_APPU_SETTINGS_DEFAULTS, consent: [{ company: 'Anthropic', at: 1 }], ...o.settings };
  const token: HeyAppuCloudToken = { token: 'ha_x', expiresAt: Date.now() + 3_600_000, ready: o.lane !== 'unpaid' } as HeyAppuCloudToken;
  const lane = o.lane === 'none' ? null : {
    token: async () => token, warm: async () => undefined, usage: () => undefined,
    plan: async function* () { yield ''; },
    check: async () => ({ answers: o.check ? await o.check() : [] }),
  } as unknown as CloudLane;
  return {
    settings: () => settings,
    agents: () => o.agents ?? [],
    secretEnv: (id) => o.env?.[id],
    inCatalog: (_id, model) => model !== 'gone-model',
    lane,
    workDir: join(tmpdir(), 'appu-models-test'),
    ...(o.codexCli ? { codexCli: async () => ({ command: 'codex', args: [], env: {} }) } : {}),
    claudeCli: async () => ({ command: 'claude', args: [], env: {} }),
    agentTurns: fakeAgent(['click 1 2\n']).open,
    ...(o.botsDefault ? { botsDefault: () => o.botsDefault } : {}),
    offlineRisk: () => o.offlineRisk,
  };
}

/** an agent's sessions: each turn answers with the pieces (or fails), and records what it was sent */
function fakeAgent(pieces: string[] | Error, opts: { images?: boolean; stopReason?: string; opening?: Error } = {}) {
  const opened: { providerId: string; modelId?: string; sent: unknown[][]; closed: boolean }[] = [];
  const open: AgentTurns = async (providerId, modelId) => {
    if (opts.opening) throw opts.opening;
    const rec = { providerId, ...(modelId ? { modelId } : {}), sent: [] as unknown[][], closed: false };
    opened.push(rec);
    const turn: AgentTurn = {
      images: opts.images ?? false,
      async ask(blocks, onText) {
        rec.sent.push(blocks);
        if (pieces instanceof Error) throw pieces;
        for (const p of pieces) onText(p);
        return { stopReason: opts.stopReason ?? 'end_turn', usage: { input: 10, output: 2 } };
      },
      close() { rec.closed = true; },
    };
    return turn;
  };
  return { open, opened };
}
const agent = (id: string, more: Partial<AgentState> = {}): AgentState => ({ id, installed: true, enabled: true, ...more });

describe('resolving the pick', () => {
  it('runs Automatic on AppuBot AI, with the Anthropic key behind it', async () => {
    const r = await new HeyAppuModels(world({ agents: [agent('claude-code')], env: { 'claude-code': { ANTHROPIC_API_KEY: 'k' } } })).resolve();
    expect(r.planners.map((p) => p.id)).toEqual([`appubot-ai:${APPUBOT_AI_DEFAULT_MODEL}`, `anthropic-key:${APPUBOT_AI_DEFAULT_MODEL}`]);
    expect(r.fallback).toBeUndefined();
    expect(r.needsConsent).toEqual([]);
  });

  it('falls to the person’s key when the plan can’t pay, and to nothing (never a demo) when there is none', async () => {
    const r = await new HeyAppuModels(world({ lane: 'unpaid', agents: [agent('claude-code')], env: { 'claude-code': { ANTHROPIC_API_KEY: 'k' } } })).resolve();
    expect(r.planners.map((p) => p.id)).toEqual([`anthropic-key:${APPUBOT_AI_DEFAULT_MODEL}`]);
    const none = await new HeyAppuModels(world({ lane: 'none' })).resolve();
    expect(none.planners).toEqual([]);
    expect(none.fallback).toBeUndefined();
  });

  it('plans Automatic on a signed-in ChatGPT plan, even with Codex switched off for the bots', async () => {
    const consent = [{ company: 'OpenAI', at: 1 }];
    const off = await new HeyAppuModels(world({ settings: { consent }, lane: 'none', agents: [agent('codex', { enabled: false })], codexCli: true })).resolve();
    expect(off.planners.map((p) => p.id)).toEqual(['chatgpt:default']);
    for (const p of off.planners) p.close();
    const out = await new HeyAppuModels(world({ settings: { consent }, lane: 'none', agents: [agent('codex', { enabled: false, auth: { state: 'logged_out' } })], codexCli: true })).resolve();
    expect(out.planners).toEqual([]);
  });

  it('puts the person’s pick first, then AppuBot AI, then their key', async () => {
    const r = await new HeyAppuModels(world({
      settings: { planner: { providerId: 'opencode', modelId: 'openrouter/google/gemini-3.1-flash-lite' }, consent: [{ company: 'Anthropic', at: 1 }, { company: 'OpenRouter', at: 1 }] },
      agents: [agent('opencode'), agent('claude-code')], env: { opencode: { OPENROUTER_API_KEY: 'or' }, 'claude-code': { ANTHROPIC_API_KEY: 'k' } },
    })).resolve();
    expect(r.planners.map((p) => p.id)).toEqual(['openrouter:google/gemini-3.1-flash-lite', `appubot-ai:${APPUBOT_AI_DEFAULT_MODEL}`, `anthropic-key:${APPUBOT_AI_DEFAULT_MODEL}`]);
    expect(r.planners[0]!.space).toBe('grid1000');
    expect(r.fallback).toBeUndefined();
  });

  it('falls back for the run when the pick fails the check, and says so', async () => {
    for (const [planner, agents, problem] of [
      [{ providerId: 'codex', modelId: 'gpt-5.5' }, [], 'not-installed'],
      [{ providerId: 'codex', modelId: 'gpt-5.5' }, [agent('codex', { enabled: false })], 'not-installed'],
      [{ providerId: 'codex', modelId: 'gone-model' }, [agent('codex')], 'not-in-catalog'],
      [{ providerId: 'codex', modelId: 'gpt-5.5' }, [agent('codex', { auth: { state: 'logged_out' } })], 'signed-out'],
      [{ providerId: 'cursor' }, [agent('cursor', { auth: { state: 'logged_out' } })], 'signed-out'],
      [{ providerId: 'claude-code', modelId: 'sonnet' }, [agent('claude-code', { authStatus: 'needs_auth' })], 'signed-out'],
    ] as const) {
      const r = await new HeyAppuModels(world({ settings: { planner }, agents: [...agents], codexCli: true })).resolve();
      expect(r.pickProblem).toBe(problem);
      expect(r.planners.map((p) => p.id)).toEqual([`appubot-ai:${APPUBOT_AI_DEFAULT_MODEL}`]);
      expect(r.fallback).toBe('Haiku 5.5');
    }
  });

  it('plans on the ChatGPT plan through Codex when signed in', async () => {
    const r = await new HeyAppuModels(world({ settings: { planner: { providerId: 'codex', modelId: 'gpt-5.5' }, consent: [{ company: 'Anthropic', at: 1 }, { company: 'OpenAI', at: 1 }] }, agents: [agent('codex')], codexCli: true })).resolve();
    expect(r.planners[0]!.id).toBe('chatgpt:gpt-5.5');
    expect(r.planners[0]!.slow).toBe(true);
    for (const p of r.planners) p.close();
  });

  it('plans on the Claude subscription through Claude Code when there is no key', async () => {
    const got = await plannerFor({ providerId: 'claude-code', modelId: 'sonnet' }, world({ agents: [agent('claude-code')] }));
    expect('model' in got && [got.model.id, got.model.company, got.model.slow]).toEqual(['claude-cli:claude-sonnet-5-5', 'Anthropic', true]);
    const keyed = await plannerFor({ providerId: 'claude-code', modelId: 'haiku' }, world({ agents: [agent('claude-code')], env: { 'claude-code': { ANTHROPIC_API_KEY: 'k' } } }));
    expect('model' in keyed && keyed.model.id).toBe('anthropic-key:claude-haiku-5-5');
  });

  it('plans on any other agent the person has through its own session, Slow', async () => {
    for (const [providerId, modelId, company] of [['grok', undefined, 'xAI'], ['opencode', 'opencode/big-pickle', 'OpenCode'], ['opencode', 'openrouter/x/y', 'OpenRouter'], ['cursor', undefined, 'Cursor']] as const) {
      const got = await plannerFor({ providerId, ...(modelId ? { modelId } : {}) }, world({ agents: [agent(providerId, { name: 'The agent' })] }));
      expect('model' in got && [got.model.id, got.model.label, got.model.company, got.model.slow]).toEqual([`agent:${providerId}${modelId ? `:${modelId}` : ''}`, 'The agent', company, true]);
    }
  });

  it('plans Automatic on what the person already has when nothing fast is there: the bots’ default first, then the agents signed in', async () => {
    const consent = ['Anthropic', 'OpenAI', 'xAI', 'OpenCode'].map((company) => ({ company, at: 1 }));
    const agents = [agent('opencode'), agent('grok'), agent('claude-code'), agent('cursor', { auth: { state: 'logged_out' } }), agent('copilot', { enabled: false })];
    const r = await new HeyAppuModels(world({ settings: { consent }, lane: 'none', agents, botsDefault: { providerId: 'claude-code', modelId: 'sonnet' } })).resolve();
    expect(r.planners.map((p) => [p.id, p.slow])).toEqual([['claude-cli:claude-sonnet-5-5', true], ['agent:grok', true], ['agent:opencode', true]]);
    expect(r.fallback).toBeUndefined();
    // with nothing fast to check with, the same agent answers the checks, so a run can be confirmed done
    expect(r.decider.name).toBe('agent:claude-cli:claude-sonnet-5-5');
    const picked = await new HeyAppuModels(world({ settings: { consent, planner: { providerId: 'grok' } }, lane: 'none', agents })).resolve();
    expect(picked.decider.name).toBe('agent:agent:grok');
    const grokFirst = await new HeyAppuModels(world({ settings: { consent }, lane: 'none', agents, botsDefault: { providerId: 'grok', modelId: 'grok-5' } })).resolve();
    expect(grokFirst.planners.map((p) => p.id)).toEqual(['agent:grok:grok-5', 'claude-cli:haiku', 'agent:opencode']);
    // the spares after the first are used only where the person already agreed: never asked about
    const onlyAnthropic = await new HeyAppuModels(world({ settings: { consent: [{ company: 'Anthropic', at: 1 }] }, lane: 'none', agents, botsDefault: { providerId: 'claude-code', modelId: 'sonnet' } })).resolve();
    expect(onlyAnthropic.planners.map((p) => p.id)).toEqual(['claude-cli:claude-sonnet-5-5']);
    expect(onlyAnthropic.needsConsent).toEqual([]);
    const firstAsks = await new HeyAppuModels(world({ settings: { consent: [] }, lane: 'none', agents: [agent('opencode')] })).resolve();
    expect(firstAsks.needsConsent).toEqual(['OpenCode']);
    // a fast option still comes first, alone
    const keyed = await new HeyAppuModels(world({ settings: { consent }, lane: 'unpaid', agents, env: { 'claude-code': { ANTHROPIC_API_KEY: 'k' } }, botsDefault: { providerId: 'grok' } })).resolve();
    expect(keyed.planners.map((p) => p.id)).toEqual([`anthropic-key:${APPUBOT_AI_DEFAULT_MODEL}`]);
    // nothing signed in: nothing plans, and the island asks for a sign-in
    const none = await new HeyAppuModels(world({ settings: { consent }, lane: 'none', agents: [agent('claude-code', { auth: { state: 'logged_out' } }), agent('grok', { authStatus: 'needs_auth' })], botsDefault: { providerId: 'claude-code' } })).resolve();
    expect(none.planners).toEqual([]);
  });

  it('asks the fast checks of a picked agent, Slow, and never risk', async () => {
    const r = await new HeyAppuModels(world({ settings: { fastCheck: { providerId: 'grok' }, consent: [{ company: 'Anthropic', at: 1 }, { company: 'xAI', at: 1 }] }, lane: 'none', agents: [agent('grok')] })).resolve();
    expect(r.decider.name).toBe('agent:agent:grok');
    const check = await fastCheckFor({ providerId: 'grok' }, world({ agents: [agent('grok')] }));
    expect('slow' in check && check.slow).toBe(true);
  });

  it('leaves out a company the person hasn’t agreed to, and names it', async () => {
    const r = await new HeyAppuModels(world({ settings: { consent: [] }, agents: [agent('claude-code')], env: { 'claude-code': { ANTHROPIC_API_KEY: 'k' } } })).resolve();
    expect(r.planners).toEqual([]);
    expect(r.needsConsent).toEqual(['Anthropic']);
    expect(r.decider.name).toBe('offline');
    const local = await new HeyAppuModels(world({ settings: { consent: [], planner: { providerId: 'opencode', modelId: 'ollama/qwen3' } }, agents: [agent('opencode')], lane: 'none' })).resolve();
    expect(local.planners.map((p) => [p.id, p.company])).toEqual([['agent:opencode:ollama/qwen3', 'This computer']]);
    const withServer = await new HeyAppuModels({ ...world({ settings: { consent: [], planner: { providerId: 'opencode', modelId: 'ollama/qwen3' } }, agents: [agent('opencode')], lane: 'none' }), endpoint: () => ({ baseUrl: 'http://127.0.0.1:11434/v1' }) }).resolve();
    expect(withServer.planners.map((p) => [p.id, p.company, p.slow])).toEqual([['ollama:qwen3', 'This computer', true]]);
  });
});

describe('consent', () => {
  it('names the same company for a pick as the planner and fast check it makes', async () => {
    const deps = world({
      agents: [agent('claude-code'), agent('codex'), agent('grok'), agent('opencode')],
      env: { 'claude-code': { ANTHROPIC_API_KEY: 'k' }, codex: { OPENAI_API_KEY: 'o' }, grok: { XAI_API_KEY: 'x' }, opencode: { OPENROUTER_API_KEY: 'r', GROQ_API_KEY: 'g', GEMINI_API_KEY: 'm' } },
    });
    const picks = [
      { providerId: APPUBOT_AI_PROVIDER_ID }, { providerId: 'claude-code', modelId: 'haiku' }, { providerId: 'codex', modelId: 'gpt-5.5' }, { providerId: 'grok', modelId: 'grok-5-fast' },
      { providerId: 'opencode', modelId: 'openrouter/google/gemini-3.1-flash-lite' }, { providerId: 'opencode', modelId: 'groq/llama-5' }, { providerId: 'opencode', modelId: 'google/gemini-3.1-flash' },
    ];
    for (const pick of picks) {
      const got = await plannerFor(pick, deps);
      expect('model' in got && got.model.company).toBe(heyAppuCompany(pick.providerId, pick.modelId));
      const check = await fastCheckFor(pick, deps);
      if ('company' in check) expect(check.company).toBe(heyAppuCompany(pick.providerId, pick.modelId));
    }
  });
});

describe('a failed model never widens what the gate allows', () => {
  const ask = async (deps: ModelDeps) => readAnswers(await (await new HeyAppuModels(deps).resolve()).decider.decide([{ name: 'risk' }, { name: 'stepDone' }], { text: 'click Send' }, never));

  it('asks when the fast check is down and the offline rules can’t tell', async () => {
    const r = await ask(world({ check: async () => { throw new DecisionUnavailable('down'); } }));
    expect(r.risk().ask).toBe(true);
    expect(r.done()).toBe(false);
  });

  it('asks when the fast check answers nonsense', async () => {
    const r = await ask(world({ check: async () => [{ name: 'risk', score: 9, levels: 5 } as HeyAppuAnswer, { name: 'stepDone', probability: 1.4 } as HeyAppuAnswer] }));
    expect(r.risk().ask).toBe(true);
    expect(r.done()).toBe(false);
  });

  it('keeps the offline rules’ risk when the model says it’s safe', async () => {
    const r = await ask(world({ offlineRisk: 0.95, check: async () => [{ name: 'risk', score: 0, levels: 5 } as HeyAppuAnswer, { name: 'stepDone', probability: 0.99 } as HeyAppuAnswer] }));
    expect(r.risk().ask).toBe(true);
    expect(r.done()).toBe(true);
  });

  it('asks with no model at all', async () => {
    const r = await ask(world({ lane: 'none' }));
    expect(r.risk().ask).toBe(true);
  });
});

/** a fake Codex app-server: answers the handshake and plays a turn's messages */
function fakeCodex(turn: (threadId: string, send: (m: object) => void) => void, opts: { signedIn?: boolean } = {}) {
  const spawned: { args: string[]; child: ChildProcess; got: Record<string, unknown>[] }[] = [];
  const spawn = (_cli: ProgramCli, args: string[]) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: false, pid: undefined }) as unknown as ChildProcess;
    const got: Record<string, unknown>[] = [];
    spawned.push({ args, child, got });
    const send = (m: object) => (child.stdout as PassThrough).write(`${JSON.stringify(m)}\n`);
    let buf = '';
    child.stdin!.on('data', (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, i)) as { id?: number; method?: string; params?: Record<string, unknown> };
        buf = buf.slice(i + 1);
        got.push(m);
        if (m.method === 'initialize') send({ id: m.id, result: {} });
        else if (m.method === 'account/read') send({ id: m.id, result: opts.signedIn === false ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt' } } });
        else if (m.method === 'thread/start') send({ id: m.id, result: { thread: { id: 'th1' } } });
        else if (m.method === 'turn/start') { send({ id: m.id, result: { turn: { id: 'tu1' } } }); turn('th1', send); }
        else if (m.method === 'turn/interrupt') send({ id: m.id, result: {} });
      }
    });
    return child;
  };
  return { spawn, spawned };
}

describe('the ChatGPT plan through Codex', () => {
  afterEach(() => vi.useRealTimers());
  const cli = async (): Promise<ProgramCli> => ({ command: 'codex', args: [], env: {} });
  const cwd = join(tmpdir(), 'appu-codex-test');

  it('starts warm on the talk key, locked down, and hands lines out once each with their place', async () => {
    const codex = fakeCodex((threadId, send) => {
      const call = { id: 900, method: 'item/tool/call', params: { threadId, turnId: 'tu1', callId: 'c1', tool: LINES_TOOL, arguments: { lines: ['click 4 5', 'type "hi"'] } } };
      send({ method: 'item/started', params: { threadId, item: { type: 'dynamicToolCall', tool: LINES_TOOL } } });
      send(call);
      send({ ...call, id: 901 });
      send({ method: 'thread/tokenUsage/updated', params: { threadId, tokenUsage: { last: { inputTokens: 1200, outputTokens: 30 } } } });
      send({ method: 'turn/completed', params: { threadId, turn: { status: 'completed' } } });
    });
    const p = new CodexAppServerPlanner({ cli, cwd, model: 'gpt-5.5', spawn: codex.spawn });
    await p.warm();
    expect(p.running).toBe(true);
    expect(codex.spawned).toHaveLength(1);
    const args = codex.spawned[0]!.args.join(' ');
    expect(args).toContain('app-server');
    expect(args).toContain('mcp_servers={}');
    expect(args).toContain('features.shell_tool=false');
    const pieces = await collect(p.plan(request, never));
    expect(pieces).toEqual([{ text: 'click 4 5\n', offset: 0, attempt: 0 }, { text: 'type "hi"\n', offset: 10, attempt: 0 }]);
    expect(p.usage()).toEqual({ input: 1200, output: 30 });
    const start = codex.spawned[0]!.got.find((m) => m.method === 'thread/start')!.params as Record<string, unknown>;
    expect(start).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true, model: 'gpt-5.5' });
    const replies = codex.spawned[0]!.got.filter((m) => m.id === 900 || m.id === 901) as { result: { success: boolean } }[];
    expect(replies.map((r) => r.result.success)).toEqual([true, true]);
    expect(codex.spawned).toHaveLength(1);
    p.close();
    expect(p.running).toBe(false);
  });

  it('stops a turn that reaches for anything but the lines tool', async () => {
    const codex = fakeCodex((threadId, send) => send({ id: 7, method: 'item/commandExecution/requestApproval', params: { threadId } }));
    const p = new CodexAppServerPlanner({ cli, cwd, spawn: codex.spawn });
    await expect(collect(p.plan(request, never))).rejects.toMatchObject({ code: 'refused' });
    expect(codex.spawned[0]!.got.find((m) => m.id === 7)).toMatchObject({ result: { decision: 'cancel' } });
    const other = fakeCodex((threadId, send) => send({ method: 'item/started', params: { threadId, item: { type: 'commandExecution' } } }));
    const q = new CodexAppServerPlanner({ cli, cwd, spawn: other.spawn });
    await expect(collect(q.plan(request, never))).rejects.toMatchObject({ code: 'refused' });
    p.close(); q.close();
  });

  it('asks for a sign-in, and reads lines written as chat text', async () => {
    const out = fakeCodex(() => undefined, { signedIn: false });
    await expect(collect(new CodexAppServerPlanner({ cli, cwd, spawn: out.spawn }).plan(request, never))).rejects.toMatchObject({ code: 'auth' });
    await expect(collect(new CodexAppServerPlanner({ cli: async () => undefined, cwd }).plan(request, never))).rejects.toMatchObject({ code: 'unavailable' });
    const chat = fakeCodex((threadId, send) => {
      send({ method: 'item/agentMessage/delta', params: { threadId, delta: 'press cmd+t' } });
      send({ method: 'turn/completed', params: { threadId, turn: { status: 'completed' } } });
    });
    const p = new CodexAppServerPlanner({ cli, cwd, spawn: chat.spawn });
    expect(await collect(p.plan(request, never))).toEqual(['press cmd+t\n']);
    p.close();
  });

  it('stops the program after a minute with nothing to do, never mid-turn', async () => {
    vi.useFakeTimers();
    let release: () => void = () => undefined;
    const codex = fakeCodex((threadId, send) => { release = () => send({ method: 'turn/completed', params: { threadId, turn: { status: 'completed' } } }); });
    const p = new CodexAppServerPlanner({ cli, cwd, spawn: codex.spawn });
    await p.warm();
    expect(p.running).toBe(true);
    await vi.advanceTimersByTimeAsync(IDLE_EXIT_MS - 1_000);
    expect(p.running).toBe(true);
    const turn = collect(p.plan(request, never));
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(IDLE_EXIT_MS + 5_000);
    expect(p.running).toBe(true);
    release();
    await turn;
    await vi.advanceTimersByTimeAsync(IDLE_EXIT_MS - 1_000);
    expect(p.running).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(p.running).toBe(false);
  });

  it('reads tool arguments as clean, capped lines', () => {
    expect(toolLines({ lines: ['click 1 2\r\ntype "a"', '  ', 7, 'done "x"'] })).toEqual(['click 1 2', 'type "a"', 'done "x"']);
    expect(toolLines('press enter')).toEqual(['press enter']);
    expect(toolLines({ lines: Array.from({ length: 40 }, (_, i) => `wait ${i}`) })).toHaveLength(24);
    expect(toolLines(null)).toEqual([]);
  });
});

describe('idle timer', () => {
  afterEach(() => vi.useRealTimers());
  it('fires a minute after the last touch, and not while held', () => {
    vi.useFakeTimers();
    const fired = vi.fn();
    const t = new IdleTimer(IDLE_EXIT_MS, fired);
    t.touch();
    vi.advanceTimersByTime(IDLE_EXIT_MS - 1);
    t.touch();
    vi.advanceTimersByTime(IDLE_EXIT_MS - 1);
    expect(fired).not.toHaveBeenCalled();
    t.hold();
    vi.advanceTimersByTime(IDLE_EXIT_MS * 3);
    expect(fired).not.toHaveBeenCalled();
    t.release();
    vi.advanceTimersByTime(IDLE_EXIT_MS);
    expect(fired).toHaveBeenCalledTimes(1);
  });
});

describe('the Claude CLI planner', () => {
  it('runs locked down: no tools, no MCP servers, no settings or session files', () => {
    const args = claudeCliArgs('claude-haiku-5-5', 'sys');
    expect(args).toEqual(expect.arrayContaining(['-p', '--tools', '', '--strict-mcp-config', '--setting-sources', '--no-session-persistence', '--disable-slash-commands']));
    expect(args[args.indexOf('--model') + 1]).toBe('claude-haiku-5-5');
  });

  const fakeChild = () => Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: false, pid: undefined }) as unknown as ChildProcess;
  const cli = async (): Promise<ProgramCli> => ({ command: 'claude', args: [], env: {} });

  it('streams the reply’s text in a folder of its own, made when missing', async () => {
    const cwd = join(tmpdir(), `appu-claude-test-${process.pid}-${Date.now()}`);
    const spawn = vi.fn(() => {
      const child = fakeChild();
      setTimeout(() => {
        const out = child.stdout as PassThrough;
        out.write(`${JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'click 4 5\n' } } })}\n`);
        out.write(`${JSON.stringify({ type: 'result', usage: { input_tokens: 9, output_tokens: 3 } })}\n`);
      }, 5);
      return child;
    });
    const p = new ClaudeCliPlanner({ cli, cwd, spawn });
    expect(text(await collect(p.plan(request, never)))).toBe('click 4 5\n');
    expect(existsSync(cwd)).toBe(true);
    expect(p.usage()).toEqual({ input: 9, output: 3 });
    p.close();
  });

  it('says at once when Claude Code couldn’t start, rather than waiting out the turn', async () => {
    const spawn = () => { const child = fakeChild(); setTimeout(() => child.emit('error', new Error('ENOENT')), 5); return child; };
    const p = new ClaudeCliPlanner({ cli, cwd: join(tmpdir(), 'appu-claude-test'), spawn, turnMs: 30_000 });
    const started = Date.now();
    await expect(collect(p.plan(request, never))).rejects.toMatchObject({ code: 'unavailable' });
    expect(Date.now() - started).toBeLessThan(5_000);
    p.close();
  });
});

describe('an agent’s own session as the planner', () => {
  const cwd = join(tmpdir(), 'appu-agent-test');
  const make = (agent: ReturnType<typeof fakeAgent>) => new AgentSessionPlanner({ providerId: 'grok', label: 'Grok', company: 'xAI', open: agent.open, cwd });

  it('sends the instructions and the request as one message, streams the reply, and opens the next turn’s session', async () => {
    const agent = fakeAgent(['click 4 5\n', 'done "ok"\n']);
    const p = make(agent);
    await p.warm();
    expect(agent.opened).toHaveLength(1);
    expect(text(await collect(p.plan(request, never)))).toBe('click 4 5\ndone "ok"\n');
    expect(agent.opened[0]!.sent[0]).toEqual([{ type: 'text', text: agentMessage(request) }]);
    expect(agentMessage(request)).toContain('<instructions>\nsys\n</instructions>');
    expect(agent.opened[0]!.closed).toBe(true);
    expect(agent.opened).toHaveLength(2);
    expect(p.usage()).toEqual({ input: 10, output: 2 });
    expect(p.slow).toBe(true);
    p.close();
  });

  it('sends the pictures only to an agent that takes them', async () => {
    const agent = fakeAgent(['x'], { images: true });
    await collect(make(agent).plan(request, never));
    expect(agent.opened[0]!.sent[0]![1]).toEqual({ type: 'image', mimeType: 'image/jpeg', data: 'AAAA' });
  });

  it('says why it couldn’t plan, so the next model can', async () => {
    await expect(collect(make(fakeAgent([], { opening: Object.assign(new Error('x'), { code: 'needs_auth' }) })).plan(request, never))).rejects.toMatchObject({ code: 'auth' });
    await expect(collect(make(fakeAgent([], { opening: new Error('gone') })).plan(request, never))).rejects.toMatchObject({ code: 'unavailable' });
    await expect(collect(make(fakeAgent(new Error('crashed'))).plan(request, never))).rejects.toMatchObject({ code: 'unavailable' });
    await expect(collect(make(fakeAgent(['no'], { stopReason: 'refusal' })).plan(request, never))).rejects.toMatchObject({ code: 'refused' });
    const stuck: AgentTurns = async () => ({ images: false, ask: () => new Promise(() => undefined), close: () => undefined });
    await expect(collect(new AgentSessionPlanner({ providerId: 'grok', label: 'Grok', company: 'xAI', open: stuck, cwd, turnMs: 20 }).plan(request, never))).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('fast checks asked of a planner', () => {
  it('reads the JSON answer strictly, and leaves risk to the offline rules', async () => {
    const d = plannerDecider(fakePlanner('agent', ['Here: {"stepDone": 0.9, "stale": 3}']));
    expect(await d.decide([{ name: 'stepDone' }, { name: 'stale' }], { text: 'did it open?' }, never)).toEqual([expect.objectContaining({ name: 'stepDone', probability: 0.9 })]);
    await expect(d.decide([{ name: 'risk' }], { text: '' }, never)).rejects.toBeInstanceOf(DecisionUnavailable);
    await expect(plannerDecider(fakePlanner('a', ['no idea'])).decide([{ name: 'stepDone' }], { text: '' }, never)).rejects.toBeInstanceOf(MalformedDecision);
    await expect(plannerDecider(fakePlanner('a', new PlannerError('unavailable', 'down'))).decide([{ name: 'stepDone' }], { text: '' }, never)).rejects.toBeInstanceOf(DecisionUnavailable);
  });
});
