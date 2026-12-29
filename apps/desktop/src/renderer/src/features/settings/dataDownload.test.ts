import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  state: 'connected' as string | null, asked: [] as string[], saved: [] as [string, number][],
  answer: () => new Response('  {"fileId":"f_1","name":"all.zip","size":3}'),
}));
vi.mock('../../lib/gateway', async (real) => ({
  ...(await real<object>()),
  cloudGateway: () => (h.state ? { state: h.state } : null),
  rpc: async (method: string) => { h.asked.push(method); return { fileId: 'f_1', name: 'all.zip', size: 3 }; },
}));
vi.mock('../brain/brainWire', async (real) => ({
  ...(await real<object>()),
  brainTransport: (team?: string) => ({
    fetch: async (path: string, init?: RequestInit) => {
      h.asked.push([init?.method ?? 'GET', path, team].filter(Boolean).join(' '));
      return path === '/export' ? h.answer() : new Response(new Uint8Array([1, 2, 3]), { status: 206 });
    },
  }),
}));
vi.mock('../cloud/remoteFiles', () => ({ saveBlob: (b: Blob, name: string) => { h.saved.push([name, b.size]); } }));

import { downloadData, useDataDownloads } from './dataDownload';

beforeEach(() => { h.state = 'connected'; h.asked = []; h.saved = []; useDataDownloads.setState({}, true); });
const phase = (team = '') => useDataDownloads.getState()[team]?.phase;

describe('download your data', () => {
  it('asks the cloud on screen, then saves the file', async () => {
    const going = downloadData();
    expect(phase()).toBe('making');
    // pressed again meanwhile: the one that is on its way
    await downloadData();
    await going;
    expect(h.asked).toEqual(['cloud.export', 'GET /files/f_1?download=1']);
    expect(h.saved).toEqual([['all.zip', 3]]);
    expect(phase()).toBeUndefined();
  });

  it('asks over HTTP where the person’s own cloud is stopped and takes no connection', async () => {
    for (const state of [null, 'closed', 'unauthorized']) {
      h.state = state;
      h.asked = [];
      await downloadData();
      expect(h.asked, String(state)).toEqual(['POST /export', 'GET /files/f_1?download=1']);
    }
    expect(h.saved).toHaveLength(3);
    // someone else's says so itself
    h.asked = [];
    await downloadData('acc_sam');
    expect(h.asked).toEqual(['cloud.export', 'GET /files/f_1?download=1 acc_sam']);
  });

  it('says when it couldn’t, and can be tried again', async () => {
    h.state = null;
    const ok = h.answer;
    for (const answer of [() => new Response(' {"error":{"code":"unavailable","message":"no"}}'), () => new Response('{"error":{"code":"brain_off"}}', { status: 403 }), () => new Response('  ')]) {
      h.answer = answer;
      await downloadData();
      expect(phase()).toBe('failed');
    }
    expect(h.saved).toEqual([]);
    h.answer = ok;
    await downloadData();
    expect(phase()).toBeUndefined();
    expect(h.saved).toHaveLength(1);
  });
});
