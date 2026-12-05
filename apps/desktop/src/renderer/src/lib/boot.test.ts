/**
 * This Mac's notices while another computer is on screen: one about a chat still shows, and carries this Mac so a
 * click comes back here before opening the chat; one about nothing to open stays away, as before.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { EventPayload } from '@appubot/protocol';

(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };

const { awayNotice } = await import('./boot');
const { getState, setState } = await import('./store');

const notice = (extra: Partial<EventPayload<'notification'>>): EventPayload<'notification'> => ({ id: 'ntf_1', title: 'Ada finished', body: 'The report is ready', level: 'success', ts: 1, ...extra });

describe('awayNotice', () => {
  beforeEach(() => setState({ toasts: [] }));

  it('shows a notice about a chat, kept as this Mac\'s', () => {
    awayNotice(notice({ threadId: 'thr_1' }));
    expect(getState().toasts).toMatchObject([{ id: 'ntf_1', title: 'Ada finished', threadId: 'thr_1', computer: 'local' }]);
  });

  it('shows a group\'s notice with its room', () => {
    awayNotice(notice({ id: 'ntf_2', groupId: 'grp_1' }));
    expect(getState().toasts).toMatchObject([{ groupId: 'grp_1', computer: 'local' }]);
    expect(getState().toasts[0]!.threadId).toBeUndefined();
  });

  it('leaves out a notice that opens nothing', () => {
    awayNotice(notice({ title: 'New device paired' }));
    expect(getState().toasts).toEqual([]);
  });
});
