/** Pictures sent to the cloud from the desktop: packed on their way, and told of so their small copies follow. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PACK_FROM } from '../cloud/pictures';

vi.mock('../../lib/native', () => ({ native: () => ({ version: '1' }) }));
import { brainWireClient, onPictureSent, type BrainWireTransport } from './brainWire';

function rig() {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4032, height: 3024, close() {} }));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage() {} }; }
    async convertToBlob({ type }: { type: string }) { return new Blob([new Uint8Array(PACK_FROM + 1)], { type }); }
  });
  const up: { path: string; name: string; type: string; size: number }[] = [];
  const t: BrainWireTransport = {
    base: 'brain',
    deviceId: () => 'd',
    socketUrl: async () => 'ws://x',
    fetch: (async (path: string, init: RequestInit) => {
      const file = (await new Response(init.body, { headers: init.headers }).formData()).get('file') as File;
      up.push({ path, name: file.name, type: file.type, size: file.size });
      return Response.json({ id: 'f_1', name: file.name, mimeType: file.type, size: file.size });
    }) as unknown as typeof fetch,
  };
  const sent: string[] = [];
  onPictureSent((account, id, bytes, type) => { sent.push(`${account} ${id} ${bytes.length} ${type}`); });
  return { client: brainWireClient(t, { account: 'acc_1' }), up, sent };
}
afterEach(() => vi.unstubAllGlobals());

describe('a file sent to the cloud from the desktop', () => {
  it('a photo goes up packed, under its new name', async () => {
    const r = rig();
    await r.client.upload!(new Blob([new Uint8Array(PACK_FROM * 4)], { type: 'image/jpeg' }), 'IMG_1.JPG');
    expect(r.up).toEqual([{ path: '/api/files', name: 'IMG_1.webp', type: 'image/webp', size: PACK_FROM + 1 }]);
    expect(r.sent).toEqual([`acc_1 f_1 ${PACK_FROM + 1} image/webp`]);
  });

  it('one the cloud refuses fails with its own code and words', async () => {
    const t: BrainWireTransport = { base: 'brain', deviceId: () => 'd', socketUrl: async () => 'ws://x', fetch: (async () => Response.json({ error: { code: 'too_large', message: 'That file is too large.' } }, { status: 413 })) as unknown as typeof fetch };
    await expect(brainWireClient(t).upload!(new Blob(['x']), 'a.bin')).rejects.toMatchObject({ code: 'too_large', message: 'That file is too large.' });
  });

  it('a bot goes up as one, which the plan’s file limit isn’t for', async () => {
    const r = rig();
    await r.client.upload!(new Blob([new Uint8Array(8)], { type: 'application/zip' }), 'ada.appubot-bot.zip', { bundle: true });
    expect(r.up).toMatchObject([{ path: '/api/files?bundle=1', name: 'ada.appubot-bot.zip' }]);
  });

  it('anything else goes up as it is', async () => {
    const r = rig();
    await r.client.upload!(new Blob([new Uint8Array(PACK_FROM * 4)], { type: 'application/pdf' }), 'a.pdf');
    expect(r.up).toEqual([{ path: '/api/files', name: 'a.pdf', type: 'application/pdf', size: PACK_FROM * 4 }]);
    expect(r.sent).toEqual([]);
  });
});
