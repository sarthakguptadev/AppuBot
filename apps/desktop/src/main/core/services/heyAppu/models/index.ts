/**
 * Which models Hey Appu plans and checks with (`ModelResolver`, contracts.ts), picked in Settings › Hey Appu with
 * chat's model picker (`settings.heyAppu.planner` / `fastCheck`, absent: Automatic) and checked when a run starts the
 * way chat checks a pick: the agent installed, on and signed in, and the model in its catalog. A pick that fails the
 * check falls back for that run and the setting stays.
 *
 * - Fast paths: AppuBot AI (our cloud, the plan's credit), an Anthropic key (Messages API), an OpenAI key, an xAI key,
 *   OpenRouter, Groq and Google keys and the custom model servers (OpenAI's chat API).
 * - Slow paths, on what the person is already signed in to: a Claude subscription (`claude -p`, claudeCli.ts), the
 *   ChatGPT plan (a warm Codex app-server), and any other agent through its own session (agentSession.ts: Grok,
 *   OpenCode, Cursor, Copilot…). Each can plan and, through `plannerDecider`, answer the fast checks but risk.
 * - Automatic: AppuBot AI's Haiku when the plan can pay, else the first fast option the person has (an Anthropic key,
 *   an OpenAI key, an OpenRouter key); with none, the models they already have, Slow: the bots' default (Settings ›
 *   Models), then the ChatGPT plan (even with Codex switched off for the bots), then every other agent signed in. Only
 *   with none of those does nothing plan, and the island says so with a sign-in fix.
 * - Fallback, per run: planner = the pick (or Automatic's list) → AppuBot AI's Haiku → an Anthropic key's Haiku; fast
 *   checks = the pick → AppuBot AI's Haiku → the offline rules (which only ever ask more).
 * - Never widen: a model whose company hasn't been agreed to (`settings.heyAppu.consent`) is left out, and named in
 *   `needsConsent` so the island can ask; a failed model never changes what the gate allows.
 */
import { APPUBOT_AI_DEFAULT_MODEL, APPUBOT_AI_PROVIDER_ID, HEY_APPU_TIMEOUTS, heyAppuCompany, heyAppuPickSupport, providerBase, type HeyAppuModelPick, type HeyAppuPickSupport, type HeyAppuPlanRequest, type HeyAppuSettings, type HeyAppuUsage } from '@appubot/protocol';
import { join } from 'node:path';
import type { CloudLane } from '../cloudLane';
import { createDecider } from '../decider';
import { cloudDecider } from '../decider/cloud';
import { anthropicKeyDecider } from '../decider/anthropicKey';
import { offlineDecider, type OfflineRiskScorer } from '../decider/offline';
import { DecisionUnavailable, PlannerError, type Decider, type ModelChoice, type ModelResolver, type PlanDelta, type PlannerModel } from '../contracts';
import { AnthropicKeyPlanner } from './anthropicKey';
import { AppubotAiPlanner } from './appubotAi';
import { claudeApiModel, openCodeModel } from './catalog';
import { AgentSessionPlanner, type AgentTurns } from './agentSession';
import { ClaudeCliPlanner } from './claudeCli';
import { CodexAppServerPlanner } from './codexAppServer';
import { OpenAiCompatiblePlanner, isLocalUrl } from './openaiCompatible';
import { openaiDecisionsDecider } from './openaiDecisions';
import { SLOW_CHECK_MS, plannerDecider } from './plannerDecider';
import { xaiPlanner } from './xai';
import type { ProgramCli } from './process';

export const OPENAI_API = 'https://api.openai.com/v1';
export const OPENROUTER_API = 'https://openrouter.ai/api/v1';
export const GROQ_API = 'https://api.groq.com/openai/v1';
export const GOOGLE_OPENAI_API = 'https://generativelanguage.googleapis.com/v1beta/openai';
/** OpenRouter's model when Automatic falls to an OpenRouter key */
export const OPENROUTER_DEFAULT_MODEL = 'google/gemini-3.1-flash-lite';

/** An agent as Settings lists it (the parts the check reads). */
export interface AgentState { id: string; name?: string; installed: boolean; enabled: boolean; auth?: { state?: string }; authStatus?: string }

