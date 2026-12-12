#!/usr/bin/env node
// Minimal ACP agent over stdio for tests. Uses the SDK's AgentSideConnection.
import { AgentSideConnection, PROTOCOL_VERSION, RequestError, ndJsonStream } from '@agentclientprotocol/sdk';
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';

const SIGN_IN = 'https://accounts.google.com/o/oauth2/v2/auth?response_type=code&state=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2F';

/** Open a page the way Python's webbrowser does with $BROWSER: its command with the URL for %s (POSIX tests only). */
function openBrowser(url) {
  const cmd = process.env.BROWSER;
  if (!cmd) return;
  spawn('/bin/sh', ['-c', cmd.replace('%s', `'${url}'`)], { stdio: ['ignore', 'inherit', 'inherit'] });
}

const MODELS = process.env.FAKE_CLAUDE
  // Claude Code's own rows and two of the catalog's, with its fast mode (for AppuBot AI's narrowing)
  ? [{ value: 'default', name: 'Default' }, { value: 'opus', name: 'Opus 5.5' }, { value: 'sonnet', name: 'Sonnet 5.5' }, { value: 'haiku', name: 'Haiku 5.5' }, { value: 'claude-fable-5-1', name: 'Fable 5.1' }, { value: 'claude-sonnet-4-6', name: 'Sonnet 4.6' }]
  : [
    { value: 'fast', name: 'Fast model' },
    { value: 'smart', name: 'Smart model', description: 'slower' },
  ];
const FAST = { id: 'fast', name: 'Fast mode', category: 'model_config', type: 'select', currentValue: 'off', options: [{ value: 'on', name: 'On' }, { value: 'off', name: 'Off' }] };

const EFFORTS = [
  { value: 'low', name: 'Low' },
  { value: 'medium', name: 'Medium' },
  { value: 'high', name: 'High' },
];

/** Each model's own reasoning levels, named on the model in the session's list (FAKE_MODEL_LEVELS, Grok's shape). */
const MODEL_LEVELS = {
  fast: { supportsReasoningEffort: false },
  smart: { supportsReasoningEffort: true, reasoningEffort: 'high', reasoningEfforts: [{ value: 'low', label: 'Low Effort' }, { value: 'high', label: 'High Effort', default: true }] },
};

/** An agent whose default choice of an option has the empty value (GitHub Copilot's own agent), and a boolean fast mode. */
function extraOptions(s) {
  return [
    ...(process.env.FAKE_BOOLEAN_FAST ? [{ id: 'fast', name: 'Fast mode', category: 'model_config', type: 'boolean', currentValue: !!s?.fast }] : []),
    ...(process.env.FAKE_EMPTY_AGENT_OPTION ? [{ id: 'agent', name: 'Agent', type: 'select', currentValue: s?.agent ?? '', options: [{ value: '', name: 'Copilot' }, { value: 'example', name: 'example' }] }] : []),
  ];
}

/**
 * Kiro's ways (FAKE_KIRO): its model option comes a moment after the session opens, a model write is answered without
 * it and advertised afterwards (FAKE_KIRO=early: just before the answer), and its effort option exists only while a
 * model with levels runs, starting at that model's own level.
 */
