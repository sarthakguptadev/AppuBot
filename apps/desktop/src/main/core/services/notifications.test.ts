import { describe, expect, it } from 'vitest';
import type { CoreCtx, NotifyResult } from '../context';
import type { NotifyAbout } from '@appubot/protocol';
import { NotificationsService, mutedKind } from './notifications';

function setup(o: { focused: boolean; desktop?: boolean; result?: NotifyResult; access?: 'on' | 'off'; off?: NotifyAbout[] }) {
  const inApp: string[] = [];
  const native: string[] = [];
  const ctx = {
    deps: {
      isAppFocused: () => o.focused,
      nativeNotify: async (title: string) => { native.push(title); return o.result ?? { shown: true }; },
      notificationAccess: async () => o.access ?? 'on',
    },
    bus: { emit: (_: string, p: { title: string }) => { inApp.push(p.title); } },
    s: { settings: { get: () => ({ notifications: { desktop: o.desktop ?? true, ...(o.off ? { off: o.off } : {}) } }) } },
    log: { warn: () => undefined, info: () => undefined },
  } as unknown as CoreCtx;
  return { svc: new NotificationsService(ctx), inApp, native };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('NotificationsService.notify', () => {
  it('is a toast in the app only while the app is in front', async () => {
    const { svc, inApp, native } = setup({ focused: true });
    svc.notify({ title: 'Done' });
    await settle();
    expect(inApp).toEqual(['Done']);
    expect(native).toEqual([]);
  });

  it('is an OS notification only while the app is not in front', async () => {
    const { svc, inApp, native } = setup({ focused: false });
    svc.notify({ title: 'Done' });
    await settle();
    expect(native).toEqual(['Done']);
    expect(inApp).toEqual([]);
  });

  it('falls back to the toast when no OS notification can go out', async () => {
    for (const o of [{ desktop: false }, { result: { shown: false, error: 'denied' } }]) {
      const { svc, inApp, native } = setup({ focused: false, ...o });
      svc.notify({ title: 'Done' });
      await settle();
      expect(inApp).toEqual(['Done']);
      expect(native.length).toBeLessThanOrEqual(1);
    }
    const off = setup({ focused: false, access: 'off' });
    await off.svc.access();
    off.svc.notify({ title: 'Done' });
    await settle();
    expect(off.native).toEqual([]);
    expect(off.inApp).toEqual(['Done']);
    const quiet = setup({ focused: false });
    quiet.svc.notify({ title: 'Connected', native: false });
    expect(quiet.inApp).toEqual(['Connected']);
  });
});

describe('kinds switched off for desktop notifications', () => {
  it('leaves those kinds out of the OS notifications, as the desktop switch does', async () => {
    const { svc, inApp, native } = setup({ focused: false, off: ['routine', 'channel'] });
    svc.notify({ title: 'Report ready', about: 'routine' });
    svc.notify({ title: 'Ada asks', about: 'question' });
    svc.notify({ title: 'Update ready' });
    await settle();
    expect(native).toEqual(['Ada asks', 'Update ready']);
    expect(inApp).toEqual(['Report ready']);
  });

  it('only mutes a notice that says what it is about', () => {
    expect(mutedKind(['done'], 'done')).toBe(true);
    expect(mutedKind(['done'], 'failed')).toBe(false);
    expect(mutedKind(['done'], undefined)).toBe(false);
    expect(mutedKind(undefined, 'done')).toBe(false);
  });
});

describe('a clicked OS notification', () => {
  /** the service with the click of each OS notification kept, and what the window was asked to do */
  function clicks(o: { openChat?: boolean; failed?: boolean; workflowThreads?: Record<string, { id: string; runId: string }>; steps?: Record<string, string> } = {}) {
    const clicked: (() => void)[] = [];
    const opened: unknown[] = [];
    const shown: (string | undefined)[] = [];
    const inApp: { threadId?: string }[] = [];
    const ctx = {
      deps: {
        isAppFocused: () => false,
        nativeNotify: async (_t: string, _b: string, onClick?: () => void) => { if (onClick) clicked.push(onClick); return o.failed ? { shown: false, error: 'denied' } : { shown: true }; },
        showApp: (threadId?: string) => { shown.push(threadId); },
        ...(o.openChat === false ? {} : { openChat: (to: unknown) => { opened.push(to); } }),
        openWorkflow: (id: string, step?: string) => { opened.push({ workflow: id, ...(step ? { step } : {}) }); },
      },
      bus: { emit: (_: string, p: { threadId?: string }) => { inApp.push(p); } },
      s: {
        settings: { get: () => ({ notifications: { desktop: true } }) },
        threads: { get: (id: string) => ({ id, ...(o.workflowThreads?.[id] ? { workflow: o.workflowThreads[id] } : {}) }) },
        workflows: { stepOf: (id: string) => o.steps?.[id] },
      },
      log: { warn: () => undefined, info: () => undefined },
    } as unknown as CoreCtx;
    return { svc: new NotificationsService(ctx), clicked, opened, shown, inApp };
  }

  it('opens the chat on this computer for one of its own bots', async () => {
    const { svc, clicked, opened, shown } = clicks();
    svc.notify({ title: 'Ada finished', threadId: 'thr_1' });
    svc.notify({ title: 'Launch · Ada', groupId: 'grp_1' });
    await settle();
    clicked.forEach((f) => f());
    expect(opened).toEqual([{ computer: 'local', threadId: 'thr_1' }, { computer: 'local', groupId: 'grp_1' }]);
    expect(shown).toEqual([]);
  });

  it('opens the workflow of a notice about one (an approval waiting, a run that failed)', async () => {
    const { svc, clicked, opened } = clicks();
    svc.notify({ title: 'Morning brief', body: 'Waiting for your approval', workflow: 'wf_1' });
    await settle();
    clicked.forEach((f) => f());
    expect(opened).toEqual([{ workflow: 'wf_1' }]);
  });

  it('opens a question or an approval from a workflow\'s own thread on its board, at the step that asked, never the thread', async () => {
    const { svc, clicked, opened, inApp } = clicks({
      workflowThreads: { thr_step: { id: 'wf_1', runId: 'run_1' }, thr_chat: { id: 'wf_1', runId: 'chat' }, thr_old: { id: 'wf_2', runId: 'run_gone' } },
      steps: { thr_step: 'n_ask' },
    });
    svc.notify({ title: 'Ada asks', threadId: 'thr_step', about: 'question' });
    svc.notify({ title: 'Ada wants to run a command', threadId: 'thr_chat', about: 'question' });
    svc.notify({ title: 'Ada asks', threadId: 'thr_old', about: 'question' });
    svc.notify({ title: 'Ada finished', threadId: 'thr_1' });
    await settle();
    clicked.forEach((f) => f());
    expect(opened).toEqual([{ workflow: 'wf_1', step: 'n_ask' }, { workflow: 'wf_1', step: 'chat' }, { workflow: 'wf_2' }, { computer: 'local', threadId: 'thr_1' }]);
    expect(inApp).toEqual([]);
  });

  it('names the workflow and its step in the notice event, and keeps its thread for a phone to open', async () => {
    const { svc, inApp } = clicks({ failed: true, workflowThreads: { thr_step: { id: 'wf_1', runId: 'run_1' } }, steps: { thr_step: 'n_ask' } });
    svc.notify({ title: 'Ada asks', threadId: 'thr_step', about: 'question' });
    await settle();
    expect(inApp).toMatchObject([{ workflowId: 'wf_1', workflowStep: 'n_ask', threadId: 'thr_step' }]);
  });

  it('names the cloud computer a notice came from, so the window switches to it first', async () => {
    const { svc, clicked, opened } = clicks();
    svc.notify({ title: 'Ada needs you', body: 'On Sarthak’s Cloud Computer', threadId: 'thr_9', computer: 'cloud' });
    svc.notify({ title: 'Bo finished · Acme Cloud Computer', threadId: 'thr_7', computer: 'cloud:team_acme' });
    svc.notify({ title: 'Bo failed · Acme Cloud Computer', computer: 'cloud:team_acme' });
    await settle();
    clicked.forEach((f) => f());
    expect(opened).toEqual([{ computer: 'cloud', threadId: 'thr_9' }, { computer: 'cloud:team_acme', threadId: 'thr_7' }, { computer: 'cloud:team_acme' }]);
  });

  it('only brings the window forward for a notice about no chat, or without a window that can open one', async () => {
    const plain = clicks();
    plain.svc.notify({ title: 'Backup finished' });
    await settle();
    plain.clicked.forEach((f) => f());
    expect(plain.opened).toEqual([]);
    expect(plain.shown).toEqual([undefined]);
    const old = clicks({ openChat: false });
    old.svc.notify({ title: 'Ada finished', threadId: 'thr_1' });
    await settle();
    old.clicked.forEach((f) => f());
    expect(old.shown).toEqual(['thr_1']);
  });

  it('names no chat in the in-app notice of another computer (its id would be looked up on the wrong one)', async () => {
    const { svc, inApp } = clicks({ failed: true });
    svc.notify({ title: 'Ada needs you', threadId: 'thr_9', computer: 'cloud' });
    svc.notify({ title: 'Ada finished', threadId: 'thr_1' });
    await settle();
    expect(inApp.map((p) => p.threadId)).toEqual([undefined, 'thr_1']);
  });
});

describe('the cloud notice counter', () => {
  it('counts each pushed notice on a cloud computer (name and kind, no text), nowhere else', () => {
    const push = { kind: 'done' as const, botId: 'b1', botName: 'Ada', text: 'Finished the report' };
    const mac = setup({ focused: false });
    mac.svc.notify({ title: 'Ada', body: 'Finished', push });
    expect(mac.svc.noticeSeq()).toBe(0);
    const inApp: string[] = [];
    const pushed: unknown[] = [];
    const ctx = {
      deps: { cloud: { publicUrl: '', controlToken: '', backendUrl: '', backendToken: '', maxLiveSessions: 3 }, nativeNotify: async () => ({ shown: false, error: 'headless' }) },
      bus: { emit: (_: string, p: { title: string }) => { inApp.push(p.title); } },
      s: { settings: { get: () => ({ notifications: { desktop: true } }) }, threads: { get: () => undefined }, bots: { get: () => undefined }, push: { notice: (n: unknown) => pushed.push(n) } },
      log: { warn: () => undefined, info: () => undefined },
    } as unknown as CoreCtx;
    const cloud = new NotificationsService(ctx);
    cloud.notify({ title: 'Ada', body: 'Finished the report', threadId: 't1', push });
    cloud.notify({ title: 'Ada', body: 'Which one?', threadId: 't1', push: { ...push, kind: 'needs-you' } });
    cloud.notify({ title: 'Plain', body: 'no push' });
    expect(cloud.noticeSeq()).toBe(2);
    expect(pushed).toHaveLength(2);
    const since = cloud.noticesSince(0);
    expect(since.map((n) => [n.seq, n.kind, n.botName, n.threadId])).toEqual([[1, 'done', 'Ada', 't1'], [2, 'needs-you', 'Ada', 't1']]);
    expect(JSON.stringify(since)).not.toContain('Finished the report');
    expect(cloud.noticesSince(1)).toHaveLength(1);
    expect(cloud.noticesSince(2)).toEqual([]);
  });
});
