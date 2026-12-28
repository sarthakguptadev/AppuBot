/** The Vault's plain rules (vault.ts). */
import { describe, expect, it } from 'vitest';
import { CLOUD_VOICE_KEY_ENV, isAiKeyName } from './index';

describe('an AI key by its variable', () => {
  it('is a model provider’s, an agent’s or a speech service’s, in any case', () => {
    for (const name of ['ANTHROPIC_API_KEY', 'openai_api_key', ' OPENROUTER_API_KEY ', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENCODE_API_KEY', ...Object.values(CLOUD_VOICE_KEY_ENV)]) expect(isAiKeyName(name), name).toBe(true);
  });
  it('is no other service’s', () => {
    for (const name of [undefined, '', 'GITHUB_TOKEN', 'STRIPE_API_KEY', 'GOOGLE_MAPS_API_KEY', 'GOOGLE_API_KEY', 'META_API_KEY', 'NOTION_TOKEN', 'MY_OPENAI_API_KEY_NOTE']) expect(isAiKeyName(name), String(name)).toBe(false);
  });
});
