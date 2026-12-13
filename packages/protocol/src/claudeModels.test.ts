import { describe, expect, it, test } from 'vitest';
import assert from 'node:assert/strict';
import { CLAUDE_MODEL_CATALOG, claudeSessionSettings, creditModelAllowed, modelDisplayName, tidyModels } from './index';

test("Claude Code's list comes out in family order: Default, then Fable, Opus, Sonnet, Haiku, newest first", () => {
  // as Claude Code reports it with the catalog: its own rows first, the catalog's after
  const reported = [
    ['default', 'Default (recommended)'], ['sonnet', 'Sonnet 5.5'], ['fable', 'Fable 5.1'], ['opus', 'Opus 5.5'], ['haiku', 'Haiku 5.5'],
    ['claude-fable-5', 'Fable 5'], ['claude-opus-5', 'Opus 5'], ['claude-opus-4-8', 'Opus 4.8'], ['claude-opus-4-7', 'Opus 4.7'],
    ['claude-opus-4-6', 'Opus 4.6'], ['claude-opus-4-5', 'Opus 4.5'], ['claude-sonnet-5', 'Sonnet 5'], ['claude-sonnet-4-6', 'Sonnet 4.6'],
    ['claude-haiku-4-5', 'Haiku 4.5'],
  ].map(([id, name]) => ({ id: id!, name: name! }));
  assert.deepEqual(tidyModels(reported).map((m) => m.name), [
    'Default (recommended)', 'Fable 5.1', 'Fable 5', 'Opus 5.5', 'Opus 5', 'Opus 4.8', 'Opus 4.7', 'Opus 4.6', 'Opus 4.5',
    'Sonnet 5.5', 'Sonnet 5', 'Sonnet 4.6', 'Haiku 5.5', 'Haiku 4.5',
  ]);
});

test('a row left unnamed gets a name; other agents are untouched', () => {
  assert.deepEqual(tidyModels([{ id: 'claude-opus-4-6', name: 'claude-opus-4-6' }]).map((m) => m.name), ['Opus 4.6']);
  const codex = [{ id: 'gpt-5.2', name: 'gpt-5.2' }, { id: 'gpt-5.5', name: 'GPT-5.5' }];
  assert.deepEqual(tidyModels(codex), codex);
});

test("an alias Claude Code names by its family alone takes the model its description names (AppuBot AI's \"Sonnet\")", () => {
  const reported = [
    { id: 'claude-sonnet-5', name: 'Sonnet 5', description: 'Custom model (claude-sonnet-5)' },
    { id: 'sonnet', name: 'Sonnet', description: 'Sonnet 5.5 · Efficient for routine tasks · $2/$10 per Mtok' },
    { id: 'opus', name: 'Opus', description: 'Sonnet 5.5 · Best for everyday, complex tasks' },
    { id: 'haiku', name: 'Haiku 5.5', description: 'Haiku 5.5 · Fastest for quick answers' },
  ];
  // an alias that runs another family's model (AppuBot AI's `opus` runs Sonnet) keeps its own name
  assert.deepEqual(tidyModels(reported).map((m) => `${m.id}=${m.name}`), ['opus=Opus', 'sonnet=Sonnet 5.5', 'claude-sonnet-5=Sonnet 5', 'haiku=Haiku 5.5']);
});

test("the catalog runs from Fable 5.1 down to Haiku 4.5, a model with two context windows a row for each", () => {
  assert.deepEqual(CLAUDE_MODEL_CATALOG.map((r) => r.model), [
    'claude-fable-5-1', 'claude-fable-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7',
    'claude-opus-4-6', 'claude-opus-4-6[1m]', 'claude-opus-4-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-sonnet-4-6[1m]', 'claude-haiku-4-5',
  ]);
});

