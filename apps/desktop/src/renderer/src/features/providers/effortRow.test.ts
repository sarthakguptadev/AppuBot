/**
 * The model picker's options column and footer: a model's effort levels with the one picked checked and its default
 * marked, its other switches under them, its speed and Ultracode in the footer, and one plain line for a model with
 * nothing to choose, never an empty list. The models are Claude Code's and OpenCode's as their catalogs have them
 * (protocol `agentModels`). And where the keys take the highlight in the list of models.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_VARIANT_CHOICE_ID, ProviderDriverKind, ProviderInstanceId, agentModels, catalogProviderModels, pickSelections, rowSelections, type ServerProviderModel } from '@appubot/protocol';
import type { TraitsSelectionInput } from '@appubot/chat-core';

const CLAUDE_CATALOG = agentModels({ providerId: 'claude-code', rows: [] });
const CLAUDE = catalogProviderModels('claude-code', CLAUDE_CATALOG);
const model = (slug: string): ServerProviderModel => CLAUDE.find((m) => m.slug === slug)!;

const lv = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
const OPENCODE = catalogProviderModels('opencode', agentModels({
  providerId: 'opencode',
  rows: [
    { id: 'opencode/big-pickle', name: 'OpenCode / Big Pickle', efforts: [] },
    { id: 'opencode/deepseek-v4.1-flash-free', name: 'OpenCode / DeepSeek V4.1 Flash Free', efforts: lv('low', 'high', 'max', 'default') },
    { id: 'cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it', name: 'Cloudflare Workers AI / Gemma 4 26B A4B IT', efforts: lv('none', 'thinking', 'default') },
    { id: 'opencode/iceman-free', name: 'OpenCode / Iceman Free' },
  ],
}));
const openCode = (slug: string): ServerProviderModel => OPENCODE.find((m) => m.slug === slug)!;

function traits(m: ServerProviderModel, pick: Parameters<typeof pickSelections>[1] = {}, agent: 'claude-code' | 'opencode' = 'claude-code'): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make(agent === 'claude-code' ? 'claudeAgent' : agent), instanceId: ProviderInstanceId.make(agent), models: [m], model: m.slug,
    modelOptions: pickSelections(m.capabilities?.optionDescriptors, pick),
  };
}

describe('options column', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }; });
  const { OptionsColumn, OptionsFooter, hasColumn } = await import('./ModelPicker');
  const render = (t: TraitsSelectionInput | null, reading = false) => renderToStaticMarkup(createElement(OptionsColumn, { traits: t, onSelect: () => undefined, onToggle: () => undefined, modelName: 'Sonnet 5.5', reading }));
  const foot = (t: TraitsSelectionInput | null) => renderToStaticMarkup(createElement(OptionsFooter, { traits: t, onSelect: () => undefined, onToggle: () => undefined }));
  const heading = (html: string) => /data-effort-heading[^>]*>([^<]*)</.exec(html)?.[1];
  const levels = (html: string) => [...html.matchAll(/data-effort-level="([^"]+)"/g)].map((m) => m[1]);
  const checked = (html: string) => [...html.matchAll(/role="radio" aria-checked="true"[^>]*data-effort-level="([^"]+)"/g)].map((m) => m[1]);
  const tabStops = (html: string) => [...html.matchAll(/data-effort-level="([^"]+)" tabindex="0"/g)].map((m) => m[1]);
  const marked = (html: string) => [...html.matchAll(/data-effort-level="([^"]+)"[^>]*>((?:(?!<\/button>).)*)<\/button>/g)].filter((m) => m[2]!.includes('Default<')).map((m) => m[1]);
  const switches = (html: string) => [...html.matchAll(/role="switch" aria-checked="(true|false)" aria-label="([^"]+)"/g)].map((m) => `${m[2]}:${m[1]}`);
  const speeds = (html: string) => [...html.matchAll(/role="radio" aria-checked="(true|false)" data-speed="([^"]+)"/g)].map((m) => `${m[2]}:${m[1]}`);
  const ultracode = (html: string) => /aria-pressed="(true|false)" data-ultracode/.exec(html)?.[1];
  const choices = (html: string) => [...html.matchAll(/aria-expanded="false" aria-label="([^"]+)"/g)].map((m) => m[1]);

  it('lists the levels of a model with a choice under the option\'s own name, the chosen one checked and the default marked', () => {
    const html = render(traits(model('claude-sonnet-5-5'), { effort: 'low' }));
    expect(html).toContain('role="radiogroup"');
    expect(heading(html)).toBe('Reasoning');
    expect(levels(html)).toEqual(['Low', 'Medium', 'High', 'Extra High', 'Max']);
    expect(checked(html)).toEqual(['Low']);
    expect(marked(html)).toEqual(['High']);
    expect(html).toContain('Sonnet 5.5');
    expect(html).not.toContain('No effort levels');
  });

  it('heads them "Effort" on AppuBot AI', () => {
    const html = renderToStaticMarkup(createElement(OptionsColumn, { traits: traits(model('claude-sonnet-5-5')), onSelect: () => undefined, onToggle: () => undefined, asEffort: true }));
    expect(heading(html)).toBe('Effort');
    expect(html).toContain('role="radiogroup" aria-label="Effort"');
  });

  it('gives each model its own levels and its own default', () => {
    expect(checked(render(traits(model('claude-opus-5-5'))))).toEqual(['Medium']);
    expect(checked(render(traits(model('claude-sonnet-5-5'))))).toEqual(['High']);
    expect(checked(render(traits(model('claude-opus-4-7'))))).toEqual(['Extra High']);
    expect(levels(render(traits(model('claude-opus-4-5'))))).toEqual(['Low', 'Medium', 'High', 'Max']);
  });

  it("shows a level the model doesn't offer on the model's default, not on the first", () => {
    expect(checked(render(traits(model('claude-opus-4-5'), { effort: 'xhigh' })))).toEqual(['High']);
    expect(checked(render(traits(model('claude-opus-4-5'), { effort: '' })))).toEqual(['High']);
  });

  it('never offers a level that is typed into the prompt', () => {
    expect(levels(render(traits(model('claude-opus-5-5'))))).not.toContain('Ultrathink');
  });

  it('gives a model whose only say over its reasoning is Thinking an On and an Off', () => {
    const html = render(traits(model('claude-haiku-4-5')));
    expect(heading(html)).toBe('Thinking');
    expect(levels(html)).toEqual(['On', 'Off']);
    expect(checked(html)).toEqual(['On']);
    expect(checked(render(traits(model('claude-haiku-4-5'), { modelOptions: [{ id: 'thinking', value: false }] })))).toEqual(['Off']);
    expect(html).not.toContain('No effort levels');
  });

  it("keeps a model's speed and Ultracode out of the column", () => {
    expect(switches(render(traits(model('claude-opus-5-5'))))).toEqual([]);
    expect(switches(render(traits(model('claude-opus-5-5'), { fast: true, modelOptions: [{ id: 'ultracode', value: true }] })))).toEqual([]);
  });

  it('puts the speed in the footer as Standard and Fast, and Ultracode beside it, each as picked', () => {
    const plain = foot(traits(model('claude-opus-5-5')));
    expect(speeds(plain)).toEqual(['Standard:true', 'Fast:false']);
    expect(ultracode(plain)).toBe('false');
    const picked = foot(traits(model('claude-opus-5-5'), { fast: true, modelOptions: [{ id: 'ultracode', value: true }] }));
    expect(speeds(picked)).toEqual(['Standard:false', 'Fast:true']);
    expect(ultracode(picked)).toBe('true');
    // each model has only its own
    expect(speeds(foot(traits(model('claude-sonnet-5-5'))))).toEqual([]);
    expect(ultracode(foot(traits(model('claude-sonnet-5-5'))))).toBe('false');
    expect(speeds(foot(traits(model('claude-opus-4-5'))))).toEqual(['Standard:true', 'Fast:false']);
    expect(ultracode(foot(traits(model('claude-opus-4-5'))))).toBeUndefined();
  });

  it("lists a model's choice of context window under its levels, at the window the chat is on", () => {
    const listed = (slug: string) => CLAUDE_CATALOG.models.find((m) => m.id === slug)!;
    const at = (slug: string, modelId: string) => render(traits(model(slug), { modelOptions: rowSelections(listed(slug), modelId) }));
    const wide = at('claude-opus-4-6', 'claude-opus-4-6[1m]');
    expect(levels(wide)).toEqual(['Low', 'Medium', 'High', 'Max']);
    expect(choices(wide)).toEqual(['Context Window: 1M']);
    expect(choices(at('claude-opus-4-6', 'claude-opus-4-6'))).toEqual(['Context Window: 200k']);
    expect(choices(at('claude-sonnet-4-6', 'claude-sonnet-4-6[1m]'))).toEqual(['Context Window: 1M']);
    // a model with one window has no such row
    expect(choices(render(traits(model('claude-opus-5-5'))))).toEqual([]);
    expect(choices(render(traits(model('claude-opus-4-5'))))).toEqual([]);
  });

  it('has something to show for a model with levels, Thinking or a context window, and nothing for one without', () => {
    expect(hasColumn(traits(model('claude-opus-5-5')))).toBe(true);
    expect(hasColumn(traits(model('claude-haiku-4-5')))).toBe(true);
    expect(hasColumn(traits(openCode('opencode/big-pickle'), {}, 'opencode'))).toBe(false);
    expect(hasColumn(null)).toBe(false);
  });

  it('has no footer for a model with neither, or with no model', () => {
    expect(foot(traits(model('claude-haiku-4-5')))).toBe('');
    expect(foot(traits(openCode('opencode/deepseek-v4.1-flash-free'), {}, 'opencode'))).toBe('');
    expect(foot(null)).toBe('');
  });

  it('checks none of the levels of a model that can\'t say what it runs at until one is picked, and only marks its default', () => {
    const none = render(traits(openCode('opencode/deepseek-v4.1-flash-free'), {}, 'opencode'));
    expect(heading(none)).toBe('Reasoning');
    expect(levels(none)).toEqual(['Low', 'High', 'Max']);
    expect(checked(none)).toEqual([]);
    expect(marked(none)).toEqual(['High']);
    // the first level holds the tab stop, and takes the focus after the model is picked
    expect(tabStops(none)).toEqual(['Low']);
    // the agent's own "default" is no level of the model's
    expect(checked(render(traits(openCode('opencode/deepseek-v4.1-flash-free'), { effort: 'default' }, 'opencode')))).toEqual([]);
    const max = render(traits(openCode('opencode/deepseek-v4.1-flash-free'), { effort: 'max' }, 'opencode'));
    expect(checked(max)).toEqual(['Max']);
    expect(tabStops(max)).toEqual(['Max']);
    expect(marked(max)).toEqual(['High']);
  });

  it('leads the levels with a checked Default where what the model runs at can\'t be told', () => {
    const html = render(traits(openCode('cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it'), {}, 'opencode'));
    expect(levels(html)).toEqual(['Default', 'None', 'Thinking']);
    expect(checked(html)).toEqual(['Default']);
    expect(checked(render(traits(openCode('cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it'), { effort: 'thinking' }, 'opencode')))).toEqual(['Thinking']);
    expect(openCode('cloudflare-workers-ai/@cf/google/gemma-4-26b-a4b-it').capabilities?.optionDescriptors?.[0]).toMatchObject({ id: 'variant', currentValue: DEFAULT_VARIANT_CHOICE_ID });
  });

  it('says so in one plain line for a model with nothing to choose', () => {
    for (const html of [render(traits({ slug: 'plain', name: 'Plain', isCustom: false, capabilities: { optionDescriptors: [] } })), render(traits(openCode('opencode/big-pickle'), {}, 'opencode'))]) {
      expect(heading(html)).toBe('Effort');
      expect(html).toContain('No effort levels');
      expect(html).not.toContain('role="radio"');
    }
  });

  it('says a model\'s options are being read while they are, instead of that it has none', () => {
    const unread = openCode('opencode/iceman-free');
    expect(unread.capabilities).toBeNull();
    const html = render(traits(unread, {}, 'opencode'), true);
    expect(html).toContain('data-effort-reading');
    expect(html).not.toContain('No effort levels');
    expect(render(traits(unread, {}, 'opencode'))).toContain('No effort levels');
  });

  it('stays empty with no model to show, never claiming it has no levels', () => {
    const html = render(null);
    expect(html).not.toContain('No effort levels');
    expect(html).not.toContain('role="radio"');
  });

  describe('the way back to the default', () => {
    const withDefault = (t: TraitsSelectionInput | null, on: boolean) => renderToStaticMarkup(createElement(OptionsColumn, { traits: t, onSelect: () => undefined, onToggle: () => undefined, modelName: 'Sonnet 5.5', toDefault: { on, text: 'Opus 5.5 High', onPick: () => undefined } }));
    const rows = (html: string) => [...html.matchAll(/data-effort-(level|default)(?:="([^"]+)")?/g)].map((m) => (m[1] === 'default' ? 'DEFAULT' : m[2]));
    const defaultRow = (html: string) => /<button[^>]*data-effort-default[^>]*>((?:(?!<\/button>).)*)<\/button>/.exec(html);

    it('is the last row, under the levels and a hairline, with what the default is', () => {
      const html = withDefault(traits(model('claude-sonnet-5-5'), { effort: 'max' }), false);
      expect(rows(html)).toEqual(['Low', 'Medium', 'High', 'Extra High', 'Max', 'DEFAULT']);
      const row = defaultRow(html)!;
      expect(row[0]).toContain('aria-pressed="false"');
      expect(row[0]).toContain('tabindex="-1"');
      expect(row[1]).toContain('>Default<');
      expect(row[1]).toContain('Opus 5.5 High');
      expect(row[1]!.match(/<svg/g)).toHaveLength(1);
      expect(html).toMatch(/border-t[^"]*"[^>]*><button[^>]*data-effort-default/);
      expect(render(traits(model('claude-sonnet-5-5'), { effort: 'max' }))).not.toContain('data-effort-default');
    });

    it('is checked while the bot follows the default already', () => {
      const row = defaultRow(withDefault(traits(model('claude-sonnet-5-5'), { effort: 'max' }), true))!;
      expect(row[0]).toContain('aria-pressed="true"');
      expect(row[1]!.match(/<svg/g)).toHaveLength(2);
    });

    it('stays where no model is chosen, and holds the column\'s tab stop then', () => {
      const html = withDefault(null, false);
      expect(rows(html)).toEqual(['DEFAULT']);
      expect(defaultRow(html)![0]).toContain('tabindex="0"');
      expect(html).not.toMatch(/border-t[^"]*"[^>]*><button[^>]*data-effort-default/);
    });
  });
});

describe('a model in words', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }; });
  const { modelInWords } = await import('./ModelPicker');
  const driver = ProviderDriverKind.make('claudeAgent');

  it('says the model by its short name, then its level', () => {
    expect(modelInWords(CLAUDE, { modelId: 'claude-sonnet-5-5', effort: 'high' }, driver, 'Claude Code')).toBe('Sonnet 5.5 High');
    expect(modelInWords(CLAUDE, { modelId: 'claude-sonnet-5-5', effort: '' }, driver, 'Claude Code')).toBe('Sonnet 5.5');
  });

  it("reads a Claude id its catalog doesn't list as a name, and says the agent where no model is picked", () => {
    expect(modelInWords(CLAUDE, { modelId: 'claude-haiku-9-1', effort: 'low' }, driver, 'Claude Code')).toBe('Haiku 9.1 Low');
    expect(modelInWords(CLAUDE, { modelId: '', effort: '' }, driver, 'Claude Code')).toBe('Claude Code');
  });
});

describe("a fast switch beside a model's own options", async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }; });
  const { fastBesideOptions } = await import('./ModelPicker');
  const chat = { offered: true, told: true, running: true };

  it("is never added to a model of Claude Code's catalog for what the chat's session last ran", () => {
    expect(fastBesideOptions('claude-code', 'sonnet', chat)).toBe(false);
    expect(fastBesideOptions('claude-code', 'claude-haiku-4-5', chat)).toBe(false);
    expect(fastBesideOptions('claude-code@work', 'claude-sonnet-4-6[1m]', chat)).toBe(false);
  });
  it("is added for a running model the catalog doesn't know, and for another agent's", () => {
    expect(fastBesideOptions('claude-code', 'claude-next-9', chat)).toBe(true);
    expect(fastBesideOptions('cursor', 'gpt-5', chat)).toBe(true);
  });
  it("is added where the agent's catalog doesn't say what the model offers", () => {
    expect(fastBesideOptions('claude-code', 'sonnet', { offered: true, told: false, running: false })).toBe(true);
    expect(fastBesideOptions('claude-code', 'sonnet', { offered: true, told: false, running: true })).toBe(true);
  });
  it('is not added where no fast mode is offered, or for a bot or new bots whose model says what it offers', () => {
    expect(fastBesideOptions('cursor', 'gpt-5', { offered: false, told: true, running: true })).toBe(false);
    expect(fastBesideOptions('cursor', 'gpt-5', { offered: true, told: true, running: false })).toBe(false);
  });
});

describe("the list's highlight under the keys", async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }; });
  const { movedHighlight } = await import('./ModelPicker');

  it('goes one row on and wraps at either end', () => {
    expect(movedHighlight(0, 'next', 3)).toBe(1);
    expect(movedHighlight(2, 'next', 3)).toBe(0);
    expect(movedHighlight(1, 'previous', 3)).toBe(0);
    expect(movedHighlight(0, 'previous', 3)).toBe(2);
  });
  it('starts at the first row going down and at the last going up when no row is highlighted', () => {
    expect(movedHighlight(-1, 'next', 3)).toBe(0);
    expect(movedHighlight(-1, 'previous', 3)).toBe(2);
  });
  it('goes straight to either end', () => {
    expect(movedHighlight(1, 'first', 3)).toBe(0);
    expect(movedHighlight(-1, 'last', 3)).toBe(2);
  });
  it('highlights nothing in an empty list', () => {
    expect(movedHighlight(-1, 'next', 0)).toBe(-1);
    expect(movedHighlight(0, 'last', 0)).toBe(-1);
  });
});

describe('a model the account’s plan doesn’t have', async () => {
  const { lockedModel } = await import('./ModelPicker');
  const catalog = { providerId: 'appubot-ai', models: [{ id: 'claude-opus-4-8', name: 'Opus 4.8', locked: true as const }, { id: 'glm-5', name: 'GLM 5' }], modes: [], checkedAt: 1, refreshing: false };
  it('is locked by itself or with its whole agent', () => {
    expect(lockedModel({}, catalog, 'claude-opus-4-8')).toBe(true);
    expect(lockedModel({}, catalog, 'glm-5')).toBe(false);
    expect(lockedModel({ locked: true }, catalog, 'glm-5')).toBe(true);
    expect(lockedModel({}, catalog, '')).toBe(false);
  });
});
