/**
 * Each agent's model catalog (protocol `modelCatalog.ts`): the models the agent offers, each with its options (its
 * reasoning levels and their default, its switches). What a session lists is turned into the catalog by protocol
 * `agentModels.ts`: Claude Code's models (its profiles' and AppuBot AI's too) take their options from the bundled
 * catalog, Codex's and any other agent's from what the agent reported for each model.
 *
 * Agents list their models in a session, and most report effort levels only for the session's current model. So a read
 * opens a short session of the agent's own in an empty folder, takes its model list, then switches once to each model
 * whose levels aren't known yet to read them (in batches; an agent too slow for a batch keeps the rest for its next
 * read), and closes the session. Levels an agent advertises up front (Grok) are taken as they are. Running chats teach
 * it as well: whenever a session reports a model's levels, they replace what was kept for that model.
 *
 * What was read is kept on disk (`model-catalog.json`), the levels only for the agent version that reported them: a new
 * version reads them again. Pickers get the kept catalog at once; an open picker reads an agent again when its catalog
 * is over five minutes old (`CATALOG_STALE_MS`), and a failed read keeps what was there with the reason. A refresh the
 * user asks for (`force`) reads every model's levels again, so a level kept wrong doesn't outlive it. A read that
 * lists no models is no answer: it isn't kept, and the agent is read again next time. An agent with no list of its own yet
 * shows a chat's list, else the models it's known to offer (`knownModels`), and its levels fall back to the known ones.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG_STALE_MS, agentChoices, agentModels, claudeCatalogHasModel, findCatalogModel, knownModels, modelRoute, providerBase, type AgentCatalog, type AgentModels, type CatalogModel, type Provider, type SessionModel } from '@appubot/protocol';
import type { ProviderOptionDescriptor, ServerProviderModel } from '@appubot/protocol';
import { acpRegistryCurrentModelOptions, acpRegistryLearnedModelOptionsBinding, makeAcpRegistryLearnedModelOptionsStore, providerModes, withAcpRegistryLearnedModelOptions, type AcpRegistryLearnedModelOptionsStore, type SessionInfo } from '@appubot/agent-runtime';
import type { CoreCtx } from '../context';
import { errMsg } from '../util';

const FILE = 'model-catalog.json';
/** the file's shape: a kept catalog of another shape is read again */
const FORMAT = 1;
const READ_TIMEOUT_MS = 45_000;
/** how long OpenCode's full model list may take after its session starts (it sends the rest as a config update) */
const OPENCODE_MODELS_WAIT_MS = 6000;
/** models opened per batch while reading their levels, and how long a batch may take */
const DISCOVERY_BATCH = 24;
const DISCOVERY_BATCH_MS = 30_000;
/** how long putting the read's session back on its first model may take */
const RESTORE_MS = 5000;
/** how long a model switch may take to bring that model's levels when its answer didn't carry them */
const SWITCH_SETTLE_MS = 1500;
/** how soon an agent is read again when its last read didn't get to every model's levels */
const UNREAD_RETRY_MS = 60_000;
/** how often the pickers hear of the models read so far while a read goes on */
const PROGRESS_MS = 400;

interface Levels { efforts: SessionModel[]; defaultEffort?: string }
interface Kept {
  /** the agent's version its levels were read from (null: it didn't say) */
  version: string | null;
  checkedAt: number;
  models: SessionModel[];
  defaultModelId?: string;
  modes: SessionModel[];
  /** each model's levels, by model id */
  levels: Record<string, Levels>;
  /** what the models that say so up front offer beside their levels, by model id (an agent without a catalog of its own) */
  stated?: Record<string, ProviderOptionDescriptor[]>;
  /** the options its sessions stated for each model they ran, as the learned-options store keeps them */
  learned?: string;
  error?: string;
}

/** What a session says that the catalog keeps. */
type Learnt = Pick<SessionInfo, 'providerId' | 'efforts' | 'effortsModelId' | 'modelEfforts'> & Partial<Pick<SessionInfo, 'currentModelId' | 'optionDescriptors' | 'modelOptionIds' | 'modelsFromModelSelect' | 'modelCapabilities'>>;