export interface ModelDeps {
  settings(): HeyAppuSettings;
  agents(): readonly AgentState[];
  /** the keys saved for an agent's login (never on the wire) */
  secretEnv(agentId: string): Record<string, string> | undefined;
  /** whether the agent's catalog has the model; undefined when its catalog isn't read yet */
  inCatalog(agentId: string, modelId: string): boolean | undefined;
  /** the agent's own default model, when its catalog says */
  defaultModel?(agentId: string): string | undefined;
  /** AppuBot AI's lane; null signed out */
  lane: CloudLane | null;
  /** a custom model server by the provider key OpenCode knows it as, with its key */
  endpoint?(providerKey: string): { baseUrl: string; apiKey?: string; name?: string } | undefined;
  /** the agent's CLI as its sessions run it (its env, keys and login home) */
  codexCli?(providerId: string): Promise<ProgramCli | undefined>;
  claudeCli?(providerId: string): Promise<ProgramCli | undefined>;
  /** a session of any agent, for the ones planned with through their own session */
  agentTurns?: AgentTurns;
  /** the model new bots start on (Settings › Models): Automatic's first slow choice */
  botsDefault?(): HeyAppuModelPick | undefined;
  /** where the warm programs run (an empty folder) */
  workDir: string;
  /** the gate's offline risk score, under every fast check */
  offlineRisk?: OfflineRiskScorer;
  fetch?: typeof fetch;
  version?: string;
}

/** What the picker shows for an agent's model before any key is looked at (protocol's table, shared with Settings). */
export const pickSupport = heyAppuPickSupport;
export type PickSupport = HeyAppuPickSupport;

/** a local server's company: the screen stays here, so no consent is asked */
export const THIS_COMPUTER = 'This computer';

const signedIn = (a: AgentState | undefined): boolean => !!a && a.installed && a.auth?.state !== 'logged_out' && a.authStatus !== 'needs_auth';

/** OpenCode's own key for a provider it reaches (`openrouter`, `groq`, `google`) */
const OPENCODE_KEYS: Record<string, { env: string[]; baseUrl: string }> = {
  openrouter: { env: ['OPENROUTER_API_KEY'], baseUrl: OPENROUTER_API },
  groq: { env: ['GROQ_API_KEY'], baseUrl: GROQ_API },
  google: { env: ['GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY'], baseUrl: GOOGLE_OPENAI_API },
  openai: { env: ['OPENAI_API_KEY'], baseUrl: OPENAI_API },
  xai: { env: ['XAI_API_KEY'], baseUrl: 'https://api.x.ai/v1' },
};

/**
 * A picked agent and model as a planner, or why it can't be one now. \`switchedOff\`: an agent switched off for the bots
 * still counts (Automatic's signed-in ChatGPT plan).
 */
export async function plannerFor(pick: HeyAppuModelPick, deps: ModelDeps, switchedOff = false): Promise<{ model: PlannerModel } | { reason: string }> {
  const { providerId, modelId } = pick;
  const base = providerBase(providerId);
  const f = deps.fetch ? { fetch: deps.fetch } : {};
  if (providerId === APPUBOT_AI_PROVIDER_ID) {
    if (!deps.lane) return { reason: 'signed-out' };
    if (modelId && claudeApiModel(modelId) !== APPUBOT_AI_DEFAULT_MODEL && !/^claude-(haiku|sonnet)-/.test(claudeApiModel(modelId))) return { reason: 'not-allowed' };
    return { model: new AppubotAiPlanner(deps.lane, modelId) };
  }
  const agent = deps.agents().find((a) => a.id === providerId);
  if (!agent || !agent.installed || (!agent.enabled && !switchedOff)) return { reason: 'not-installed' };
  if (modelId && deps.inCatalog(providerId, modelId) === false) return { reason: 'not-in-catalog' };
  const env = deps.secretEnv(providerId) ?? {};
  /** the agent itself, through its own session: Slow */
  const viaAgent = (): { model: PlannerModel } | { reason: string } => {
    if (!signedIn(agent)) return { reason: 'signed-out' };
    if (!deps.agentTurns) return { reason: 'no-fast-path' };
    const label = agent.name ?? base;
    return { model: new AgentSessionPlanner({ providerId, ...(modelId ? { modelId } : {}), label, company: heyAppuCompany(providerId, modelId) ?? THIS_COMPUTER, open: deps.agentTurns, cwd: join(deps.workDir, 'agent') }) };
  };
  if (base === 'claude-code') {
    if (env.ANTHROPIC_API_KEY) return { model: new AnthropicKeyPlanner({ apiKey: env.ANTHROPIC_API_KEY, model: modelId, ...f }) };
    if (!signedIn(agent) || !deps.claudeCli) return { reason: 'signed-out' };
    return { model: new ClaudeCliPlanner({ cli: () => deps.claudeCli!(providerId), cwd: join(deps.workDir, 'claude'), model: modelId ? claudeApiModel(modelId) : 'haiku' }) };
  }
  if (base === 'codex') {
    const model = modelId ?? deps.defaultModel?.(providerId);
    if (env.OPENAI_API_KEY && model) return { model: new OpenAiCompatiblePlanner({ provider: 'openai', company: 'OpenAI', baseUrl: OPENAI_API, model, apiKey: env.OPENAI_API_KEY, completionTokens: true, ...f }) };
    if (!signedIn(agent) || (!agent.enabled && !switchedOff) || !deps.codexCli) return { reason: 'signed-out' };
    return { model: new CodexAppServerPlanner({ cli: () => deps.codexCli!(providerId), cwd: join(deps.workDir, 'codex'), ...(modelId ? { model: modelId } : {}), ...(deps.version ? { version: deps.version } : {}) }) };
  }
  if (base === 'grok') {
    const model = modelId ?? deps.defaultModel?.(providerId);
    if (!env.XAI_API_KEY || !model) return viaAgent();
    return { model: xaiPlanner({ apiKey: env.XAI_API_KEY, model, ...f }) };
  }
  if (base === 'opencode') {
    const m = modelId ? openCodeModel(modelId) : undefined;
    if (!m || m.provider === 'opencode') return viaAgent();
    const known = OPENCODE_KEYS[m.provider];
    if (known) {
      const key = known.env.map((k) => env[k]).find(Boolean);
      if (!key) return viaAgent();
      return { model: new OpenAiCompatiblePlanner({ provider: m.provider, company: heyAppuCompany(providerId, modelId)!, baseUrl: known.baseUrl, model: m.model, apiKey: key, ...(m.provider === 'openai' ? { completionTokens: true } : {}), ...f }) };
    }
    const server = deps.endpoint?.(m.provider);
    if (!server) return viaAgent();
    return { model: new OpenAiCompatiblePlanner({ provider: m.provider, company: isLocalUrl(server.baseUrl) ? THIS_COMPUTER : m.provider, baseUrl: server.baseUrl, model: m.model, ...(server.apiKey ? { apiKey: server.apiKey } : {}), ...f }) };
  }
  return viaAgent();
}