test('a row for a wider context window sorts after the model\'s own', () => {
  const reported = [
    { id: 'default', name: 'Default' },
    { id: 'sonnet', name: 'Sonnet 5.5' },
    { id: 'claude-sonnet-4-6[1m]', name: 'Sonnet 4.6 (1M)' },
    { id: 'claude-opus-4-6', name: 'Opus 4.6' },
    { id: 'claude-opus-4-6[1m]', name: 'Opus 4.6 (1M)' },
    { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6' },
    { id: 'claude-fable-5-2[1m]', name: 'Fable 5.2' },
  ];
  assert.deepEqual(tidyModels(reported).map((m) => m.id), ['default', 'claude-fable-5-2[1m]', 'claude-opus-4-6', 'claude-opus-4-6[1m]', 'sonnet', 'claude-sonnet-4-6', 'claude-sonnet-4-6[1m]']);
});

describe('modelDisplayName', () => {
  it('names catalog ids, raw Claude ids and aliases', () => {
    expect(modelDisplayName('claude-sonnet-5')).toBe('Sonnet 5');
    expect(modelDisplayName('claude-haiku-5-5')).toBe('Haiku 5.5');
    expect(modelDisplayName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5');
    expect(modelDisplayName('claude-opus-4-6[1m]')).toBe('Opus 4.6 (1M)');
    expect(modelDisplayName('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('Sonnet 4.5');
    expect(modelDisplayName('claude-opus-4-1@20250805')).toBe('Opus 4.1');
    expect(modelDisplayName('sonnet')).toBe('Sonnet');
    expect(modelDisplayName('opus[1m]')).toBe('Opus (1M)');
    expect(modelDisplayName('default')).toBe('Default');
  });
  it('leaves other agents\' ids alone', () => {
    expect(modelDisplayName('gpt-5.5')).toBe('gpt-5.5');
    expect(modelDisplayName('qwen2.5-coder:32b')).toBe('qwen2.5-coder:32b');
    expect(modelDisplayName('claude-nova-1')).toBe('claude-nova-1');
  });
});

describe('creditModelAllowed (the launch bonus: Sonnet and Haiku only)', () => {
  it('takes Sonnet and Haiku by id, alias, date, context suffix or prefix', () => {
    for (const m of ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001', 'claude-sonnet-5-5[1m]', 'sonnet', 'haiku', 'sonnet[1m]', 'SONNET', 'us.anthropic.claude-sonnet-5-5-v1:0', 'claude-haiku-4-5@20251001']) {
      expect(creditModelAllowed(m), m).toBe(true);
    }
  });
  it('refuses Fable, Opus, Claude Code’s other aliases and anything else', () => {
    for (const m of ['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-4-8[1m]', 'opus', 'fable', 'opusplan', 'default', '', null, undefined, 'gpt-5', 'claude-sonnetx', 'sonnet-pretend', 'claude-opus-5-5-sonnet']) {
      expect(creditModelAllowed(m as string), String(m)).toBe(false);
    }
  });
});

describe('claudeSessionSettings', () => {
  it('offers every catalog row as a picker row, in catalog order', () => {
    expect(claudeSessionSettings()).toEqual({ modelPicker: { options: CLAUDE_MODEL_CATALOG.map((r) => ({ model: r.model, label: r.label })) } });
  });
  it('keeps only the rows the filter accepts, as copies the catalog never shares', () => {
    const settings = claudeSessionSettings((m) => m.includes('sonnet'));
    expect(settings.modelPicker.options.map((r) => r.label)).toEqual(['Sonnet 5', 'Sonnet 4.6', 'Sonnet 4.6 (1M)']);
    settings.modelPicker.options[0]!.label = 'changed';
    expect(CLAUDE_MODEL_CATALOG.find((r) => r.model === 'claude-sonnet-5')!.label).toBe('Sonnet 5');
    expect(claudeSessionSettings(() => false)).toEqual({ modelPicker: { options: [] } });
  });
});

describe('tidyModels, more shapes', () => {
  it('rows keep every other field, unchanged rows stay the same objects, and the input is not changed', () => {
    const input = [{ id: 'default', name: 'Default', current: true }, { id: 'claude-opus-4-6', name: 'claude-opus-4-6', current: false }];
    const copy = structuredClone(input);
    const out = tidyModels(input);
    expect(out).toEqual([{ id: 'default', name: 'Default', current: true }, { id: 'claude-opus-4-6', name: 'Opus 4.6', current: false }]);
    expect(out[0]).toBe(input[0]);
    expect(input).toEqual(copy);
  });
  it('rows outside the four families stay in order, ahead of the family rows', () => {
    const ids = ['claude-haiku-4-5', 'custom-a', 'claude-opus-5', 'opusplan', 'custom-b'];
    expect(tidyModels(ids.map((id) => ({ id, name: id }))).map((m) => m.id)).toEqual(['custom-a', 'opusplan', 'custom-b', 'claude-opus-5', 'claude-haiku-4-5']);
  });
  it('a two-digit minor version sorts by its value: 4.10 is newer than 4.9', () => {
    const ids = ['claude-opus-4-9', 'claude-opus-4-10', 'claude-opus-4', 'claude-opus-5'];
    expect(tidyModels(ids.map((id) => ({ id, name: id }))).map((m) => m.name)).toEqual(['Opus 5', 'Opus 4.10', 'Opus 4.9', 'Opus 4']);
  });
  it('an alias without a version in its name sorts after its versioned family rows; equal rows stay in order', () => {
    const rows = [{ id: 'sonnet', name: 'Sonnet' }, { id: 'claude-sonnet-4-6', name: 'A' }, { id: 'claude-sonnet-4-6', name: 'B' }];
    expect(tidyModels(rows).map((m) => m.name)).toEqual(['A', 'B', 'Sonnet']);
  });
  it('an unnamed id of another family is named but nothing moves', () => {
    expect(tidyModels([{ id: 'x', name: 'x' }, { id: 'claude-nova-1-2', name: 'claude-nova-1-2' }]).map((m) => m.name)).toEqual(['x', 'Nova 1.2']);
  });
  it('only a description that leads with the alias family and a version renames it', () => {
    const rows = [
      { id: 'opusplan', name: 'Opus Plan', description: 'Opus Plan 2 · Plans with Opus' },
      { id: 'haiku', name: 'Haiku', description: 'Haiku 5.5 extra · Fast' },
      { id: 'fable', name: 'Fable', description: 42 },
    ];
    expect(tidyModels(rows).map((m) => m.name)).toEqual(['Opus Plan 2', 'Fable', 'Haiku']);
  });
  it("OpenCode's list goes to its free-model labelling instead", () => {
    const list = [{ id: 'anthropic/claude-opus-4-6', name: 'claude-opus-4-6' }, { id: 'opencode/big-pickle', name: 'opencode/Big Pickle' }];
    expect(tidyModels(list).map((m) => m.id)).toEqual(['opencode/big-pickle', 'anthropic/claude-opus-4-6']);
  });
});

describe('modelDisplayName, more shapes', () => {
  it('reads Vertex and plain Bedrock ids, an upper-case context suffix and Opus Plan', () => {
    expect(modelDisplayName('anthropic.claude-haiku-4-5-20251001-v1:0')).toBe('Haiku 4.5');
    expect(modelDisplayName('claude-sonnet-4-5@20250929')).toBe('Sonnet 4.5');
    expect(modelDisplayName('claude-opus-4-6[1M]')).toBe('Opus 4.6 (1M)');
    expect(modelDisplayName('claude-fable-5-1')).toBe('Fable 5.1');
    expect(modelDisplayName('opusplan')).toBe('Opus Plan');
  });
  it('leaves ids that only look close alone', () => {
    expect(modelDisplayName('gpt-5[1m]')).toBe('gpt-5[1m]');
    expect(modelDisplayName('Claude-Opus-4-6')).toBe('Claude-Opus-4-6');
    expect(modelDisplayName('claude-opus-4-6-7')).toBe('claude-opus-4-6-7');
    expect(modelDisplayName('')).toBe('');
  });
  it('an id that happens to be a built-in object property is not an alias', () => {
    for (const id of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) expect(modelDisplayName(id)).toBe(id);
  });
});