/** Claude Code and Codex take their models' options from catalogs of their own (protocol `agentModels.ts`). */
const hasOwnCatalog = (id: string): boolean => providerBase(id) === 'claude-code' || providerBase(id) === 'codex';
const sameLevels = (a: Levels | undefined, b: Levels): boolean => !!a && a.defaultEffort === b.defaultEffort && JSON.stringify(a.efforts) === JSON.stringify(b.efforts);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ModelCatalog {
  private kept: Record<string, Kept> | null = null;
  private reads = new Map<string, Promise<void>>();
  private learnedStores = new Map<string, AcpRegistryLearnedModelOptionsStore>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private warmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ctx: CoreCtx) {}

  /** The catalogs of these agents (all installed and switched on), reading again those that are `stale` or `force`d. */
  get(ids?: string[], refresh?: 'stale' | 'force'): AgentCatalog[] {
    const providers = this.ctx.s.providers.list();
    const targets = ids ?? providers.filter((p) => p.installed && p.enabled).map((p) => p.id);
    // a forced read starts over: the levels kept for each model are read again too
    if (refresh) for (const id of targets) if (this.wantsRead(providers.find((p) => p.id === id), refresh)) void this.read(id, refresh === 'force');
    const threads = this.ctx.s.threads.list({ limit: 10_000 });
    return targets.map((id) => this.view(id, providers.find((p) => p.id === id), threads));
  }

  /** What to send an agent for a model: the id its session lists for it (`opus` for Opus 5.5), else the id as it is. */
  routeFor(id: string, modelId: string): string {
    return modelRoute(this.models(id).routes, modelId);
  }

  /** An agent's model by its id or any id it answers to ('' is the model a chat starts on), with its options. */
  model(id: string, modelId: string | undefined): CatalogModel | undefined {
    return findCatalogModel(this.models(id).models, modelId);
  }

  /** What a session reports teaches the catalog: the levels of the model they were reported for, and what else it states for that model. */
  learn(info: Learnt): void {
    const k = this.store()[info.providerId];
    if (!k) return;
    let changed = false;
    const set = (modelId: string, next: Levels) => {
      const cur = k.levels[modelId];
      const merged = { efforts: next.efforts, ...(next.defaultEffort ?? cur?.defaultEffort ? { defaultEffort: next.defaultEffort ?? cur?.defaultEffort } : {}) };
      if (sameLevels(cur, merged)) return;
      k.levels[modelId] = merged;
      changed = true;
    };
    for (const [modelId, l] of Object.entries(info.modelEfforts ?? {})) set(modelId, l);
    if (info.effortsModelId) set(info.effortsModelId, { efforts: info.efforts });
    if (this.learnOptions(info, 'live')) changed = true;
    if (!changed) return;
    this.saveSoon();
    // an open picker shows what the chat just taught
    this.ctx.bus.emit('providers.catalog', this.get([info.providerId]));
  }

  /**
   * Keep what a session states for its current model beside its levels (an agent's own choices), and what its models
   * say up front. A running chat's word replaces what was kept; a read's only fills a model nothing has reported yet.
   * True when something changed.
   */
  private learnOptions(info: Learnt, source: 'live' | 'discovered'): boolean {
    const k = this.store()[info.providerId];
    if (!k || hasOwnCatalog(info.providerId)) return false;
    let changed = false;
    if (info.modelCapabilities) {
      const stated = { ...k.stated, ...info.modelCapabilities };
      if (JSON.stringify(stated) !== JSON.stringify(k.stated ?? {})) { k.stated = stated; changed = true; }
    }
    const current = acpRegistryCurrentModelOptions({
      models: [], currentModelId: info.currentModelId ?? null, configOptions: info.optionDescriptors ?? [],
      ...(info.modelOptionIds ? { modelOptionIds: info.modelOptionIds } : {}), ...(info.modelsFromModelSelect ? { modelsFromModelSelect: true } : {}),
    });
    if (current) {
      const store = this.learnedOf(info.providerId);
      const before = store.get();
      store.learn(current.modelId, current.options, source);
      if (store.get() !== before) changed = true;
    }
    return changed;
  }

  /** The options an agent's sessions stated for each model, trusted for the agent's version they were read from. */
  private learnedOf(id: string, p = this.ctx.s.providers.list().find((x) => x.id === id)): AcpRegistryLearnedModelOptionsStore {
    let store = this.learnedStores.get(id);
    if (!store) {
      store = makeAcpRegistryLearnedModelOptionsStore({
        binding: acpRegistryLearnedModelOptionsBinding({ command: p?.command ?? id, args: p?.args ?? [], registry: p?.registry ? { id: p.registry.id } : null }),
        persistence: {
          load: () => this.store()[id]?.learned,
          save: (json) => { const k = this.store()[id]; if (k && k.learned !== json) { k.learned = json; this.saveSoon(); } },
        },
      });
      this.learnedStores.set(id, store);
    }
    store.setVersion(p?.version ?? null);
    return store;
  }

  /**
   * What an agent's models offer beside their levels, by model: what a model says up front, then what its sessions
   * stated while they ran it.
   */
  private statedOptions(id: string, p: Provider | undefined, k: Kept | undefined, listed: readonly SessionModel[]): ReadonlyMap<string, ReadonlyArray<ProviderOptionDescriptor>> {
    if (!k || hasOwnCatalog(id)) return new Map();
    const models = listed.map((m): ServerProviderModel => ({ slug: m.id, name: m.name, isCustom: false, capabilities: k.stated?.[m.id] ? { optionDescriptors: k.stated[m.id]! } : null }));
    return new Map(withAcpRegistryLearnedModelOptions({ models }, this.learnedOf(id, p).get()).models.map((m) => [m.slug, m.capabilities?.optionDescriptors ?? []]));
  }

  /** Drop an agent's catalog (its models changed: custom endpoints); the next picker reads it again. */
  forget(id: string): void {
    const all = this.store();
    this.learnedStores.delete(id);
    if (!all[id]) return;
    delete all[id];
    this.save();
  }

  /**
   * A little after launch, read every installed agent that has no catalog yet (or one from another version), one at a
   * time, so the pickers open filled.
   */
  warm(delayMs = 20_000): void {
    if (this.warmTimer) return;
    this.warmTimer = setTimeout(() => {
      this.warmTimer = null;
      void (async () => {
        for (const p of this.ctx.s.providers.list()) if (this.wantsRead(p, 'stale')) await this.read(p.id).catch(() => undefined);
      })();
    }, delayMs);
    this.warmTimer.unref?.();
  }

  stopWarm(): void {
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.warmTimer = null;
  }

  /**
   * Read an agent's catalog now (one read at a time per agent), keep it and tell the apps. `fresh` reads every model's
   * levels again instead of only those not known yet (a refresh the user asked for: whatever was kept may be wrong).
   */
  read(id: string, fresh = false): Promise<void> {
    const running = this.reads.get(id);
    if (running) return running;
    const p = this.readOnce(id, fresh).finally(() => {
      this.reads.delete(id);
      this.ctx.bus.emit('providers.catalog', this.get([id]));
    });
    this.reads.set(id, p);
    this.ctx.bus.emit('providers.catalog', this.get([id]));
    return p;
  }

  private wantsRead(p: Provider | undefined, refresh: 'stale' | 'force'): boolean {
    if (!p?.installed || !p.enabled || p.authStatus === 'not_installed') return false;
    if (refresh === 'force') return true;
    const k = this.store()[p.id];
    if (!k || !k.models.length || k.version !== (p.version ?? null)) return true;
    const age = Date.now() - k.checkedAt;
    // OpenCode says a model's levels only once the model is opened: a read that didn't get to every model goes on sooner
    return age >= CATALOG_STALE_MS || (providerBase(p.id) === 'opencode' && age >= UNREAD_RETRY_MS && k.models.some((m) => !k.levels[m.id]));
  }

  /** The agent's models as its catalog has them, from what was read (`agentModels`). */
  private models(id: string, p = this.ctx.s.providers.list().find((x) => x.id === id), threads?: ReturnType<CoreCtx['s']['threads']['list']>): AgentModels {
    const k = this.store()[id];
    // never an empty list for an agent that runs: a chat's list, else the models it's known to offer, stand in
    const chats = k?.models.length ? [] : agentChoices(threads ?? this.ctx.s.threads.list({ limit: 10_000 }), id).models;
    const listed = k?.models.length ? k.models : chats.length ? chats : knownModels(id);
    // levels read from another version of the agent may be out of date: the known ones stand in until it is read again
    const levels = k && k.version === (p?.version ?? null) ? k.levels : {};
    const stated = this.statedOptions(id, p, k, listed);
    return agentModels({
      providerId: id,
      rows: listed.map((m) => {
        // a profile not read yet (or whose read failed: a used-up account) borrows what another profile of the agent read
        const l = levels[m.id] ?? this.siblingLevels(id, p?.version ?? null, m.id);
        const options = stated.get(m.id);
        return { ...m, ...(l ? { efforts: l.efforts, ...(l.defaultEffort ? { defaultEffort: l.defaultEffort } : {}) } : {}), ...(options?.length ? { options } : {}) };
      }),
      ...(k?.defaultModelId ? { startModelId: k.defaultModelId } : {}),
    });
  }

  private view(id: string, p: Provider | undefined, threads: ReturnType<CoreCtx['s']['threads']['list']>): AgentCatalog {
    const k = this.store()[id];
    const chats = agentChoices(threads, id);
    const { models, defaultModelId } = this.models(id, p, threads);
    return {
      providerId: id,
      models,
      ...(defaultModelId ? { defaultModelId } : {}),
      modes: providerModes(id, k?.modes.length ? k.modes : chats.modes),
      checkedAt: k?.checkedAt ?? 0,
      refreshing: this.reads.has(id),
      ...(k?.error ? { error: k.error } : {}),
    };
  }

  /** A model's levels as another profile of the same agent, at the same version, read them. */
  private siblingLevels(id: string, version: string | null, modelId: string): Levels | undefined {
    const base = providerBase(id);
    for (const [other, k] of Object.entries(this.store())) {
      if (other !== id && providerBase(other) === base && k.version === version && k.levels[modelId]) return k.levels[modelId];
    }
    return undefined;
  }

  private async readOnce(id: string, fresh: boolean): Promise<void> {
    const p = this.ctx.s.providers.list().find((x) => x.id === id);
    const version = p?.version ?? null;
    const all = this.store();
    const before = all[id];
    // a signed-out agent can't start a session: starting one only fails ("Authentication required"), again at each
    // picker (2026-12-07 audit: Grok and Cursor, eight times a day); it is read once it is signed in
    if (p?.auth?.state === 'logged_out') return;
    const levels: Record<string, Levels> = !fresh && before && before.version === version ? { ...before.levels } : {};
    const cwd = join(this.ctx.paths.dataDir, 'agent-probe');
    mkdirSync(cwd, { recursive: true });
    let info: SessionInfo;
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      info = await Promise.race([
        this.ctx.runtime.createSession({ providerId: id, cwd }),
        new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('the agent took too long to start')), READ_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
    } catch (e) {
      this.ctx.log.warn(`models: could not read ${id}'s models`, errMsg(e));
      all[id] = before ? { ...before, error: errMsg(e) } : { version, checkedAt: 0, models: [], modes: [], levels: {}, error: errMsg(e) };
      this.save();
      return;
    }
    try {
      if (providerBase(id) === 'opencode' || !info.models.length) info = await this.fullModelList(info);
      if (!info.models.length) {
        // no list is no answer: what was kept stays, and the next picker reads the agent again
        this.ctx.log.warn(`models: ${id} listed no models`);
        all[id] = before ? { ...before, checkedAt: 0 } : { version, checkedAt: 0, models: [], modes: [], levels: {} };
        this.save();
        return;
      }
      // what the agent advertises up front, and the level the session started on: its first model's own default (a
      // later switch carries the previous level over on some agents, so only the first one shows a default)
      for (const [modelId, l] of Object.entries(info.modelEfforts ?? {})) levels[modelId] = l;
      if (info.effortsModelId) {
        const start = info.currentEffortId && !info.efforts.some((e) => e.id === 'default') ? info.currentEffortId : undefined;
        levels[info.effortsModelId] = { efforts: info.efforts, ...(levels[info.effortsModelId]?.defaultEffort ?? start ? { defaultEffort: levels[info.effortsModelId]?.defaultEffort ?? start } : {}) };
      }
      all[id] = { version, checkedAt: Date.now(), models: info.models, ...(info.currentModelId ? { defaultModelId: info.currentModelId } : {}), modes: info.modes, levels, ...(!fresh && before?.stated ? { stated: before.stated } : {}), ...(!fresh && before?.learned ? { learned: before.learned } : {}) };
      // a forced read starts over on what the models stated, too
      if (fresh && !hasOwnCatalog(id)) this.learnedOf(id, p).clear();
      this.learnOptions(info, 'live');
      this.save();
      await this.discover(info, levels);
      all[id] = { ...all[id]!, levels };
      this.save();
    } finally {
      void this.ctx.runtime.closeSession(info.id).catch(() => undefined);
    }
  }

  /**
   * Open each model whose levels aren't known in the read's session, a batch at a time, and keep what it reports. Only
   * for an agent that offers its models as an option: one that lists them in the session says nothing of a model's
   * options on a switch, so its levels come from the chats that run it. The session goes back to the model it started
   * on afterwards: some agents keep the last model picked as the user's default.
   */
  private async discover(info: SessionInfo, levels: Record<string, Levels>): Promise<void> {
    if (info.modelsListed) return;
    // Claude Code's models have their options in the catalog: only one it doesn't know is opened
    const inCatalog = (modelId: string) => providerBase(info.providerId) === 'claude-code' && claudeCatalogHasModel(modelId);
    // an agent that states options for its models has each one opened once for those, too
    const learned = !hasOwnCatalog(info.providerId) && info.optionDescriptors?.length ? this.learnedOf(info.providerId).get() : undefined;
    const todo = info.models.map((m) => m.id).filter((m) => (!levels[m] || (learned && !learned.has(m))) && m !== info.currentModelId && !inCatalog(m));
    let switched = false;
    let progressAt = Date.now();
    try {
      for (let i = 0; i < todo.length; i += DISCOVERY_BATCH) {
        const until = Date.now() + DISCOVERY_BATCH_MS;
        for (const modelId of todo.slice(i, i + DISCOVERY_BATCH)) {
          if (Date.now() > until) return;
          switched = true;
          const now = await this.ctx.runtime.setModel(info.id, modelId).catch(() => undefined);
          if (!now) continue;
          const read = now.effortsModelId === modelId ? now : await this.settled(info.id, modelId);
          const known = levels[modelId]?.defaultEffort;
          if (read) levels[modelId] = { efforts: read.efforts, ...(known ? { defaultEffort: known } : {}) };
          // a model that states nothing is kept as such, so it isn't opened again on the next read
          if (learned && !this.learnOptions({ ...(read ?? now), currentModelId: modelId }, 'discovered')) this.learnedOf(info.providerId).learn(modelId, [], 'discovered');
          // an open picker shows each model's levels as they are read, not all at the end
          if (Date.now() - progressAt >= PROGRESS_MS) {
            progressAt = Date.now();
            this.ctx.bus.emit('providers.catalog', this.get([info.providerId]));
          }
        }
      }
    } finally {
      if (switched && info.currentModelId) {
        await Promise.race([this.ctx.runtime.setModel(info.id, info.currentModelId).catch(() => undefined), sleep(RESTORE_MS)]);
      }
    }
  }

  /** The session once its levels are for this model (they can come a moment after the switch), else undefined. */
  private async settled(sessionId: string, modelId: string): Promise<SessionInfo | undefined> {
    const until = Date.now() + SWITCH_SETTLE_MS;
    while (Date.now() < until) {
      await sleep(100);
      const s = this.ctx.runtime.getSession(sessionId);
      if (!s) return undefined;
      if (s.effortsModelId === modelId) return s;
    }
    return undefined;
  }

  /** OpenCode answers a new session with the models it knows at once and sends the rest moments later; an agent that came with none may send them so too. */
  private async fullModelList(info: SessionInfo): Promise<SessionInfo> {
    const until = Date.now() + OPENCODE_MODELS_WAIT_MS;
    const first = JSON.stringify(info.models.map((m) => m.id));
    while (Date.now() < until) {
      await sleep(200);
      const now = this.ctx.runtime.getSession(info.id);
      if (!now) break;
      if (JSON.stringify(now.models.map((m) => m.id)) !== first) return now;
    }
    return this.ctx.runtime.getSession(info.id) ?? info;
  }

  private store(): Record<string, Kept> {
    if (!this.kept) {
      try {
        const raw = JSON.parse(readFileSync(join(this.ctx.paths.dataDir, FILE), 'utf8')) as { v?: number; agents?: Record<string, Kept> };
        this.kept = raw.v === FORMAT && raw.agents ? raw.agents : {};
      } catch { this.kept = {}; }
    }
    return this.kept;
  }

  private saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.save(); }, 2000);
    this.saveTimer.unref?.();
  }

  private save(): void {
    try { writeFileSync(join(this.ctx.paths.dataDir, FILE), JSON.stringify({ v: FORMAT, agents: this.store() })); } catch (e) { this.ctx.log.warn('models: could not save the model catalog', errMsg(e)); }
  }
}