/**
 * A picked agent and model as a fast check, or why not: AppuBot AI, an Anthropic key, OpenAI's Decisions; else the
 * pick's planner asked the questions (`plannerDecider`), `slow` when that planner is.
 */
export async function fastCheckFor(pick: HeyAppuModelPick, deps: ModelDeps): Promise<{ decider: Decider; company: string; slow?: boolean } | { reason: string }> {
  const base = providerBase(pick.providerId);
  if (pick.providerId === APPUBOT_AI_PROVIDER_ID) return deps.lane ? { decider: cloudDecider(deps.lane, claudeApiModel(pick.modelId)), company: 'Anthropic' } : { reason: 'signed-out' };
  const agent = deps.agents().find((a) => a.id === pick.providerId);
  if (!agent || !agent.installed || !agent.enabled) return { reason: 'not-installed' };
  const env = deps.secretEnv(pick.providerId) ?? {};
  if (base === 'claude-code' && env.ANTHROPIC_API_KEY) return { decider: anthropicKeyDecider({ apiKey: env.ANTHROPIC_API_KEY, model: claudeApiModel(pick.modelId), ...(deps.fetch ? { fetch: deps.fetch } : {}) }), company: 'Anthropic' };
  if (base === 'codex' && env.OPENAI_API_KEY) return { decider: openaiDecisionsDecider({ apiKey: env.OPENAI_API_KEY, ...(deps.fetch ? { fetch: deps.fetch } : {}) }), company: 'OpenAI' };
  const got = await plannerFor(pick, deps);
  if (!('model' in got)) return got;
  return { decider: plannerDecider(got.model), company: got.model.company, ...(got.model.slow ? { slow: true } : {}) };
}

/** Fast checks asked of each backend in turn while one can't be reached; a malformed answer stops there (it fails closed). */
export function chainDecider(backends: readonly Decider[]): Decider {
  return {
    name: backends.map((b) => b.name).join('>') || 'none',
    async decide(questions, input, signal) {
      let last: unknown = new DecisionUnavailable('No fast check is set up.');
      for (const b of backends) {
        try { return await b.decide(questions, input, signal); } catch (e) {
          if (signal.aborted || !(e instanceof DecisionUnavailable)) throw e;
          last = e;
        }
      }
      throw last;
    },
  };
}

/** errors a fallback may follow: the next model may work where this one couldn't */
const FALLBACK_CODES = new Set(['unavailable', 'auth', 'limit', 'timeout']);