const KIRO_MODELS = [{ value: 'auto', name: 'Auto' }, { value: 'claude-opus-5.5', name: 'Claude Opus 5.5' }, { value: 'claude-opus-4.6', name: 'Claude Opus 4.6' }, { value: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5' }];
const KIRO_EFFORT = {
  'claude-opus-5.5': { levels: ['low', 'medium', 'high', 'xhigh', 'max'], defaultLevel: 'medium' },
  'claude-opus-4.6': { levels: ['low', 'medium', 'high', 'max'], defaultLevel: 'high' },
};
function kiroOptions(s, withModel = true) {
  const out = [{ type: 'select', id: 'mode', name: 'Mode', category: 'mode', currentValue: 'vibe', options: [{ value: 'vibe', name: 'Default' }, { value: 'spec', name: 'Spec' }] }];
  if (!withModel) return out;
  out.push({ type: 'select', id: 'model', name: 'Model', category: 'model', currentValue: s.model, options: KIRO_MODELS });
  const effort = KIRO_EFFORT[s.model];
  if (effort) out.push({ type: 'select', id: 'effortLevel', name: 'Effort', category: 'thought_level', currentValue: s.effort ?? effort.defaultLevel, options: effort.levels.map((value) => ({ value, name: value })) });
  return out;
}

/** Only the smart model has a reasoning effort. */
function configOptions(currentModel, effort = 'high', s) {
  return [...baseOptions(currentModel, effort), ...extraOptions(s)];
}

function baseOptions(currentModel, effort) {
  const model = { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: currentModel, options: MODELS };
  if (process.env.FAKE_CLAUDE) return [model, FAST];
  // the models in the session's `models` (switched with session/set_model), the effort an uncategorised select
  if (process.env.FAKE_LISTED_MODELS) return currentModel === 'smart' ? [{ id: 'reasoning_effort', name: 'Reasoning', type: 'select', currentValue: effort, options: EFFORTS }] : [{ id: 'theme', name: 'Theme', type: 'select', currentValue: 'dark', options: [{ value: 'dark', name: 'Dark' }, { value: 'light', name: 'Light' }] }];
  // the models only in `initialize` (Grok, when its session's own list isn't ready)
  if (process.env.FAKE_INIT_MODELS) return [];
  if (currentModel !== 'smart') return [model];
  return [model, { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: effort, options: EFFORTS }];
}

class FakeAgent {
  constructor(conn) {
    this.conn = conn;
    this.sessions = new Map();
    this.nextId = 1;
  }

  async initialize(params) {
    this.clientCaps = params?.clientCapabilities ?? {};
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: !process.env.FAKE_RESUME_ONLY,
        promptCapabilities: { image: true, audio: false, embeddedContext: true },
        mcpCapabilities: { http: !!process.env.FAKE_MCP_HTTP, sse: false },
        ...(process.env.FAKE_RESUME_ONLY ? { sessionCapabilities: { resume: {} } } : {}),
        ...(process.env.FAKE_LOGOUT ? { auth: { logout: {} } } : {}),
      },
      authMethods: process.env.FAKE_AUTH_METHODS ? JSON.parse(process.env.FAKE_AUTH_METHODS) : process.env.FAKE_AUTH_REQUIRED ? [{ id: 'fake-login', name: 'Fake login' }] : [],
      ...(process.env.FAKE_INIT_MODELS ? { _meta: { modelState: { currentModelId: 'grok-4.6', availableModels: [
        { modelId: 'grok-4.6', name: 'Grok 4.6', _meta: { supportsReasoningEffort: true, reasoningEfforts: [{ value: 'low', label: 'Low Effort' }, { value: 'high', label: 'High Effort', default: true }] } },
        { modelId: 'grok-4.5', name: 'Grok 4.5' },
      ] } } } : {}),
      agentInfo: { name: 'fake-agent', version: '0.0.1' },
    };
  }

  /** an extension method of the agent's own (like Grok's `_x.ai/billing`): one answered, the rest refused */
  async extMethod(method, _params) {
    if (method === '_fake/billing') return { config: { creditUsagePercent: 6 }, subscription_tier: 'Fake Plus' };
    // never answers: silently, or after saying why on stderr
    if (method === '_fake/hang') return new Promise(() => {});
    if (method === '_fake/stuck') {
      process.stderr.write('connect ETIMEDOUT 203.0.113.7:443\n');
      return new Promise(() => {});
    }
    if (method === 'session/set_model' && process.env.FAKE_LISTED_MODELS) {
      const s = this.sessions.get(_params.sessionId);
      if (!MODELS.some((m) => m.value === _params.modelId)) throw RequestError.invalidParams({ modelId: _params.modelId });
      s.model = _params.modelId;
      process.stderr.write(`fake: set_model ${_params.modelId}\n`);
      // the new model's options come a moment later, as a config update
      setTimeout(() => void this.update(_params.sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions(s.model, s.effort) }), 20);
      return {};
    }
    throw RequestError.methodNotFound(method);
  }

  async newSession(params) {
    if (process.env.FAKE_AUTH_REQUIRED) throw RequestError.authRequired();
    // a login gone stale: the agent starts its browser sign-in and waits for it
    if (process.env.FAKE_NEEDS_LOGIN) {
      openBrowser(SIGN_IN);
      process.stdout.write(`Open the following link to authenticate the ACP server: ${SIGN_IN}\n`);
      return new Promise(() => {});
    }
    // unique across processes, as an agent's own ids are: two sessions in one runtime never share one
    const sessionId = `fake-${process.pid}-${this.nextId++}`;
    this.sessions.set(sessionId, { cwd: params.cwd, cancel: null, model: 'fast', mode: 'default', mcpServers: params.mcpServers, meta: params._meta, writes: 0 });
    if (process.env.FAKE_KIRO) {
      const s = this.sessions.get(sessionId);
      s.model = 'auto';
      // the model option comes a moment later, unless a model write (which advertises it itself) came first
      setTimeout(() => { if (!s.writes) void this.update(sessionId, { sessionUpdate: 'config_option_update', configOptions: kiroOptions(s) }); }, 30);
      return { sessionId, configOptions: kiroOptions(s, false) };
    }
    setTimeout(() => {
      void this.update(sessionId, {
        sessionUpdate: 'available_commands_update',
        availableCommands: [{ name: 'compact', description: 'Compact context' }],
      });
    }, 10);
    // an agent that answers with no options and sends them a moment after
    if (process.env.FAKE_LATE_OPTIONS) setTimeout(() => void this.update(sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions('smart') }), Number(process.env.FAKE_LATE_OPTIONS));
    return {
      sessionId,
      modes: {
        currentModeId: 'default',
        availableModes: [
          { id: 'default', name: 'Default' },
          { id: 'plan', name: 'Plan', description: 'Plan only' },
          { id: 'yolo', name: 'YOLO', description: 'Approve everything' },
        ],
      },
      configOptions: process.env.FAKE_LATE_OPTIONS ? [] : configOptions('fast', undefined, this.sessions.get(sessionId)),
      ...(process.env.FAKE_LISTED_MODELS ? { models: { currentModelId: 'fast', availableModels: MODELS.map((m) => ({ modelId: m.value, name: m.name, ...(m.description ? { description: m.description } : {}), ...(process.env.FAKE_MODEL_LEVELS ? { _meta: MODEL_LEVELS[m.value] } : {}) })) } } : {}),
    };
  }

  async loadSession(params) {
    this.sessions.set(params.sessionId, { cwd: params.cwd, cancel: null, model: 'fast', mode: 'default' });
    await this.update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'old question' } });
    await this.update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old answer' } });
    return { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: configOptions('fast') };
  }

  async unstable_resumeSession(params) {
    return this.resumeSession(params);
  }

  async resumeSession(params) {
    this.sessions.set(params.sessionId, { cwd: params.cwd, cancel: null, model: 'fast', mode: 'default', resumed: true });
    return { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }] }, configOptions: configOptions('fast') };
  }

  async logout() {
    process.stderr.write('fake: logged out\n');
    return {};
  }

  async authenticate(params) {
    // an agent with no browser to open: it prints its sign-in link (Gemini's way) and waits a moment
    if (process.env.FAKE_PRINT_LOGIN && params.methodId === 'oauth-personal') {
      process.stderr.write(`Please visit the following URL to authorize the application: ${process.env.FAKE_PRINT_LOGIN}\n`);
      await new Promise((r) => setTimeout(r, 300));
      return {};
    }
    if (process.env.FAKE_BROWSER_LOGIN && params.methodId === 'oauth-personal') {
      openBrowser(SIGN_IN);
      await new Promise((r) => setTimeout(r, 300));
      return {};
    }
    if (params.methodId !== 'fake-login') throw RequestError.invalidParams({ methodId: params.methodId });
    return {};
  }

  async setSessionMode(params) {
    const s = this.sessions.get(params.sessionId);
    s.mode = params.modeId;
    await this.update(params.sessionId, { sessionUpdate: 'current_mode_update', currentModeId: params.modeId });
    return {};
  }

  async setSessionConfigOption(params) {
    const s = this.sessions.get(params.sessionId);
    if (process.env.FAKE_LOG_WRITES) process.stderr.write(`fake: set_config ${params.configId}=${JSON.stringify(params.value)}\n`);
    // an option the agent refuses to set (FAKE_FAIL_OPTION names it)
    if (process.env.FAKE_FAIL_OPTION === params.configId) throw new RequestError(-32603, `cannot set ${params.configId}`);
    if (process.env.FAKE_KIRO) {
      const write = ++s.writes;
      if (params.configId === 'effortLevel') s.effort = params.value;
      if (params.configId !== 'model') return { configOptions: kiroOptions(s) };
      s.model = params.value;
      s.effort = undefined;
      const advertise = () => this.update(params.sessionId, { sessionUpdate: 'config_option_update', configOptions: kiroOptions(s) });
      if (process.env.FAKE_KIRO === 'early') await advertise();
      else setTimeout(() => { if (s.writes === write) void advertise(); }, 40);
      return { configOptions: kiroOptions(s, false) };
    }
    if (params.configId === 'model') s.model = params.value;
    if (params.configId === 'effort') s.effort = params.value;
    if (params.configId === 'agent') s.agent = params.value;
    if (params.configId === 'fast' && process.env.FAKE_BOOLEAN_FAST) {
      if (params.type !== 'boolean' || typeof params.value !== 'boolean') throw RequestError.invalidParams({ fast: params.value });
      s.fast = params.value;
    }
    return { configOptions: configOptions(s.model, s.effort, s) };
  }

  update(sessionId, update) {
    return this.conn.sessionUpdate({ sessionId, update });
  }

  async cancel(params) {
    const s = this.sessions.get(params.sessionId);
    s?.cancel?.();
  }

  async prompt(params) {
    const sid = params.sessionId;
    const s = this.sessions.get(sid);
    const text = params.prompt.filter((b) => b.type === 'text').map((b) => b.text).join('');

    // who the agent runs as and what it can read: `probe:{"read":["/a"],"list":["/b"]}` answers JSON
    if (text.startsWith('probe:')) {
      const { readFileSync, readdirSync } = await import('node:fs');
      const ask = JSON.parse(text.slice(6));
      const tryIt = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code || String(e); } };
      const out = {
        uid: process.getuid?.(), gid: process.getgid?.(), home: process.env.HOME, cwd: process.cwd(),
        read: Object.fromEntries((ask.read ?? []).map((f) => [f, tryIt(() => readFileSync(f))])),
        list: Object.fromEntries((ask.list ?? []).map((d) => [d, tryIt(() => readdirSync(d))])),
        write: Object.fromEntries((ask.write ?? []).map((f) => [f, tryIt(() => writeFileSync(f, 'x'))])),
      };
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(out) } });
      return { stopReason: 'end_turn' };
    }

    if (text.startsWith('env:')) {
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `${process.env[text.slice(4)] ?? '(unset)'}${s.resumed ? ' resumed' : ''}` } });
      return { stopReason: 'end_turn' };
    }

    if (text === 'question') {
      const res = await this.conn.requestPermission({
        sessionId: sid,
        toolCall: { toolCallId: 'interaction_1', title: 'Which one?' },
        options: [{ optionId: '1', name: 'Red', kind: 'allow_once' }, { optionId: '2', name: 'Blue', kind: 'allow_once' }],
      });
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: res.outcome.outcome === 'selected' ? res.outcome.optionId : 'none' } });
      return { stopReason: 'end_turn' };
    }

    // a question of the agent's own, as OpenCode's `question` tool asks it: a form where the client takes forms,
    // else dismissed at once with the turn ended `cancelled`
    if (text === 'form' || text === 'form-two') {
      await this.update(sid, { sessionUpdate: 'tool_call', toolCallId: 'q1', title: 'question', kind: 'other', status: 'in_progress' });
      if (!this.clientCaps?.elicitation?.form) {
        await this.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'q1', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'The user dismissed this question' } }] });
        return { stopReason: 'cancelled' };
      }
      const fruit = { type: 'string', title: 'Fruit', description: 'Which fruit do you like best?', oneOf: [{ const: 'apple', title: 'Apple', description: 'Crisp' }, { const: 'banana', title: 'Banana' }] };
      const res = await this.conn.createElicitation({
        mode: 'form', sessionId: sid, toolCallId: 'q1', message: 'Questions',
        requestedSchema: {
          type: 'object',
          properties: {
            q0: fruit,
            q0_custom: { type: 'string', title: 'Fruit (other)', description: 'Type your own answer' },
            ...(text === 'form-two' ? { q1: { type: 'array', title: 'Days', items: { anyOf: [{ const: 'mon', title: 'Monday' }, { const: 'tue', title: 'Tuesday' }] } }, q2: { type: 'integer', title: 'How many?' }, q3: { type: 'boolean', title: 'Daily?' } } : {}),
          },
          required: [],
        },
      });
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(res) } });
      return { stopReason: res.action === 'accept' ? 'end_turn' : 'cancelled' };
    }

    // what the session was started with beyond plain ACP (`_meta` on session/new)
    if (text === 'meta') {
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(s.meta ?? null) } });
      return { stopReason: 'end_turn' };
    }

    // Kiro takes the write of a model it doesn't have and fails the prompt
    if (process.env.FAKE_KIRO && !KIRO_MODELS.some((m) => m.value === s.model)) {
      throw new RequestError(-32000, `The model '${s.model}' is not available. Please select a different model and try again.`, { errorType: 'InvalidModelError', retryErrorType: 'CLIENT_ERROR' });
    }

    // the agent leaves its mode itself, as one does when its plan is accepted
    if (text === 'leave-mode') {
      s.mode = 'default';
      await this.update(sid, { sessionUpdate: 'current_mode_update', currentModeId: 'default' });
      return { stopReason: 'end_turn' };
    }

    if (text === 'which-mode') {
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: s.mode } });
      return { stopReason: 'end_turn' };
    }

    if (text === 'cancel-me') {
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'waiting...' } });
      await new Promise((resolve) => (s.cancel = resolve));
      s.cancel = null;
      return { stopReason: 'cancelled' };
    }

    if (text === 'cancel-permission') {
      await this.update(sid, { sessionUpdate: 'tool_call', toolCallId: 'p1', title: 'Dangerous', kind: 'delete', status: 'pending' });
      const res = await this.conn.requestPermission({
        sessionId: sid,
        toolCall: { toolCallId: 'p1' },
        options: [
          { optionId: 'ok', name: 'Allow', kind: 'allow_once' },
          { optionId: 'no', name: 'Reject', kind: 'reject_once' },
        ],
      });
      return { stopReason: res.outcome.outcome === 'cancelled' ? 'cancelled' : 'end_turn' };
    }

    // a command in the agent's own shell (`sh:…`), or in a terminal the client runs (`term:…`): its output
    if (text.startsWith('sh:')) {
      const r = spawnSync('/bin/sh', ['-c', text.slice(3)], { cwd: s.cwd, encoding: 'utf8' });
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `${r.stdout}${r.stderr}`.trim() } });
      return { stopReason: 'end_turn' };
    }
    if (text.startsWith('term:')) {
      const term = await this.conn.createTerminal({ sessionId: sid, command: text.slice(5), args: [], cwd: s.cwd });
      await term.waitForExit();
      const out = await term.currentOutput();
      await term.release();
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: out.output.trim() } });
      return { stopReason: 'end_turn' };
    }

    if (text === 'terminal') {
      const term = await this.conn.createTerminal({ sessionId: sid, command: 'echo hi', args: [], cwd: s.cwd });
      await this.update(sid, {
        sessionUpdate: 'tool_call',
        toolCallId: 'sh1',
        title: 'echo hi',
        kind: 'execute',
        status: 'in_progress',
        content: [{ type: 'terminal', terminalId: term.id }],
      });
      const exit = await term.waitForExit();
      const out = await term.currentOutput();
      await term.release();
      await this.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'sh1', status: 'completed', rawOutput: { exit, output: out.output } });
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `exit=${exit.exitCode} out=${out.output.trim()}` } });
      return { stopReason: 'end_turn' };
    }

    if (text === 'mcp') {
      // echo the MCP servers this session was given
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(s.mcpServers ?? []) } });
      return { stopReason: 'end_turn' };
    }

    if (text === 'crash') {
      setTimeout(() => process.exit(3), 20);
      await new Promise(() => {});
    }

    if (text === 'fs') {
      const path = `${s.cwd}/note.txt`;
      await this.conn.writeTextFile({ sessionId: sid, path, content: 'line1\nline2\nline3' });
      const r = await this.conn.readTextFile({ sessionId: sid, path, line: 2, limit: 1 });
      await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `read:${r.content}` } });
      return { stopReason: 'end_turn' };
    }

    // default: full turn with permission
    await this.update(sid, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking' } });
    await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } });
    await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ', world' } });
    await this.update(sid, {
      sessionUpdate: 'tool_call',
      toolCallId: 'call_1',
      title: 'Write file',
      kind: 'edit',
      status: 'pending',
      locations: [{ path: `${s.cwd}/a.txt` }],
      rawInput: { path: `${s.cwd}/a.txt` },
    });
    const perm = await this.conn.requestPermission({
      sessionId: sid,
      toolCall: {
        toolCallId: 'call_1',
        content: [{ type: 'diff', path: `${s.cwd}/a.txt`, oldText: null, newText: 'hello' }],
      },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    });
    const allowed = perm.outcome.outcome === 'selected' && perm.outcome.optionId === 'allow';
    await this.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: allowed ? 'completed' : 'failed' });
    await this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: allowed ? 'Done.' : 'Rejected.' } });
    await this.update(sid, { sessionUpdate: 'plan', entries: [{ content: 'step 1', priority: 'high', status: 'completed' }] });
    return { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } };
  }
}

if (!process.env.FAKE_QUIET) process.stderr.write('fake-agent: started\n');
const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
new AgentSideConnection((conn) => new FakeAgent(conn), stream);
