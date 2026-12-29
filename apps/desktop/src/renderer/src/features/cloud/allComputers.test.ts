/**
 * Settings and one computer's pages while the sidebar shows every computer's bots (its filter on All): they are one
 * named computer's, this Mac's when opened from the app's own ways in, and what they read and what they change is
 * that same computer's, never whichever was on screen last.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Snapshot } from '@appubot/protocol';

// the window as the hold rules see it (no DOM here)
(globalThis as { document?: unknown }).document ??= { visibilityState: 'visible', hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

/** what each computer was asked, by name ('mac', 'own', a team's id) */
const calls = vi.hoisted(() => [] as { on: string; method: string; params: unknown }[]);
const mac = vi.hoisted(() => ({
  name: 'mac',
  state: 'connected',
  call: async (method: string, params: unknown) => {
    calls.push({ on: 'mac', method, params });
    if (method === 'settings.update') return { owner: 'mac', ...(params as object) };
    return null;
  },
  onAny: () => () => {},
  onState: () => () => {},
  close() {}, connect() {},
}));

vi.mock('../../lib/native', () => ({ native: () => ({ version: 'test' }) }));
vi.mock('../../lib/macName', () => ({ macName: () => 'Test Mac' }));
vi.mock('../../lib/gateway', async (orig) => {
  const real = await orig<typeof import('../../lib/gateway')>();
  const onScreen = () => (real.activeComputer() === 'cloud' ? real.cloudGateway()! : (mac as unknown as import('../../lib/gateway').GatewayLike));
  return { ...real, localGateway: () => mac, gateway: onScreen, rpc: (m: never, p?: never, o?: never) => onScreen().call(m, p, o) };
});
vi.mock('./cloudAccount', async (orig) => {
  const real = await orig<typeof import('./cloudAccount')>();
  return {
    ...real,
    cloudConnection: async (team?: string) => ({ publicUrl: `https://${team ?? 'own'}.agent37.app`, token: 't', key: 'k', deviceId: 'd', hostName: 'Cloud' }),
    loadCloud: async () => real.useCloud.getState().view,
    pairCloud: async () => false,
  };
});
vi.mock('./cloudView', async (orig) => {
  const real = await orig<typeof import('./cloudView')>();
  return { ...real, canWork: () => true, cloudPhase: () => 'running' };
});

import { getState, setState, ui } from '../../lib/store';
import { activeComputer } from '../../lib/gateway';
import { updateSettings } from '../../lib/choices';
import { setCloudClientFactory, switchComputer, useCloudLink } from './cloudClient';
import { useCloud } from './cloudAccount';
import { useComputerFilter } from './computerFilter';
import type { ComputerEntry } from './computers';
import { mockCloudView } from '../../dev/mockCloud';
import { tabsNow, watchChatTabs } from '../../components/layout/chatTabState';
import { allShownNow, goesBackTo, openPageHere, openSettingsHere, pickHere, settingsPageIsComputers } from './allComputers';

/** a cloud computer's client: named by the address it was made for, its settings saying whose they are */
function fakeClient(name: string) {
  const states: ((s: string) => void)[] = [];
  const any: ((e: string, p: unknown) => void)[] = [];
  const snapshot = { bots: [{ id: `${name}-bot`, name } as never], threads: [], providers: [], devices: [], settings: { owner: name } as never, skills: [], routines: [], channels: [], system: {} as never, pendingPermissions: [] } as unknown as Snapshot;
  return {
    name, state: 'idle' as string, snapshot,
    onAny: (fn: (e: string, p: unknown) => void) => { any.push(fn); return () => {}; },
    onState: (fn: (s: string) => void) => { states.push(fn); return () => {}; },
    connect() { this.state = 'connecting'; queueMicrotask(() => { this.state = 'connected'; for (const f of states) f('connected'); for (const f of any) f('hello', snapshot); }); },
    close() { this.state = 'closed'; for (const f of states) f('closed'); },
    call: async (method: string, params: unknown) => {
      calls.push({ on: name, method, params });
      return method === 'settings.update' ? { owner: name, ...(params as object) } : {};
    },
  };
}

const settle = () => new Promise((res) => setTimeout(res, 0));
const owner = () => (getState().settings as unknown as { owner?: string } | null)?.owner;
const updatesOn = () => calls.filter((c) => c.method === 'settings.update').map((c) => c.on);
const OWN: ComputerEntry = { key: 'cloud', kind: 'cloud', name: 'AppuBot Cloud', short: 'Cloud', current: false, warn: false, pending: false, needs: false };

beforeEach(async () => {
  calls.length = 0;
  setCloudClientFactory((info) => fakeClient(new URL((info as { publicUrl: string }).publicUrl).hostname.split('.')[0]!) as unknown as import('../../lib/gateway').GatewayLike);
  useCloud.setState({ supported: true, view: mockCloudView('running') });
  useComputerFilter.setState({ key: null });
  setState({ hydrated: true, conn: 'connected', bots: [{ id: 'mac-bot', name: 'Mac' } as never], threads: [], settings: { owner: 'mac' } as never, macSettings: { owner: 'mac' } as never, convo: {}, convoLru: [], selectedBotId: null, selectedThreadId: null, selectedGroupId: null, threadPick: {}, modal: null, settingsSection: null, mainPage: null });
  // a cloud bot was opened last: the cloud computer is on screen, the sidebar showing every computer's bots
  await switchComputer('cloud');
  await settle();
  setState({ modal: null });
});
afterEach(async () => {
  ui.closeSettings();
  setState({ mainPage: null });
  await settle();
  await switchComputer('local');
  setCloudClientFactory(null);
});