/**
 * Planners tried in order for each turn: the first that answers; one that fails before it wrote anything gives way to
 * the next (`onFallback` hears which). Once a model has written, its turn is its own.
 */
export class FallbackPlanner implements PlannerModel {
  private current: PlannerModel;
  constructor(private readonly chain: readonly PlannerModel[], private onFallback?: (to: PlannerModel, from: PlannerModel, error: PlannerError) => void) {
    if (!chain.length) throw new PlannerError('unavailable', 'No model can plan right now.');
    this.current = chain[0]!;
  }
  get id(): string { return this.current.id; }
  get label(): string { return this.current.label; }
  get company(): string { return this.current.company; }
  get space() { return this.current.space; }
  get slow(): boolean | undefined { return this.current.slow; }
  /** the model the last turn ran on */
  get active(): PlannerModel { return this.current; }
  warm(): Promise<void> { return this.chain[0]!.warm(); }
  usage(): HeyAppuUsage | undefined { return this.current.usage?.(); }
  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string | PlanDelta> {
    let error: PlannerError | undefined;
    for (let i = 0; i < this.chain.length; i++) {
      const model = this.chain[i]!;
      if (error) this.onFallback?.(model, this.chain[i - 1]!, error);
      this.current = model;
      let wrote = false;
      try {
        for await (const piece of model.plan(request, signal)) { wrote = true; yield piece; }
        return;
      } catch (e) {
        if (signal.aborted || wrote || !(e instanceof PlannerError) || !FALLBACK_CODES.has(e.code)) throw e;
        error = e;
      }
    }
    throw error ?? new PlannerError('unavailable', 'No model can plan right now.');
  }
  close(): void { for (const m of this.chain) m.close(); }
}

export interface ResolvedModels extends ModelChoice {
  /** companies a model was left out for, the person not having agreed yet that they may see the screen */
  needsConsent: string[];
  /** why the person's own pick isn't used this run (it stays saved) */
  pickProblem?: string;
}

/** how many slow models Automatic tries in a turn before it gives up */
const AUTOMATIC_SLOW_MAX = 3;
/** the order Automatic tries the agents in after the bots' default; the rest after, as Settings lists them */
const AGENT_ORDER = ['claude-code', 'codex', 'grok', 'opencode', 'cursor', 'copilot'];
const rank = (id: string) => { const i = AGENT_ORDER.indexOf(providerBase(id)); return i < 0 ? AGENT_ORDER.length : i; };

/** the person's keys, read for the fallbacks */
function anthropicKey(deps: ModelDeps): string | undefined {
  return deps.agents().filter((a) => providerBase(a.id) === 'claude-code' && a.installed && a.enabled).map((a) => deps.secretEnv(a.id)?.ANTHROPIC_API_KEY).find(Boolean);
}

export class HeyAppuModels implements ModelResolver {
  /** the pick each of Automatic's slow models was made from, so its fast checks can be asked of the same agent */
  private picks = new WeakMap<PlannerModel, { pick: HeyAppuModelPick; switchedOff: boolean }>();
  constructor(private deps: ModelDeps) {}

  /**
   * Automatic's planners, in order: AppuBot AI when the plan can pay, else the first fast option the person has; with
   * none, the models they already have (Slow): the bots' default, the ChatGPT plan, then the other agents signed in.
   */
  private async automatic(laneReady: boolean): Promise<PlannerModel[]> {
    const d = this.deps;
    if (d.lane && laneReady) return [new AppubotAiPlanner(d.lane)];
    const key = anthropicKey(d);
    if (key) return [new AnthropicKeyPlanner({ apiKey: key, ...(d.fetch ? { fetch: d.fetch } : {}) })];
    const on = d.agents().filter((a) => a.installed && a.enabled);
    for (const agent of on.filter((a) => providerBase(a.id) === 'codex' && d.secretEnv(a.id)?.OPENAI_API_KEY)) {
      const got = await plannerFor({ providerId: agent.id }, d); if ('model' in got) return [got.model];
    }
    const openCode = on.find((a) => providerBase(a.id) === 'opencode' && d.secretEnv(a.id)?.OPENROUTER_API_KEY);
    if (openCode) { const got = await plannerFor({ providerId: openCode.id, modelId: `openrouter/${OPENROUTER_DEFAULT_MODEL}` }, d); if ('model' in got) return [got.model]; }

    const out: PlannerModel[] = [];
    const tried = new Set<string>();
    const add = async (pick: HeyAppuModelPick, switchedOff = false) => {
      if (out.length >= AUTOMATIC_SLOW_MAX || tried.has(pick.providerId)) return;
      tried.add(pick.providerId);
      const got = await plannerFor(pick, d, switchedOff);
      if ('model' in got) { out.push(got.model); this.picks.set(got.model, { pick, switchedOff }); }
    };
    const own = d.botsDefault?.();
    if (own) await add(own);
    // the ChatGPT plan: a Codex signed in, on for the bots first, else one switched off for them
    const codex = d.agents().filter((a) => providerBase(a.id) === 'codex' && signedIn(a)).sort((a, b) => Number(b.enabled) - Number(a.enabled))[0];
    if (codex) await add({ providerId: codex.id }, true);
    for (const agent of [...on].sort((a, b) => rank(a.id) - rank(b.id))) if (signedIn(agent)) await add({ providerId: agent.id });
    return out;
  }

