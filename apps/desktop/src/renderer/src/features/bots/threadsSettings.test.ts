/**
 * Side threads' settings are the computer's, in Settings › Global, only on a computer whose hello names `threads`:
 * Agents, Model "Same as the bot", At once, Depth, Per task, Turns, Hours, Usage cap. A bot's Details have none.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SettingsSchema } from '@appubot/protocol';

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

describe('side threads\' settings', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { search: '' } }; });
  const { setState } = await import('../../lib/store');
  const botPanel = await import('./BotPanel');
  const { GlobalSection, THREAD_CAPS } = await import('../settings/sections/Global');

  it('has no card in a bot\'s Details: side threads are how every bot works', () => {
    expect('ThreadsCard' in botPanel).toBe(false);
  });

  it('shows the computer\'s caps in Settings › Global only where the computer has side threads', () => {
    setState({ settings: SettingsSchema.parse({}), sideThreads: false, system: null } as never);
    expect(renderToStaticMarkup(createElement(GlobalSection))).not.toContain('Side threads');
    setState({ sideThreads: true } as never);
    const html = renderToStaticMarkup(createElement(GlobalSection));
    for (const label of ['Side threads', 'Agents', 'Any', 'Model', 'Same as the bot', 'At once', 'Depth', 'Per task', 'Turns', 'Hours', 'Usage cap']) expect(html).toContain(`>${label}<`);
    // the default usage cap (3M tokens) among its choices, and Off
    expect(THREAD_CAPS.tokens).toContain(3_000_000);
    expect(html).toContain('>3M<');
    setState({ settings: SettingsSchema.parse({ threads: { tokens: 0 } }) } as never);
    expect(renderToStaticMarkup(createElement(GlobalSection))).toContain('>Off<');
  });
});
