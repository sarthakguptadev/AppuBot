import { describe, expect, it } from 'vitest';
import { APPUBOT_AI_DEFAULT_MODEL, APPUBOT_AI_PROVIDER_ID } from './cloud';
import { heyAppuCheckJson, heyAppuCheckPrompt, heyAppuReadCheck } from './heyAppuCloud';
import { claudeApiModel, claudeSlow, heyAppuCompany, heyAppuPickSupport, openCodeModel } from './heyAppuModels';

describe("Hey Appu's model table", () => {
  it('maps the ids the picker saves to API model ids', () => {
    expect(claudeApiModel(undefined)).toBe(APPUBOT_AI_DEFAULT_MODEL);
    expect(claudeApiModel('haiku')).toBe('claude-haiku-5-5');
    expect(claudeApiModel('default')).toBe(APPUBOT_AI_DEFAULT_MODEL);
    expect(claudeApiModel('claude-opus-5-5[1m]')).toBe('claude-opus-5-5');
    expect(claudeApiModel('us.anthropic.claude-haiku-5-5')).toBe('claude-haiku-5-5');
    expect(openCodeModel('openrouter/google/gemini-3.1-flash-lite')).toEqual({ provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' });
    expect(openCodeModel('nothing')).toBeUndefined();
    expect(claudeSlow('claude-haiku-5-5')).toBe(false);
    expect(claudeSlow('claude-sonnet-5-5')).toBe(true);
  });

  it('lets every agent’s model plan and check, fast with the company’s key and Slow on the agent itself', () => {
    const fast = { planner: 'fast', fastCheck: 'fast' };
    const slow = { planner: 'slow', fastCheck: 'slow' };
    expect(heyAppuPickSupport(APPUBOT_AI_PROVIDER_ID)).toEqual(fast);
    expect(heyAppuPickSupport(APPUBOT_AI_PROVIDER_ID, 'sonnet')).toEqual(slow);
    expect(heyAppuPickSupport(APPUBOT_AI_PROVIDER_ID, 'opus')).toEqual({ planner: 'none', fastCheck: 'none' });
    expect(heyAppuPickSupport('claude-code@work', 'haiku', ['ANTHROPIC_API_KEY'])).toEqual(fast);
    expect(heyAppuPickSupport('claude-code@work', 'haiku')).toEqual(slow);
    expect(heyAppuPickSupport('claude-code', 'sonnet', ['ANTHROPIC_API_KEY'])).toEqual(slow);
    expect(heyAppuPickSupport('codex')).toEqual(slow);
    expect(heyAppuPickSupport('codex', 'gpt-5.5', ['OPENAI_API_KEY'])).toEqual({ planner: 'slow', fastCheck: 'fast' });
    expect(heyAppuPickSupport('grok', undefined, ['XAI_API_KEY'])).toEqual(fast);
    expect(heyAppuPickSupport('grok')).toEqual(slow);
    expect(heyAppuPickSupport('opencode', 'openrouter/google/gemini-3.1-flash-lite', ['OPENROUTER_API_KEY'])).toEqual(fast);
    expect(heyAppuPickSupport('opencode', 'openrouter/google/gemini-3.1-flash-lite')).toEqual(slow);
    expect(heyAppuPickSupport('opencode', 'myserver/m')).toEqual(fast);
    expect(heyAppuPickSupport('opencode', 'ollama/qwen3')).toEqual(slow);
    expect(heyAppuPickSupport('opencode', 'opencode/big-pickle')).toEqual(slow);
    expect(heyAppuPickSupport('opencode')).toEqual(slow);
    expect(heyAppuPickSupport('cursor')).toEqual(slow);
  });

  it('names the company a pick sends the screen to, or none when it stays here', () => {
    expect(heyAppuCompany(undefined)).toBe('Anthropic');
    expect(heyAppuCompany(APPUBOT_AI_PROVIDER_ID, 'sonnet')).toBe('Anthropic');
    expect(heyAppuCompany('claude-code@work', 'haiku')).toBe('Anthropic');
    expect(heyAppuCompany('codex', 'gpt-5.5')).toBe('OpenAI');
    expect(heyAppuCompany('grok')).toBe('xAI');
    expect(heyAppuCompany('opencode', 'openrouter/google/gemini-3.1-flash-lite')).toBe('OpenRouter');
    expect(heyAppuCompany('opencode', 'google/gemini-3.1-flash')).toBe('Google');
    expect(heyAppuCompany('opencode', 'ollama/qwen3')).toBeNull();
    expect(heyAppuCompany('opencode', 'myserver/m')).toBe('myserver');
    expect(heyAppuCompany('opencode', 'myserver/m', { localServer: true })).toBeNull();
    expect(heyAppuCompany('opencode', 'opencode/big-pickle')).toBe('OpenCode');
    expect(heyAppuCompany('opencode')).toBe('OpenCode');
    expect(heyAppuCompany('cursor')).toBe('Cursor');
    expect(heyAppuCompany('copilot')).toBe('GitHub');
    expect(heyAppuCompany('some-agent')).toBe('some-agent');
  });

  it('asks a check as text for an agent, and reads its JSON back strictly', () => {
    const qs = [{ name: 'stepDone' as const }, { name: 'route' as const }];
    const prompt = heyAppuCheckPrompt(qs);
    expect(prompt).toContain('stepDone:');
    expect(prompt).toContain('one JSON object');
    expect(prompt).toMatch(/"stepDone":0\.1/);
    const json = heyAppuCheckJson('Sure.\n```json\n{"stepDone": 0.92, "route": "nope"}\n```');
    expect(json).toEqual({ stepDone: 0.92, route: 'nope' });
    expect(heyAppuReadCheck(json, qs).map((a) => a.name)).toEqual(['stepDone']);
    expect(heyAppuCheckJson('no answers {here')).toBeUndefined();
    expect(heyAppuCheckJson('[1] then {"stepDone":1}')).toEqual({ stepDone: 1 });
  });
});
