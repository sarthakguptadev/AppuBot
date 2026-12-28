// What the computer tells of on the web: its chat has it, or the strip over the page, never a popup.
import { beforeEach, expect, it, vi } from 'vitest';

(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };
vi.mock('./platform', async (orig) => ({ ...(await orig<typeof import('./platform')>()), IS_WEB: true }));

const { applyEvent } = await import('./events');
const { getState, setState } = await import('./store');
const { APP_SPOT, resetSaid, spotShown, useSaid } = await import('./said');

const said = () => useSaid.getState().list.map((x) => [x.title, x.at]);
const told = (more: object) => applyEvent('notification', { id: `n${Math.random()}`, title: 'Told', body: '', level: 'warning', ts: 5, ...more } as never);

beforeEach(() => {
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true, querySelector: () => null });
  resetSaid(); spotShown(APP_SPOT, 'app'); setState({ toasts: [], selectedBotId: null, selectedThreadId: null });
});

it('leaves what a chat, a group or a workflow has to it, and good news unsaid', () => {
  told({ threadId: 't1' }); told({ groupId: 'g1' }); told({ workflowId: 'w1', level: 'error' }); told({ level: 'success' }); told({ level: 'info' });
  expect(said()).toEqual([]);
  expect(getState().toasts).toEqual([]);
});

it('says a warning that belongs to none of them over the page', () => {
  told({ title: 'The skill is too big to keep' });
  expect(said()).toEqual([['The skill is too big to keep', APP_SPOT]]);
});

it('leaves a limit to the chat’s own notice and Usage', () => {
  told({ title: 'AppuBot', ts: 7 });
  applyEvent('brain.notice', { code: 'storage', at: 7, limit: 'storage' });
  expect(said()).toEqual([]);
  told({ title: 'Another', ts: 8 });
  applyEvent('brain.notice', { code: 'limit', at: 9, limit: 'credits' });
  expect(said()).toEqual([['Another', APP_SPOT]]);
});

it('keeps saying that a plan needs a new sign-in', () => {
  told({ title: 'AppuBot', body: 'Your Claude plan needs a new sign-in.', ts: 7 });
  applyEvent('brain.notice', { code: 'plan_reconnect', at: 7, plan: 'claude' });
  expect(said()).toEqual([['AppuBot', APP_SPOT]]);
});
