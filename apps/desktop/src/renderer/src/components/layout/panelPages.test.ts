// @vitest-environment happy-dom
/**
 * What the side panel's pages hold: Configuration without any usage, a skill opened as a page to read, a routine's row
 * with everything it can do, and a page that says so when there is nothing yet.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotSchema, RoutineSchema, SkillSchema } from '@appubot/protocol';

const asked: [string, unknown][] = [];
vi.mock('../../features/bots/BotHero', () => ({ BotHero: () => null }));
vi.mock('../../lib/actions', async (orig) => ({
  ...(await orig<typeof import('../../lib/actions')>()),
  call: async (method: string, params: { name?: string }) => {
    asked.push([method, params]);
    if (method === 'skills.list') return skills;
    if (method === 'skills.get') return { ...skills.find((k) => k.name === params.name), body: '## Steps\n\nOpen Numbers.' };
    if (method === 'routines.list') return routines;
    return null;
  },
}));
vi.mock('../../features/voice/cloudVoices', () => ({ useCloudVoices: () => ({ voices: [] }) }));
vi.mock('../../features/vault/PasswordManagers', () => ({ usePasswordManagers: () => [[]] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { setState, getState } = await import('../../lib/store');
const { useCloudLink } = await import('../../features/cloud/cloudClient');
const { RightPanel } = await import('./RightPanel');

const ada = BotSchema.parse({ id: 'ada', slug: 'ada', name: 'Ada', providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0, instructions: 'Be brief.\nAsk first.' });
const skill = (o: object) => SkillSchema.parse({ botId: 'ada', name: 'file-invoice', description: 'Files an invoice.', source: 'taught', path: '/w/SKILL.md', updatedAt: 1, createdAt: 1, ...o });
let skills = [skill({}), skill({ name: 'pdf', source: 'bundled', description: '' })];
let routines = [RoutineSchema.parse({ id: 'r1', botId: 'ada', name: 'Digest', prompt: 'Read my mail', schedule: '0 9 * * 1-5', enabled: true, deliverTo: 'notify', createdAt: 0, updatedAt: 0, lastRunAt: Date.now() - 3 * 3_600_000, lastThreadId: 't1', nextRunAt: Date.now() + 20 * 3_600_000 })];

let root: Root;
let host: HTMLElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const open = async (rightTab: string) => {
  await act(async () => setState({ rightTab } as never));
  await settle();
  return host.querySelector<HTMLElement>('.panel-page:last-of-type .panel-page-body')!;
};
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(text) || b.getAttribute('aria-label') === text)!;

beforeEach(async () => {
  asked.length = 0;
  setState({ bots: [ada], groups: [], threads: [], skills: [], routines: [], computer: null, conn: 'connected', selectedBotId: 'ada', selectedGroupId: null, mainPage: null, rightOpen: true, rightTab: 'overview', modal: null } as never);
  useCloudLink.setState({ computer: 'local', team: undefined } as never);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(createElement(RightPanel)));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; });

describe('the side panel’s pages', () => {
  it('Configuration: ends with the instructions’ first line, and has nothing on usage', async () => {
    const text = (await open('bot')).textContent!;
    expect(text).toMatch(/^Model/);
    expect(text).toMatch(/InstructionsBe brief\.$/);
    expect(text).not.toContain('Usage');
  });

  it('Skills: by name and what each does, one opened as a page with its steps, and only the bot’s own to change', async () => {
    const list = await open('skills');
    expect([...list.querySelectorAll('.panel-item')].map((x) => x.textContent)).toEqual(['file-invoiceFiles an invoice.', 'pdfBuilt-in']);
    await act(async () => button('file-invoice').click());
    await settle();
    expect([...host.querySelectorAll('.panel-page-title')].map((x) => x.textContent)).toEqual(['Skills', 'file-invoice']);
    expect(host.textContent).toContain('Open Numbers.');
    await act(async () => button('Edit skill').click());
    expect(getState().modal).toMatchObject({ kind: 'skill', botId: 'ada', name: 'file-invoice' });
    await act(async () => button('pdf').click());
    await settle();
    expect(button('Edit skill')).toBeUndefined();
  });

  it('Routines: New routine, then each with its schedule, prompt, runs and Run now', async () => {
    const page = await open('routines');
    expect(page.textContent).toMatch(/^New routine.*Digest.*Read my mail.*Next in 20h.*Last 3h ago.*Run now$/s);
    expect(page.querySelector('[role="switch"]')).not.toBeNull();
    await act(async () => button('Digest').click());
    expect(getState().modal).toMatchObject({ kind: 'routine', routineId: 'r1' });
  });

  it('says in a line what goes there while there is nothing', async () => {
    skills = []; routines = [];
    expect((await open('skills')).textContent).toBe('No skills yetTeach Ada a task, or ask it to save how it did one.');
    expect((await open('routines')).textContent).toBe('New routineNo routines yetPut Ada on a schedule.');
  });
});
