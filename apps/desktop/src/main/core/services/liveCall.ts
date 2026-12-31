/**
 * Live calls: voice mode in real time through the Codex CLI on this computer and that CLI's own sign-in (a ChatGPT
 * plan; AppuBot holds no key for it). Codex's app-server (its documented JSON-RPC over stdio, the realtime part behind
 * its `experimentalApi` capability) is started for the call with its apps, plugins, shell, web search and MCP servers
 * off, on an ephemeral read-only thread whose own turns are interrupted at once: Codex never works here, it only
 * carries the voice. The caller's WebRTC offer goes to `thread/realtime/start`; Codex answers with OpenAI's
 * (`thread/realtime/sdp`) and the audio then flows between the caller and the realtime voice directly.
 *
 * What the person says comes back as transcripts (`liveCall.event` `heard`), which the caller sends to the bot as a
 * message like any other; the bot's reply goes back through `speak` (`thread/realtime/appendSpeech`) for the voice
 * to say. One call at a time on a computer: a new one ends the last.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { LIVE_CALL_MIN_CODEX, LiveVoice, PROFILE_HOME_ENV, type LiveCallEvent, type LiveCallStatus } from '@appubot/protocol';
import { adapterCli, applyLoginHome, getPathString, killTree, launchSpec, mergeEnv, withPath } from '@appubot/agent-runtime';
import { compareVersions } from '@appubot/chat-core';
import type { CoreCtx } from '../context';
import { RpcError, errMsg } from '../util';
import { t } from '../i18n';

/** How to run the Codex CLI: its program and the arguments before a command of its own (a test's fake: node and a script). */
export interface CodexCli { command: string; args: string[]; env: NodeJS.ProcessEnv }

/** how long an answer from Codex may take */
const ASK_MS = 15_000;
/** how long Codex may take to connect the call (OpenAI's answer to the offer) */
const CONNECT_MS = 25_000;
/** a status this young is answered again without looking */
const STATUS_TTL_MS = 60_000;
/** the longest a call runs */
const CALL_MAX_MS = 60 * 60_000;

/** from this Codex on a call speaks in the voice Codex picks: it takes none for a call any more */
const NO_VOICES_FROM = '0.174.0';

/** Codex features that would let its own model act; off for a call (`-c features.<name>=false`: a name an older Codex lacks is ignored). */
const FEATURES_OFF = ['apps', 'plugins', 'shell_tool', 'browser_use', 'computer_use', 'image_generation', 'hooks', 'multi_agent', 'goals'];

/** What the realtime voice is told: it is the bot's voice, and the bot does the work. */
export function voicePrompt(botName: string): string {
  return [
    `You are the voice of ${botName}, the person's own assistant, on a live voice call.`,
    `You have no tools and can't look anything up or do anything yourself. Everything the person says is passed to ${botName}, which does the work and answers.`,
    'While it works, you may say a very short, natural acknowledgement in the language the person speaks, or nothing at all. Never answer a question or make up facts yourself.',
    `When you are given ${botName}'s answer to say, say all of it, naturally and in the person's language, without adding anything of your own.`,
  ].join(' ');
}

/** `codex-cli 0.174.0` → `0.174.0` */
export function codexVersionOf(text: string): string | undefined {
  return /(\d+\.\d+\.\d+)/.exec(text)?.[1];
}

/** A line-delimited JSON-RPC client on a child's stdio. */
class Rpc {
  private next = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private buf = '';