describe('every computer\'s bots showing, with the cloud computer last on screen', () => {
  it('starts with the cloud computer on screen and every computer listed', () => {
    expect(activeComputer()).toBe('cloud');
    expect(owner()).toBe('own');
    expect(allShownNow()).toBe(true);
  });

  it('opens Settings on this Mac: its settings show, and a change goes to this Mac', async () => {
    openSettingsHere();
    expect(getState().settingsSection).toBe('general');
    expect(activeComputer()).toBe('local');
    expect(owner()).toBe('mac');
    await updateSettings({ chatView: 'everything' });
    expect(updatesOn()).toEqual(['mac']);
    expect(owner()).toBe('mac');
  });

  it('puts the cloud computer back once Settings closes, nothing picked', async () => {
    openSettingsHere('providers');
    expect(goesBackTo()).toBe('cloud');
    ui.closeSettings();
    await settle();
    expect(activeComputer()).toBe('cloud');
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: undefined });
    expect(owner()).toBe('own');
  });

  it('reads and writes the computer picked in Settings, and keeps it on screen after', async () => {
    openSettingsHere();
    await pickHere(OWN);
    await settle();
    expect(activeComputer()).toBe('cloud');
    expect(owner()).toBe('own');
    await updateSettings({ chatView: 'everything' });
    expect(updatesOn()).toEqual(['own']);
    expect(owner()).toBe('own');
    expect((getState().macSettings as unknown as { owner: string }).owner).toBe('mac');
    ui.closeSettings();
    await settle();
    expect(activeComputer()).toBe('cloud');
    expect(goesBackTo()).toBeNull();
  });

  it('opens a computer\'s page (Library) on this Mac and puts the cloud computer back on leaving it', async () => {
    openPageHere('library');
    expect(getState().mainPage).toBe('library');
    expect(activeComputer()).toBe('local');
    ui.closePage();
    await settle();
    expect(activeComputer()).toBe('cloud');
  });

  it('has no computer to pick on Usage (every computer added up)', () => {
    expect(settingsPageIsComputers('usage')).toBe(false);
    expect(settingsPageIsComputers('general')).toBe(true);
  });

  it('stays on this Mac when a chat is opened there meanwhile', async () => {
    openPageHere('library');
    setState({ selectedBotId: 'mac-bot' });
    setState({ mainPage: null });
    await settle();
    expect(activeComputer()).toBe('local');
  });

  it('keeps Settings opened from a cloud chat (its agents) on the cloud computer', () => {
    ui.openSettings('providers');
    expect(activeComputer()).toBe('cloud');
    expect(owner()).toBe('own');
  });
});

describe('one computer picked in the sidebar', () => {
  it('opens Settings on that computer', async () => {
    useComputerFilter.setState({ key: 'cloud' });
    openSettingsHere();
    expect(activeComputer()).toBe('cloud');
    await updateSettings({ chatView: 'everything' });
    expect(updatesOn()).toEqual(['own']);
  });
});

describe('with the open tabs kept for each computer', () => {
  let stop: () => void;
  beforeEach(async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
    await switchComputer('local');
    setState({ bots: [{ id: 'mac-bot', name: 'Mac' } as never], selectedBotId: 'mac-bot', mainPage: null });
    stop = watchChatTabs();
    await settle();
    await switchComputer('cloud');
    await settle();
    setState({ selectedBotId: 'own-bot', modal: null });
    await settle();
  });
  afterEach(() => { stop(); vi.unstubAllGlobals(); });

  it('keeps Settings up on this Mac, its own tab waiting behind, and then puts the cloud\'s back', async () => {
    openSettingsHere();
    await settle();
    expect(getState().settingsSection).toBe('general');
    expect(activeComputer()).toBe('local');
    expect(tabsNow().on).not.toBeNull();
    ui.closeSettings();
    await settle();
    expect(activeComputer()).toBe('cloud');
    expect(getState().selectedBotId).toBe('own-bot');
  });

  it('keeps every page of one computer\'s up on this Mac', async () => {
    for (const page of ['search', 'dashboard', 'library', 'planning', 'workflows', 'marketplace'] as const) {
      openPageHere(page);
      await settle();
      expect([getState().mainPage, activeComputer()], page).toEqual([page, 'local']);
      ui.closePage();
      await settle();
      expect(activeComputer(), page).toBe('cloud');
    }
  });

  it('shows the tab of the computer picked in Settings once Settings closes', async () => {
    openSettingsHere();
    await settle();
    await pickHere({ ...OWN, key: 'local', kind: 'local' });
    await settle();
    ui.closeSettings();
    await settle();
    expect([activeComputer(), getState().selectedBotId]).toEqual(['local', 'mac-bot']);
  });
});
