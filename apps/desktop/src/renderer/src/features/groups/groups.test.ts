// A room's reads and posts (groups.ts): a post the computer refuses goes back to the composer, a read that fails says
// so, older messages come a page at a time, and a member's working time survives the room being drawn again.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Group, GroupMessage } from '@appubot/protocol';

const rpcMock = vi.hoisted(() => vi.fn());
const uploadMock = vi.hoisted(() => vi.fn());
vi.mock('../../lib/gateway', async (orig) => ({ ...(await orig<typeof import('../../lib/gateway')>()), rpc: rpcMock, gateway: () => ({ call: rpcMock }), uploadTo: uploadMock }));

import { GatewayError } from '../../lib/gateway';
import { resetSaid, useSaid } from '../../lib/said';
import { getState, setState } from '../../lib/store';
import { deleteGroup, loadGroup, loadOlderGroup, memberWorkingSince, sendGroupMessage, trackGroupWork } from './groups';

const msg = (id: string, createdAt: number, extra: Partial<GroupMessage> = {}): GroupMessage =>
  ({ id, groupId: 'g1', from: { kind: 'bot', botId: 'b1', name: 'Ada' }, text: id, mentions: [], hop: 0, createdAt, ...extra }) as GroupMessage;
const room = () => getState().groupMessages.g1 ?? [];

beforeEach(() => {
  rpcMock.mockReset();
  uploadMock.mockReset();
  resetSaid();
  setState({ groupMessages: {}, groupLoaded: {}, groupMore: {} });
});

describe('posting to a room', () => {
  it('shows the post at once and keeps the computer’s copy', async () => {
    rpcMock.mockImplementation(async (_m: string, p: { clientId: string; text: string }) => msg('m1', 5, { from: { kind: 'user' }, clientId: p.clientId, text: p.text }));
    const sent = sendGroupMessage('g1', 'g1', ' hello ');
    expect(room().map((m) => m.text)).toEqual(['hello']);
    expect(await sent).toBe(true);
    expect(room().map((m) => m.id)).toEqual(['m1']);
  });

  it('says it wasn’t sent when the computer refuses, and takes the copy away', async () => {
    rpcMock.mockRejectedValue(new GatewayError('denied', 'no'));
    expect(await sendGroupMessage('g1', 'g1', 'hello')).toBe(false);
    expect(room()).toEqual([]);
    expect(useSaid.getState().list.length).toBe(1);
  });

  it('sends nothing for an empty draft', async () => {
    expect(await sendGroupMessage('g1', 'g1', '   ')).toBe(false);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('sends its files up first, then the post with them, which needs no words', async () => {
    const files = [new File(['a'], 'a.txt', { type: 'text/plain' }), new File(['b'], 'b.pdf')];
    uploadMock.mockImplementation(async (_c: unknown, _f: File, name: string) => ({ id: `file_${name}` }));
    rpcMock.mockImplementation(async (_m: string, p: { clientId: string }) => msg('m1', 5, { from: { kind: 'user' }, clientId: p.clientId, text: '' }));
    const sent = sendGroupMessage('g1', 'c2', '', files);
    expect((getState().groupMessages.c2 ?? [])[0]?.files?.map((f) => f.name)).toEqual(['a.txt', 'b.pdf']);
    expect(await sent).toBe(true);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith('groups.send', { id: 'g1', chatId: 'c2', text: '', attachments: [{ id: 'file_a.txt' }, { id: 'file_b.pdf' }], clientId: expect.any(String) });
  });

  it('posts nothing when a file can’t go up', async () => {
    uploadMock.mockRejectedValue(new Error('Upload failed (413)'));
    expect(await sendGroupMessage('g1', 'g1', 'look', [new File(['a'], 'a.txt')])).toBe(false);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(room()).toEqual([]);
    expect(useSaid.getState().list.length).toBe(1);
  });
});

describe('reading a room', () => {
  it('says whether it could be read, and whether there is more before it', async () => {
    rpcMock.mockRejectedValueOnce(new GatewayError('denied', 'no'));
    expect(await loadGroup('g1', 'g1')).toBe(false);
    expect(getState().groupLoaded.g1).toBeUndefined();
    rpcMock.mockResolvedValueOnce({ messages: [msg('a', 10)], hasMore: true });
    expect(await loadGroup('g1', 'g1')).toBe(true);
    expect(getState().groupLoaded.g1).toBe(true);
    expect(getState().groupMore.g1).toBe(true);
  });

  it('puts the page before the oldest message in front of it, once', async () => {
    setState({ groupMessages: { g1: [msg('c', 30), msg('d', 40)] }, groupMore: { g1: true } });
    rpcMock.mockResolvedValueOnce({ messages: [msg('a', 10), msg('b', 20), msg('c', 30)], hasMore: false });
    expect(await loadOlderGroup('g1', 'g1')).toBe(true);
    expect(rpcMock).toHaveBeenCalledWith('groups.history', { id: 'g1', before: 30, limit: 100 });
    expect(room().map((m) => m.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(getState().groupMore.g1).toBe(false);
    expect(await loadOlderGroup('g1', 'g1')).toBe(false);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('asks for a later thread of the group by its id', async () => {
    setState({ groupMessages: { c2: [msg('x', 50, { chatId: 'c2' })] }, groupMore: { c2: true } });
    rpcMock.mockResolvedValueOnce({ messages: [], hasMore: false });
    expect(await loadOlderGroup('g1', 'c2')).toBe(false);
    expect(rpcMock).toHaveBeenCalledWith('groups.history', { id: 'g1', chatId: 'c2', before: 50, limit: 100 });
  });
});

describe('a member’s working time', () => {
  const group = (working: string[]) => ({ id: 'g9', working }) as unknown as Group;

  it('counts from when the work started, however often the row is drawn', () => {
    trackGroupWork([group(['b1'])], 1000);
    expect(memberWorkingSince('g9', 'b1')).toBe(1000);
    expect(memberWorkingSince('g9', 'b1')).toBe(1000);
  });

  it('starts afresh once the member has stopped', () => {
    trackGroupWork([group(['b2'])], 1000);
    trackGroupWork([group([])], 2000);
    trackGroupWork([group(['b2'])], 3000);
    expect(memberWorkingSince('g9', 'b2')).toBe(3000);
  });
});

describe('deleting a group', () => {
  const g = (id: string) => ({ id, name: id, botIds: [], working: [], createdAt: 1, updatedAt: 1 }) as unknown as Group;
  const press = () => { deleteGroup(g('g1')); (getState().modal as unknown as { onConfirm: () => void }).onConfirm(); };
  const ids = () => getState().groups.map((x) => x.id);
  beforeEach(() => setState({ groups: [g('g1'), g('g2')], selectedGroupId: 'g1', mainPage: null, narrow: false }));

  it('takes it and its room off the screen before the computer answers', async () => {
    let answer = (_: unknown): void => undefined;
    rpcMock.mockImplementation(() => new Promise((r) => { answer = r; }));
    press();
    expect([ids(), getState().selectedGroupId]).toEqual([['g2'], null]);
    expect(rpcMock).toHaveBeenCalledWith('groups.delete', { id: 'g1' });
    answer({ ok: true });
    await new Promise((r) => setTimeout(r));
    expect(ids()).toEqual(['g2']);
  });

  it('puts it back in its place, saying why, when the computer refuses', async () => {
    rpcMock.mockRejectedValue(new GatewayError('denied', 'no'));
    press();
    await new Promise((r) => setTimeout(r));
    expect(ids()).toEqual(['g1', 'g2']);
    expect(useSaid.getState().list.at(-1)?.body).toBe('no');
  });
});