  constructor(private child: ChildProcess, private onNote: (method: string, params: Record<string, unknown>) => void) {
    child.stdin?.on('error', () => undefined);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) this.line(line);
      }
    });
  }

  private line(line: string): void {
    let m: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string; code?: number } };
    try { m = JSON.parse(line) as typeof m; } catch { return; }
    if (m.method && m.id !== undefined) {
      // a request from Codex (an approval, a tool): nothing here does anything for it
      this.write({ id: m.id, error: { code: -32601, message: 'Not available on this call' } });
      return;
    }
    if (m.method) { this.onNote(m.method, m.params ?? {}); return; }
    const p = typeof m.id === 'number' ? this.pending.get(m.id) : undefined;
    if (!p) return;
    this.pending.delete(m.id as number);
    clearTimeout(p.timer);
    if (m.error) p.reject(Object.assign(new Error(m.error.message || 'Codex refused the request'), { code: m.error.code }));
    else p.resolve(m.result);
  }

  write(msg: object): void {
    if (this.child.stdin?.writable) this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  }

  ask<T>(method: string, params: unknown, ms = ASK_MS): Promise<T> {
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex did not answer ${method} in time`)); }, ms);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.write({ id, method, params });
    });
  }

  failAll(e: Error): void {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); }
    this.pending.clear();
  }
}

interface Call {
  id: string;
  child: ChildProcess;
  rpc: Rpc;
  threadId: string;
  ended: boolean;
  timer: NodeJS.Timeout;
  /** where its events go instead of the event stream (Hey Appu's Live call) */
  on?: (e: LiveCallEvent) => void;
}

export class LiveCallService {
  private call: Call | null = null;
  private seen: { at: number; scope: string; status: LiveCallStatus } | null = null;

  constructor(private ctx: CoreCtx) {}

  /** Whether a live call can start: Codex is here, new enough, signed in, and not on the free plan (the start finds out the rest). */
  async status(refresh = false, scope = ''): Promise<LiveCallStatus> {
    const seen = this.seen;
    if (!refresh && seen && seen.scope === scope && Date.now() - seen.at < STATUS_TTL_MS) return seen.status;
    const status = await this.look(scope);
    this.seen = { at: Date.now(), scope, status };
    return status;
  }

  private async look(scope: string): Promise<LiveCallStatus> {
    const no = (reason: string, codexVersion?: string): LiveCallStatus => ({ available: false, reason, ...(codexVersion ? { codexVersion } : {}), voices: [] });
    let cli: CodexCli | undefined;
    try { cli = await this.cli(scope); } catch (e) { this.ctx.log.warn('live call: no codex', errMsg(e)); }
    if (!cli) return no(t('main.liveCall.noCodex'));
    const version = await this.version(cli);
    if (!version) return no(t('main.liveCall.noCodex'));
    if (compareVersions(version, LIVE_CALL_MIN_CODEX) < 0) return no(t('main.liveCall.oldCodex', { min: LIVE_CALL_MIN_CODEX }), version);
    const auth = this.ctx.s.providers.list(scope).find((p) => p.id === 'codex')?.auth?.state;
    if (auth === 'logged_out') return no(t('main.liveCall.signedOut'), version);
    const { account, voices } = await this.probe(cli, compareVersions(version, NO_VOICES_FROM) < 0).catch(() => ({ account: undefined, voices: [] }));
    if (account === null) return no(t('main.liveCall.signedOut'), version);
    if (account && !planHasRealtime(account.planType)) return no(t('main.liveCall.paidPlan'), version);
    return { available: true, codexVersion: version, voices };
  }

  /** Starts a call with a bot: Codex connects the caller's offer to the realtime voice and gives back the answer. */
  async start(p: { botId: string; sdp: string }, scope = ''): Promise<{ callId: string; sdp: string }> {
    const bot = this.ctx.s.bots.get(p.botId);
    if (!bot) throw new RpcError('not_found', `Bot not found: ${p.botId}`);
    return this.open({ sdp: p.sdp, prompt: voicePrompt(bot.name), name: bot.name }, scope);
  }

  /**
   * Starts Hey Appu's Live call: no bot, the voice gets `prompt` and its tools come over the caller's data channel.
   * Its words and its end go to `on` alone, never to the event stream.
   */
  async startHeyAppu(p: { sdp: string; prompt: string; on: (e: LiveCallEvent) => void }, scope = ''): Promise<{ callId: string; sdp: string }> {
    return this.open({ sdp: p.sdp, prompt: p.prompt, name: 'Hey Appu', on: p.on }, scope);
  }

  private async open(p: { sdp: string; prompt: string; name: string; on?: (e: LiveCallEvent) => void }, scope: string): Promise<{ callId: string; sdp: string }> {
    const status = await this.status(true, scope);
    if (!status.available) {
      const reason = status.reason ?? t('main.liveCall.noCodex');
      this.ctx.log.warn(`live call: not started: ${reason}`);
      throw new RpcError('unavailable', reason);
    }
    const cli = (await this.cli(scope))!;
    this.end(this.call, t('main.liveCall.replaced'));
    const cwd = join(this.ctx.paths.dataDir, 'live-call');
    mkdirSync(cwd, { recursive: true });
    // one it doesn't have would fail the call: that one is in Codex's own
    const voice = status.voices.find((v) => v === this.ctx.s.settings.get().voice.liveVoice);
    const args = [
      ...cli.args, 'app-server',
      '-c', 'mcp_servers={}', '-c', 'web_search="disabled"',
      ...FEATURES_OFF.flatMap((f) => ['-c', `features.${f}=false`]),
    ];
    const launch = launchSpec(cli.command, args, process.platform, cli.env);
    const child = spawn(launch.command, launch.args, { cwd, env: cli.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => { stderr = (stderr + d).slice(-2000); });
    const id = randomUUID();
    let answer: ((sdp: string) => void) | null = null;
    let refuse: ((e: Error) => void) | null = null;
    const answered = new Promise<string>((resolve, reject) => { answer = resolve; refuse = reject; });
    answered.catch(() => undefined);
    const call: Call = { id, child, threadId: '', ended: false, ...(p.on ? { on: p.on } : {}), timer: setTimeout(() => this.end(call, t('main.liveCall.tooLong')), CALL_MAX_MS), rpc: null as unknown as Rpc };
    call.rpc = new Rpc(child, (method, params) => {
      if (params.threadId !== undefined && params.threadId !== call.threadId) return;
      switch (method) {
        case 'thread/realtime/sdp':
          if (typeof params.sdp === 'string') answer?.(params.sdp);
          return;
        case 'thread/realtime/error': {
          const message = typeof params.message === 'string' ? params.message : '';
          refuse?.(new Error(message));
          if (answer === null) this.end(call, friendly(message), true);
          return;
        }
        case 'thread/realtime/closed':
          this.end(call, typeof params.reason === 'string' ? params.reason : undefined);
          return;
        case 'thread/realtime/transcript/delta':
        case 'thread/realtime/transcript/done': {
          const final = method.endsWith('/done');
          const text = final ? params.text : params.delta;
          if (typeof text !== 'string' || !text) return;
          this.emit({ callId: id, kind: params.role === 'user' ? 'heard' : 'said', text, final }, call);
          return;
        }
        case 'turn/started': {
          // Codex's own model never works on a call: the bot does
          const turnId = (params.turn as { id?: unknown } | undefined)?.id;
          if (typeof turnId === 'string') void call.rpc.ask('turn/interrupt', { threadId: call.threadId, turnId }).catch(() => undefined);
          return;
        }
      }
    });
    child.on('error', (e) => { refuse?.(e); this.end(call, errMsg(e), true); });
    child.on('exit', (code) => {
      const why = stderr.trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300) || `Codex exited (${code ?? 'signal'})`;
      call.rpc.failAll(new Error(why));
      refuse?.(new Error(why));
      this.end(call, undefined);
    });
    this.call = call;
    try {
      await call.rpc.ask('initialize', { clientInfo: { name: 'appubot', title: 'AppuBot', version: this.ctx.deps.version || '0.0.0' }, capabilities: { experimentalApi: true } });
      call.rpc.write({ method: 'initialized' });
      const account = await call.rpc.ask<{ account?: unknown; requiresOpenaiAuth?: boolean }>('account/read', { refreshToken: false });
      if (!account?.account && account?.requiresOpenaiAuth !== false) throw new RpcError('unavailable', t('main.liveCall.signedOut'));
      const started = await call.rpc.ask<{ thread?: { id?: string } }>('thread/start', { ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', cwd });
      if (!started?.thread?.id) throw new Error('Codex started no thread');
      call.threadId = started.thread.id;
      await call.rpc.ask('thread/realtime/start', {
        threadId: call.threadId, outputModality: 'audio', clientManagedHandoffs: true, includeStartupContext: false,
        prompt: p.prompt, transport: { type: 'webrtc', sdp: p.sdp }, ...(voice ? { voice } : {}),
      });
      const sdp = await Promise.race([answered, new Promise<string>((_, reject) => setTimeout(() => reject(new RpcError('timeout', t('main.liveCall.noAnswer'))), CONNECT_MS))]);
      answer = null;
      this.ctx.log.info(`live call: started with ${p.name}`);
      return { callId: id, sdp };
    } catch (e) {
      answer = null;
      this.end(call, undefined, true);
      const message = errMsg(e);
      const refusal = e instanceof RpcError ? e
        : new RpcError('unavailable', (e as { code?: number }).code === -32601 ? t('main.liveCall.oldCodex', { min: LIVE_CALL_MIN_CODEX }) : friendly(message));
      const http = httpStatusOf(message);
      this.ctx.log.warn(`live call: not started${http ? ` (status ${http})` : ''}: ${refusal.message}`);
      throw refusal;
    }
  }

  /** the chat a call (live or ended) is in, while it is this computer's call */
  threadOfCall(callId: string): string | undefined { return this.call?.id === callId ? this.call.threadId : undefined; }

  /** has the call's voice say `text` */
  async speak(callId: string, text: string): Promise<{ ok: true }> {
    const call = this.live(callId);
    await call.rpc.ask('thread/realtime/appendSpeech', { threadId: call.threadId, text });
    return { ok: true };
  }

  async stop(callId: string): Promise<{ ok: true }> {
    const call = this.call;
    if (!call || call.id !== callId || call.ended) return { ok: true };
    await call.rpc.ask('thread/realtime/stop', { threadId: call.threadId }, 3000).catch(() => undefined);
    this.end(call, undefined);
    return { ok: true };
  }

  shutdown(): void {
    this.end(this.call, undefined);
  }

  private live(callId: string): Call {
    const call = this.call;
    if (!call || call.id !== callId || call.ended) throw new RpcError('not_found', t('main.liveCall.ended'));
    return call;
  }

  /** ends a call once: its Codex stops and its caller hears why (an error, or a plain end) */
  private end(call: Call | null, why: string | undefined, error = false): void {
    if (!call || call.ended) return;
    call.ended = true;
    clearTimeout(call.timer);
    if (this.call === call) this.call = null;
    killTree(call.child);
    if (call.threadId) {
      this.emit({ callId: call.id, kind: error ? 'error' : 'closed', ...(why ? { text: why } : {}) }, call);
      this.ctx.log.info(`live call: ended${why ? ` (${why})` : ''}`);
    }
  }

  private emit(e: LiveCallEvent, call?: Call): void {
    if (call?.on) { try { call.on(e); } catch (err) { this.ctx.log.warn('live call: listener failed', errMsg(err)); } return; }
    this.ctx.bus.emit('liveCall.event', e);
  }

  /** the Codex CLI to run, as the Codex agent of this scope runs it (its env, its login home), or none */
  private async cli(scope: string): Promise<CodexCli | undefined> {
    const own = this.ctx.deps.liveCodex;
    if (own) return own;
    const spec = this.ctx.runtime.getProviders().find((s) => s.id === 'codex');
    if (!spec) return undefined;
    const base = this.ctx.deps.homeDir ? { PATH: process.env.PATH, HOME: this.ctx.deps.homeDir } : process.env;
    let env = mergeEnv([withPath(base, await getPathString()), spec.env, this.ctx.s.providers.secretEnv(spec.id, scope)]);
    const home = this.ctx.s.logins.homeOf(scope);
    if (home) env = applyLoginHome(env, home, Object.values(PROFILE_HOME_ENV), !!spec.profile);
    const command = await adapterCli(spec, env);
    return command ? { command, args: [], env } : undefined;
  }

  private version(cli: CodexCli): Promise<string | undefined> {
    return new Promise((resolve) => {
      const launch = launchSpec(cli.command, [...cli.args, '--version'], process.platform, cli.env);
      let out = '';
      const child = spawn(launch.command, launch.args, { env: cli.env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
      const timer = setTimeout(() => { killTree(child); resolve(undefined); }, 8000);
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (d: string) => { out += d; });
      child.on('error', () => { clearTimeout(timer); resolve(undefined); });
      child.on('close', () => { clearTimeout(timer); resolve(codexVersionOf(out)); });
    });
  }

  /**
   * What a short-lived app-server says of this sign-in: its account (null: signed out; undefined: it didn't say) and
   * the voices a call can be given (`takesVoice`): those of the kind of call started here, Codex's `v1`.
   */
  private async probe(cli: CodexCli, takesVoice: boolean): Promise<{ account: { planType?: string } | null | undefined; voices: string[] }> {
    const launch = launchSpec(cli.command, [...cli.args, 'app-server'], process.platform, cli.env);
    const child = spawn(launch.command, launch.args, { env: cli.env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
    child.on('error', () => undefined);
    const rpc = new Rpc(child, () => undefined);
    try {
      await rpc.ask('initialize', { clientInfo: { name: 'appubot', title: 'AppuBot', version: this.ctx.deps.version || '0.0.0' }, capabilities: { experimentalApi: true } }, 8000);
      rpc.write({ method: 'initialized' });
      const read = await rpc.ask<{ account?: { planType?: unknown } | null; requiresOpenaiAuth?: boolean }>('account/read', { refreshToken: false }, 8000).catch(() => undefined);
      const account = !read ? undefined
        : read.account ? { ...(typeof read.account.planType === 'string' ? { planType: read.account.planType } : {}) }
          : read.requiresOpenaiAuth === false ? undefined : null;
      if (!takesVoice) return { account, voices: [] };
      const r = await rpc.ask<{ voices?: Record<string, unknown> }>('thread/realtime/listVoices', {}, 8000);
      const v1 = r?.voices?.v1;
      const list = (Array.isArray(v1) ? v1 : []).filter((x): x is string => typeof x === 'string' && LiveVoice.safeParse(x).success);
      return { account, voices: [...new Set(list)] };
    } finally {
      rpc.failAll(new Error('closed'));
      killTree(child);
    }
  }
}

/** Whether a ChatGPT plan (`account/read`'s `planType`) has realtime voice: the free plan's start is refused (404). */
export function planHasRealtime(planType: string | undefined): boolean {
  return planType?.toLowerCase() !== 'free';
}

/** the HTTP status in a refusal (`unexpected status 404 Not Found …`), for the log */
export function httpStatusOf(message: string): number | undefined {
  const m = /\bstatus:? ([45]\d\d)\b/i.exec(message) ?? /\b([45]\d\d) [A-Z][a-z]/.exec(message);
  return m ? Number(m[1]) : undefined;
}

/** what Codex's refusal means for the person */
export function friendly(message: string): string {
  if (/\b401\b|unauthori[sz]ed|not logged in|login required/i.test(message)) return t('main.liveCall.signedOut');
  if (/\b403\b|forbidden/i.test(message)) return t('main.liveCall.notIncluded');
  if (/\b40[24]\b|payment required|upgrade your plan/i.test(message)) return t('main.liveCall.paidPlan');
  if (/\b429\b|rate limit|usage limit/i.test(message)) return t('main.liveCall.limit');
  return t('main.liveCall.failed', { error: message.split('\n')[0]!.slice(0, 200) || 'Codex stopped' });
}
