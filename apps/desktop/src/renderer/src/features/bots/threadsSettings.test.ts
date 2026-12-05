/**
 * Side threads' settings show only on a computer whose hello names `threads`: in a bot's Details a card of its own
 * (Side threads, then while on: Agents, Model "Same as the bot", At once, Depth), and in Settings › Global the
 * computer's caps (At once, Depth, Per task, Turns, Hours, Usage cap).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BotSchema, SettingsSchema, type Bot } from '@appubot/protocol';

vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

// the model picker reads its favourites from a store of its own (none on a server render): a plain trigger stands in
vi.mock('../providers/ModelPicker', async (orig) => {
  const real = await orig<typeof import('../providers/ModelPicker')>();
  const { createElement: h } = await import('react');
  return { ...real, ModelPicker: (p: { unset?: { label: string; on: boolean }; modelId: string }) => h('button', { 'data-model-picker': '' }, p.unset?.on ? p.unset.label : p.modelId) };
});

const T0 = 1_760_000_000_000;

describe('side threads\' settings', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { search: '' } }; });
  const { setState } = await import('../../lib/store');
  const { ThreadsCard, upTo } = await import('./BotPanel');
  const { GlobalSection, THREAD_CAPS } = await import('../settings/sections/Global');
  const bot = (threads?: Bot['threads']): Bot => BotSchema.parse({ id: 'b1', slug: 'appu', name: 'Appu', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0, ...(threads ? { threads } : {}) });

  it('lists the bot\'s rows while on, and only the switch while off', () => {
    setState({ settings: SettingsSchema.parse({}), providers: [], catalogs: {}, limits: [] } as never);
    const on = renderToStaticMarkup(createElement(ThreadsCard, { bot: bot() }));
    for (const label of ['Side threads', 'Agents', 'Any', 'Its own', 'Model', 'Same as the bot', 'At once', 'Depth']) expect(on).toContain(`>${label}<`);
    expect(on).toContain('aria-checked="true"');
    const off = renderToStaticMarkup(createElement(ThreadsCard, { bot: bot({ on: false, agents: 'any' }) }));
    expect(off).toContain('>Side threads<');
    expect(off).not.toContain('>Agents<');
    expect(off).not.toContain('>At once<');
  });

  it('caps a bot\'s At once and Depth at the computer\'s', () => {
    setState({ settings: SettingsSchema.parse({ threads: { atOnce: 4, depth: 2 } }) } as never);
    const shown = (b: Bot, label: string) => renderToStaticMarkup(createElement(ThreadsCard, { bot: b })).split(`aria-label="${label}"`)[1]!.match(/<span class="min-w-0 truncate tabular-nums">(\d+)</)?.[1];
    expect(shown(bot({ on: true, agents: 'own', atOnce: 2 }), 'At once')).toBe('2');
    expect(shown(bot({ on: true, agents: 'own', atOnce: 7, depth: 3 }), 'At once')).toBe('4');
    expect(shown(bot({ on: true, agents: 'own', atOnce: 7, depth: 3 }), 'Depth')).toBe('2');
    expect(shown(bot(), 'At once')).toBe('4');
    expect(upTo(3)).toEqual([1, 2, 3]);
  });

  it('shows the computer\'s caps in Settings › Global only where the computer has side threads', () => {
    setState({ settings: SettingsSchema.parse({}), sideThreads: false, system: null } as never);
    expect(renderToStaticMarkup(createElement(GlobalSection))).not.toContain('Side threads');
    setState({ sideThreads: true } as never);
    const html = renderToStaticMarkup(createElement(GlobalSection));
    for (const label of ['Side threads', 'At once', 'Depth', 'Per task', 'Turns', 'Hours', 'Usage cap']) expect(html).toContain(`>${label}<`);
    // the default usage cap (3M tokens) among its choices, and Off
    expect(THREAD_CAPS.tokens).toContain(3_000_000);
    expect(html).toContain('>3M<');
    setState({ settings: SettingsSchema.parse({ threads: { tokens: 0 } }) } as never);
    expect(renderToStaticMarkup(createElement(GlobalSection))).toContain('>Off<');
  });
});
