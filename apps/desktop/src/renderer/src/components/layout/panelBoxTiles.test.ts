// @vitest-environment happy-dom
/**
 * A bot's side panel: its rows, each a coloured tile, a name and a chevron and nothing else, and the page each opens
 * over them, with its title, a way back, Escape, and focus that goes in with it and comes back to the row, all under the
 * bot, which stays where it is.
 */
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotSchema, type SandboxComputer } from '@appubot/protocol';

const { useState } = await import('react');
vi.mock('../../features/bots/BotHero', () => ({ BotHero: () => createElement('button', { id: 'hero' }, 'Ada') }));
vi.mock('../../features/cloud/ComputerPanel', () => ({ ComputerPanel: () => null }));
vi.mock('../../features/skills/SkillsPanel', () => ({ SkillsPanel: () => 'the skills' }));
vi.mock('../../features/files/FilesPanel', () => ({ FilesPanel: () => 'the files' }));
vi.mock('../../features/bots/BotPanel', () => ({ BotPanel: () => createElement(Inner) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { setState, getState } = await import('../../lib/store');
const { useCloudLink } = await import('../../features/cloud/cloudClient');
const { useCloud } = await import('../../features/cloud/cloudAccount');
const { useCloudDesktop, closeCloudDesktop } = await import('../../features/cloud/DesktopView');
const { useSandbox } = await import('../../features/brain/brainSandbox');
const { PanelPage } = await import('./PanelPage');
const { RightPanel } = await import('./RightPanel');

/** a page that opens another over itself, as Configuration's Instructions */
function Inner(): ReactNode {
  const [open, setOpen] = useState(false);
  return [
    createElement('button', { key: 'b', id: 'instructions', onClick: (e: { currentTarget: HTMLElement }) => { e.currentTarget.focus(); setOpen(true); } }, 'Instructions'),
    createElement(PanelPage, { key: 'p', open, title: 'Instructions', onBack: () => setOpen(false), children: 'be kind' }),
  ];
}

const ada = BotSchema.parse({ id: 'ada', slug: 'ada', name: 'Ada', providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0 });
let root: Root;
let host: HTMLElement;
const $ = (sel: string) => host.querySelector<HTMLElement>(sel);
const rows = () => [...host.querySelectorAll<HTMLElement>('.panel-row')].map((r) => r.textContent);
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(400); });
const click = async (el: HTMLElement | null) => { await act(async () => el!.click()); await settle(); };
const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); }); await settle(); };
const titles = () => [...host.querySelectorAll('.panel-page-title')].map((x) => x.textContent);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  setState({ bots: [ada], groups: [], threads: [], computer: null, system: null, selectedBotId: 'ada', selectedGroupId: null, mainPage: null, rightOpen: true, rightTab: 'overview' } as never);
  useCloudLink.setState({ computer: 'local', team: undefined } as never);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(createElement(RightPanel)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  useSandbox.setState({ status: null, computers: null });
  useCloud.setState({ view: null });
  closeCloudDesktop();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('a bot’s side panel', () => {
  it('lists its pages by name, each with a picture and a colour of its own', () => {
    expect(rows()).toEqual(['Configuration', 'Skills', 'Memory', 'Routines', 'Files']);
    const tiles = [...host.querySelectorAll('.panel-tile')].map((x) => x.innerHTML);
    expect(new Set(tiles).size).toBe(5);
    expect(new Set([...host.querySelectorAll<HTMLElement>('.panel-row')].map((r) => r.style.getPropertyValue('--row-tone'))).size).toBe(5);
    expect(host.querySelectorAll('.panel-row-mark[data-rtl-mirror]')).toHaveLength(5);
  });

  it('opens a row as a page with its title, and goes back to that row', async () => {
    await click($('[data-panel-row="skills"]'));
    expect(titles()).toEqual(['Skills']);
    expect(host.textContent).toContain('the skills');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Back');
    expect($('.panel-base')!.hasAttribute('inert')).toBe(true);
    await click(document.activeElement as HTMLElement);
    expect(titles()).toEqual([]);
    expect($('.panel-base')!.hasAttribute('inert')).toBe(false);
    expect((document.activeElement as HTMLElement).dataset.panelRow).toBe('skills');
  });

  it('keeps the bot itself on top, the same one and in reach, while pages open and close under it', async () => {
    const hero = $('#hero')!;
    const there = () => $('#hero') === hero && !hero.closest('[inert]') && !hero.closest('.panel-stack');
    expect(there()).toBe(true);
    await click($('[data-panel-row="bot"]'));
    await click($('#instructions'));
    expect(titles()).toEqual(['Configuration', 'Instructions']);
    expect([...host.querySelectorAll('.panel-page')].every((x) => x.parentElement === $('.panel-stack'))).toBe(true);
    expect(there()).toBe(true);
    hero.focus();
    await escape();
    expect(titles()).toEqual(['Configuration', 'Instructions']);
    await act(async () => setState({ rightTab: 'overview' }));
    await settle();
    expect(titles()).toEqual([]);
    expect(document.activeElement).toBe(hero);
    expect(there()).toBe(true);
  });

  it('Escape goes back one page at a time, and does nothing on the panel itself', async () => {
    await click($('[data-panel-row="bot"]'));
    await click($('#instructions'));
    expect(titles()).toEqual(['Configuration', 'Instructions']);
    await escape();
    expect(titles()).toEqual(['Configuration']);
    expect(document.activeElement?.id).toBe('instructions');
    await escape();
    expect(titles()).toEqual([]);
    await escape();
    expect(getState().rightOpen).toBe(true);
  });

  it('leaves focus and Escape alone while the person is elsewhere', async () => {
    const chat = document.body.appendChild(document.createElement('textarea'));
    chat.focus();
    await act(async () => setState({ rightTab: 'files' }));
    await settle();
    expect(titles()).toEqual(['Files']);
    expect(document.activeElement).toBe(chat);
    await escape();
    expect(titles()).toEqual(['Files']);
  });
});

describe('a computer that is always there', () => {
  const sub = { status: 'active', plan: 'pro', interval: 'monthly' };
  const on = (computer: object, link: object = {}) => act(async () => {
    useCloudLink.setState({ computer: 'cloud', team: undefined, conn: 'connected', error: undefined, ...link } as never);
    useCloud.setState({ view: { signedIn: true, paired: true, account: { id: 'a', status: 'active', plan: 'pro', subscription: sub }, computer } } as never);
  });

  it('keeps its row with nobody at work on it, with no word while it is on or asleep, and opens its screen', async () => {
    await on({ state: 'running', computer: { state: 'running' } });
    expect(rows().slice(0, 2)).toEqual(['My Cloud Computer', 'Configuration']);
    await click(host.querySelector<HTMLElement>('.panel-row'));
    expect(useCloudDesktop.getState()).toMatchObject({ open: true, team: undefined });
    await on({ state: 'asleep', computer: { state: 'asleep' } }, { conn: 'idle' });
    expect(rows()[0]).toBe('My Cloud Computer');
  });

  it('says that it starts, or can’t be reached', async () => {
    await on({ state: 'provisioning' }, { conn: 'idle' });
    expect(rows()[0]).toBe('My Cloud ComputerStarting');
    await on({ state: 'running', computer: { state: 'running' } }, { conn: 'closed' });
    expect(rows()[0]).toBe('My Cloud ComputerOffline');
  });

  it('has no row on one of the person’s own servers, which has no screen to open', async () => {
    await on({ state: 'running', computer: { state: 'running' } });
    await act(async () => setState({ system: { cloud: { host: 'self' } } } as never));
    expect(rows()[0]).toBe('Configuration');
  });
});

describe('the computer a bot is at work on', () => {
  const box = (o: Partial<SandboxComputer>) => ({ id: 'c1', phase: 'ready', size: '2x4', startedAt: 1, credits: 1.42, botId: 'ada', botName: 'Ada', ...o }) as SandboxComputer;
  const has = (...computers: SandboxComputer[]) => act(async () => {
    useCloudLink.setState({ computer: 'cloud', team: undefined, conn: 'connected' } as never);
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } } as never);
    useSandbox.setState({ status: { phase: 'ready' }, computers: { computers, max: 3 } } as never);
  });

  it('is a row only while the bot uses one, never with its time, credits or size', async () => {
    await has(box({}));
    expect(rows()[0]).toBe('Configuration');
    await has(box({ busy: true }), box({ id: 'c2', botId: 'scout', busy: true }));
    expect(rows().slice(0, 2)).toEqual(['Ada’s computer', 'Configuration']);
    await has(box({ phase: 'restoring' }));
    expect(rows()[0]).toBe('Ada’s computerStarting');
    await has(box({ phase: 'none', error: { code: 'failed', message: 'It didn’t start.' } }));
    expect(rows()[0]).toBe('Configuration');
  });

  it('stays between the steps of a chat at work', async () => {
    await has(box({}));
    await act(async () => setState({ threads: [{ id: 't1', botId: 'ada', status: 'running' }] } as never));
    expect(rows()[0]).toBe('Ada’s computer');
  });
});