  private async laneReady(): Promise<boolean> {
    if (!this.deps.lane) return false;
    try { return (await this.deps.lane.token()).ready !== false; } catch { return false; }
  }

  async resolve(): Promise<ResolvedModels> {
    const d = this.deps;
    const s = d.settings();
    const consented = new Set(s.consent.map((c) => c.company.toLowerCase()));
    const ok = (company: string) => company === THIS_COMPUTER || consented.has(company.toLowerCase());
    const needsConsent = new Set<string>();
    const ready = await this.laneReady();
    let pickProblem: string | undefined;

    // the planner: the pick (or Automatic), then AppuBot AI's Haiku, then an Anthropic key's Haiku
    const chain: PlannerModel[] = [];
    // Automatic's slow models after its first: used only where the person already agreed, never asked about
    const spares = new Set<PlannerModel>();
    if (s.planner) {
      const got = await plannerFor(s.planner, d);
      if ('model' in got) chain.push(got.model); else pickProblem = got.reason;
    } else {
      const auto = await this.automatic(ready);
      for (const m of auto.slice(1)) spares.add(m);
      chain.push(...auto);
    }
    if (d.lane && ready) chain.push(new AppubotAiPlanner(d.lane));
    const key = anthropicKey(d);
    if (key) chain.push(new AnthropicKeyPlanner({ apiKey: key, ...(d.fetch ? { fetch: d.fetch } : {}) }));
    const planners: PlannerModel[] = [];
    for (const m of chain) {
      if (planners.some((p) => p.id === m.id)) { m.close(); continue; }
      if (!ok(m.company)) { if (!spares.has(m)) needsConsent.add(m.company); m.close(); continue; }
      planners.push(m);
    }

    // the fast checks: the pick, then AppuBot AI's Haiku, then the offline rules
    const checks: Decider[] = [];
    let slowChecks = false;
    if (s.fastCheck) {
      const got = await fastCheckFor(s.fastCheck, d);
      if ('decider' in got) {
        if (ok(got.company)) { checks.push(got.decider); slowChecks = !!got.slow; } else needsConsent.add(got.company);
      }
    } else if (!(d.lane && ready) && key) {
      if (ok('Anthropic')) checks.push(anthropicKeyDecider({ apiKey: key, ...(d.fetch ? { fetch: d.fetch } : {}) })); else needsConsent.add('Anthropic');
    } else if (!(d.lane && ready) && planners[0]) {
      // nothing fast to check with: the model that plans answers the checks too (the done and stale ones; never risk),
      // else no run could ever be confirmed done
      const from = s.planner && !pickProblem ? { pick: s.planner, switchedOff: false } : this.picks.get(planners[0]);
      const got = from ? await plannerFor(from.pick, d, from.switchedOff) : undefined;
      if (got && 'model' in got) { checks.push(plannerDecider(got.model)); slowChecks = !!got.model.slow; }
    }
    if (d.lane && ready) { if (ok('Anthropic')) checks.push(cloudDecider(d.lane)); else needsConsent.add('Anthropic'); }
    const offline = offlineDecider(d.offlineRisk ? { risk: d.offlineRisk } : {});
    const decider = createDecider({ ...(checks.length ? { primary: chainDecider(checks) } : {}), offline, ...(slowChecks ? { timeouts: { riskMs: HEY_APPU_TIMEOUTS.riskMs, checkMs: SLOW_CHECK_MS } } : {}) });


    const first = planners[0];
    const own = s.planner && first && !pickProblem;
    const fallback = !first ? undefined : first.demo || (s.planner && !own) ? first.label : undefined;
    return { planners, decider, ...(fallback ? { fallback } : {}), needsConsent: [...needsConsent], ...(pickProblem ? { pickProblem } : {}) };
  }
}
