/** Which connections see side threads: the snapshot's threads, lists and events, with and without `threads`. */
import { describe, expect, it } from 'vitest';
import { THREADS_FEATURE, type PermissionRequest, type Thread } from '@appubot/protocol';
import { SNAPSHOT_CHATS, SNAPSHOT_ENDED_SIDE, gateEvent, gateSnapshot, gateThreads, readsThreads, snapshotThreads } from './sideThreadsGate';

type T = Pick<Thread, 'id' | 'updatedAt' | 'task'>;
const task = (state: string): Thread['task'] => ({ parentId: 'thr_root', rootId: 'thr_root', depth: 1, state, brief: '', by: 'bot', maxTurns: 30, turns: 0, live: 0, total: 0, startedAt: 1 });
const chat = (i: number): T => ({ id: `thr_c${i}`, updatedAt: 10_000 + i });
const side = (i: number, state: string): T => ({ id: `thr_s${state}${i}`, updatedAt: 20_000 + i, task: task(state) });
const NEW = [THREADS_FEATURE];

describe('the side-thread gate', () => {
  const all: T[] = [
    ...Array.from({ length: 250 }, (_, i) => chat(i)),
    ...Array.from({ length: 60 }, (_, i) => side(i, i % 2 ? 'working' : 'queued')),
    ...Array.from({ length: 70 }, (_, i) => side(i, 'done')),
  ];

  it('knows who reads side threads', () => {
    expect(readsThreads(NEW)).toBe(true);
    expect(readsThreads(['batch'])).toBe(false);
    expect(readsThreads(undefined)).toBe(false);
  });

  it('keeps the snapshot\'s newest chats, and adds live and the newest ended side threads for apps that read them', () => {
    const old = snapshotThreads(all, ['batch']);
    expect(old).toHaveLength(SNAPSHOT_CHATS);
    expect(old.every((t) => !t.task)).toBe(true);
    expect(old.some((t) => t.id === 'thr_c249')).toBe(true);
    expect(old.some((t) => t.id === 'thr_c0')).toBe(false);
    const fresh = snapshotThreads(all, NEW);
    expect(fresh.filter((t) => !t.task)).toHaveLength(SNAPSHOT_CHATS);
    expect(fresh.filter((t) => t.task && t.task.state !== 'done')).toHaveLength(60);
    expect(fresh.filter((t) => t.task?.state === 'done')).toHaveLength(SNAPSHOT_ENDED_SIDE);
    expect(fresh.some((t) => t.id === 'thr_sdone69')).toBe(true);
    expect(fresh.some((t) => t.id === 'thr_sdone0')).toBe(false);
  });

  it('leaves side threads and their approvals out of an old app\'s snapshot and lists', () => {
    const perm = (threadId: string) => ({ id: `perm_${threadId}`, threadId }) as unknown as PermissionRequest;
    const snap = { threads: [chat(1), side(1, 'working')] as Thread[], pendingPermissions: [perm('thr_c1'), perm('thr_sworking1'), perm('thr_far')] };
    const old = gateSnapshot(snap, []);
    expect(old.threads.map((t) => t.id)).toEqual(['thr_c1']);
    expect(old.pendingPermissions.map((p) => p.threadId)).toEqual(['thr_c1', 'thr_far']);
    expect(gateSnapshot(snap, [], (id) => id === 'thr_far').pendingPermissions.map((p) => p.threadId)).toEqual(['thr_c1']);
    expect(gateSnapshot(snap, NEW)).toBe(snap);
    expect(gateThreads(snap.threads, []).map((t) => t.id)).toEqual(['thr_c1']);
    expect(gateThreads(snap.threads, NEW)).toHaveLength(2);
  });

  it('drops every event about a side thread for an old app, and passes it to a new one', () => {
    const isSide = (id: string) => id.startsWith('thr_s') || id === 'perm_side';
    const events: [string, unknown, boolean][] = [
      ['thread.updated', side(1, 'working'), false],
      ['thread.updated', { id: 'thr_sgone', updatedAt: 1 }, false],
      ['thread.updated', chat(1), true],
      ['thread.deleted', { id: 'thr_sx' }, false],
      ['thread.deleted', { id: 'thr_c1' }, true],
      ['message.created', { threadId: 'thr_sx', id: 'msg_1' }, false],
      ['message.delta', { threadId: 'thr_sx', messageId: 'm', partIndex: 0, partType: 'text', delta: 'x' }, false],
      ['message.part', { threadId: 'thr_sx', messageId: 'm', partIndex: 0 }, false],
      ['message.completed', { threadId: 'thr_sx', messageId: 'm', status: 'complete' }, false],
      ['permission.requested', { id: 'perm_side', threadId: 'thr_sx' }, false],
      ['permission.resolved', { id: 'perm_side', optionId: 'allow' }, false],
      ['permission.resolved', { id: 'perm_chat', optionId: 'allow' }, true],
      ['question.asked', { threadId: 'thr_sx', messageId: 'm', questionId: 'q' }, false],
      ['notification', { id: 'ntf', title: 'x', body: '', threadId: 'thr_sx' }, false],
      // a report's line in its parent's chat names the parent
      ['message.created', { threadId: 'thr_c1', id: 'msg_2', parts: [{ type: 'system', text: 'done', task: { threadId: 'thr_sx' } }] }, true],
      ['bot.updated', { id: 'bot_1' }, true],
      ['pairing.updated', null, true],
    ];
    for (const [event, payload, sent] of events) {
      expect(gateEvent(event, payload, [], isSide) !== undefined, `${event} ${JSON.stringify(payload)}`).toBe(sent);
      expect(gateEvent(event, payload, NEW, isSide)).toBe(payload);
    }
  });
});
