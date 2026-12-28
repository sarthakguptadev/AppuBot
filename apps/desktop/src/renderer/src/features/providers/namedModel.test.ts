// @vitest-environment happy-dom
/** A bot on AppuBot AI with no model picked says which one it runs before any picker was opened: its list is asked for. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Provider } from '@appubot/protocol';

const asked: unknown[] = [];
vi.mock('../../lib/actions', async (orig) => ({
  ...(await orig<typeof import('../../lib/actions')>()),
  call: async (method: string, params: { ids?: string[] }) => {
    if (method !== 'providers.catalog') return undefined;
    asked.push(params.ids);
    return { catalogs: (params.ids ?? []).map((providerId) => ({ providerId, defaultModelId: 'own', models: [{ id: 'own', name: 'The first', isDefault: true }, { id: 'other', name: 'The other' }], modes: [], checkedAt: 1, refreshing: false })) };
  },
}));
const { setState } = await import('../../lib/store');
const { ModelPicker } = await import('./ModelPicker');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const agent = (id: string, name: string) => ({ id, name, builtin: true, installed: true, enabled: true, authStatus: 'authenticated', keysSaved: [] }) as unknown as Provider;
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  asked.length = 0;
  setState({ conn: 'connected', catalogs: {}, providers: [agent('appubot-ai', 'AppuBot AI'), agent('codex', 'Codex')] });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const shown = async (context: 'bot' | 'thread', providerId: string) => {
  await act(async () => { root.render(createElement(ModelPicker, { context, providerId, modelId: '', effort: '', onChange: () => undefined })); });
  return host.querySelector('button')!.textContent;
};

describe('the name on a closed picker', () => {
  it('is the model AppuBot AI runs, in a chat and on a bot', async () => {
    expect(await shown('thread', 'appubot-ai')).toBe('The first');
    expect(asked).toEqual([['appubot-ai']]);
    expect(await shown('bot', 'appubot-ai')).toBe('The first');
  });

  it('stays "Default" for another agent, whose list waits for the picker', async () => {
    expect(await shown('bot', 'codex')).toBe('Default');
    expect(asked).toEqual([]);
  });
});
