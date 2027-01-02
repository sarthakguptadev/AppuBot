/**
 * Hey Appu's models built from the core: the agents and their keys (`providers`), each agent's catalog, the custom
 * model servers (`endpoints`), the agents' CLIs as their sessions run them, AppuBot AI's lane on this computer's
 * sign-in, and the gate's risk words under every fast check. Everything is read when a run resolves its models, so a
 * pick, a key or a sign-in changed in Settings counts from the next run.
 */
import { join } from 'node:path';
import { PROFILE_HOME_ENV } from '@appubot/protocol';
import { adapterCli, applyLoginHome, getPathString, mergeEnv, withPath } from '@appubot/agent-runtime';
import type { CoreCtx } from '../../../context';
import { CloudLane } from '../cloudLane';
import { offlineLevel } from '../gate/words';
import { HeyAppuModels, type ModelDeps } from './index';
import type { ProgramCli } from './process';

/** the gate's risk words on a fast check's text, on 0..1 (`offlineLevel` is 0..4) */
export const gateOfflineRisk: NonNullable<ModelDeps['offlineRisk']> = (input) => offlineLevel(input.text, 5) / 4;

/** An agent's CLI with the env, keys and login home its sessions get; undefined when it isn't there. */
async function agentCli(ctx: CoreCtx, providerId: string): Promise<ProgramCli | undefined> {
  const spec = ctx.runtime.getProviders().find((s) => s.id === providerId);
  if (!spec) return undefined;
  const base = ctx.deps.homeDir ? { PATH: process.env.PATH, HOME: ctx.deps.homeDir } : process.env;
  let env = mergeEnv([withPath(base, await getPathString()), spec.env, ctx.s.providers.secretEnv(spec.id)]);
  const home = ctx.s.logins.homeOf('');
  if (home) env = applyLoginHome(env, home, Object.values(PROFILE_HOME_ENV), !!spec.profile);
  const command = await adapterCli(spec, env);
  return command ? { command, args: [], env } : undefined;
}

/** the deps as the core has them now; `lane` is null while this computer isn't signed in to AppuBot */
export function coreModelDeps(ctx: CoreCtx): ModelDeps {
  const lane = new CloudLane({ token: () => ctx.s.cloudAccount.heyAppuToken(), fetch: (input, init) => ctx.s.cloudAccount.address.fetch(input, init) });
  const catalog = (providerId: string) => ctx.s.providers.catalog.get([providerId])[0];
  return {
    settings: () => ctx.s.settings.get().heyAppu,
    agents: () => ctx.s.providers.list(),
    secretEnv: (providerId) => ctx.s.providers.secretEnv(providerId),
    inCatalog: (providerId, modelId) => {
      const c = catalog(providerId);
      if (!c?.models.length) return undefined;
      return !!ctx.s.providers.catalog.model(providerId, modelId);
    },
    defaultModel: (providerId) => catalog(providerId)?.defaultModelId,
    get lane() { return ctx.s.cloudAccount.isSignedIn() ? lane : null; },
    endpoint: (providerKey) => ctx.s.endpoints.server(providerKey),
    codexCli: (providerId) => ctx.deps.liveCodex ? Promise.resolve(ctx.deps.liveCodex) : agentCli(ctx, providerId),
    claudeCli: (providerId) => agentCli(ctx, providerId),
    workDir: join(ctx.paths.dataDir, 'hey-appu'),
    offlineRisk: gateOfflineRisk,
    version: ctx.deps.version,
  };
}

/** Hey Appu's model resolver on this computer's agents, keys, catalogs, servers and AppuBot AI. */
export function heyAppuModelsFor(ctx: CoreCtx): HeyAppuModels {
  return new HeyAppuModels(coreModelDeps(ctx));
}
