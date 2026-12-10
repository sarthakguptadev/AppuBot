/**
 * The agents' upkeep at start (app.ts `startAgentUpkeep`): a Mac and an AppuBot Cloud computer as before (Claude
 * Code's setup, OpenCode's, the hourly update check, the model lists read in the background); a person's own server
 * only OpenCode's adoption, which installs nothing there (freeAgent.test.ts), and nothing that installs, updates or
 * reads an agent by itself.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startAgentUpkeep } from './app';
import type { CoreDeps } from './context';
import { HOSTED, serverCloud } from './testing/serverCore';

function upkeep(deps: Pick<CoreDeps, 'cloud'>): string[] {
  const calls: string[] = [];
  const rec = (name: string) => () => { calls.push(name); };
  startAgentUpkeep({
    agentSetup: { start: rec('agentSetup.start') },
    freeAgent: { start: rec('freeAgent.start') },
    providerUpdates: { start: rec('providerUpdates.start') },
    providers: { warmChoices: rec('providers.warmChoices') },
  } as unknown as Parameters<typeof startAgentUpkeep>[0], deps);
  return calls;
}

describe('the agents’ upkeep at start', () => {
  const asOnMain = ['agentSetup.start', 'freeAgent.start', 'providerUpdates.start', 'providers.warmChoices'];

  it('a Mac and an AppuBot Cloud computer: everything, as before', () => {
    expect(upkeep({})).toEqual(asOnMain);
    expect(upkeep({ cloud: { ...HOSTED } })).toEqual(asOnMain);
    expect(upkeep({ cloud: { ...HOSTED, host: 'a37' } })).toEqual(asOnMain);
  });

  it('a person’s own server: no agent installed, updated or read by itself', () => {
    expect(upkeep({ cloud: serverCloud() })).toEqual(['freeAgent.start']);
  });

  it('is what the core runs at start, and the only place those start', () => {
    const app = readFileSync(join(__dirname, 'app.ts'), 'utf8');
    expect(app).toContain('startAgentUpkeep(s, deps);');
    const body = app.slice(app.indexOf('export function startAgentUpkeep'));
    for (const call of ['s.agentSetup.start()', 's.freeAgent.start()', 's.providerUpdates.start()', 's.providers.warmChoices()']) {
      expect(app.split(call).length - 1, call).toBe(1);
      expect(body).toContain(call);
    }
  });
});
