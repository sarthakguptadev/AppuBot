// Edit on a message the bot hasn't read: its words and pictures go back into the composer, a picture the computer keeps as a file with them.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, Part } from '@appubot/protocol';

const seen = vi.hoisted(() => ({ order: [] as string[], fail: false, toasts: 0 }));
vi.mock('../../lib/actions', () => ({ call: async (m: string) => { seen.order.push(m); return { removed: true }; }, sendMessage: async () => true }));
vi.mock('../../lib/gateway', () => ({ serverHas: () => true, errorMessage: String }));
vi.mock('../../lib/store', () => ({ getState: () => ({ threads: [] }), pushToast: () => { seen.toasts++; } }));
vi.mock('../../lib/i18n', () => ({ t: (k: string) => k }));
vi.mock('../cloud/remoteFiles', () => ({ fileBytes: async (f: { url: string }) => { seen.order.push(f.url); if (seen.fail) throw new Error('gone'); return new Uint8Array([1, 2, 3]); } }));
vi.mock('./attachments', () => ({ readImage: async (b: Blob) => ({ mimeType: b.type, data: Buffer.from(await b.arrayBuffer()).toString('base64') }) }));
const { editWaiting, editable } = await import('./queued');

const msg = (parts: Part[]) => ({ id: 'm1', threadId: 't1', parts }) as Message;
const words: Part = { type: 'text', text: 'look' };
const kept: Part = { type: 'image', mimeType: 'image/jpeg', url: '/files/file_1' };

describe('Edit on a waiting message', () => {
  const sent: unknown[] = [];
  beforeEach(() => {
    seen.order = []; seen.fail = false; seen.toasts = 0; sent.length = 0;
    vi.stubGlobal('window', { dispatchEvent: (e: CustomEvent) => { sent.push(e.detail); return true; } });
  });

  it('is there for words and pictures, and not for a file, a voice note or a picture whose bytes are gone', () => {
    expect(editable(msg([words, kept, { type: 'image', mimeType: 'image/png', data: 'AAAA' }]))).toBe(true);
    expect(editable(msg([words, { type: 'image', mimeType: 'image/png' }]))).toBe(false);
    expect(editable(msg([{ type: 'file', file: { id: 'f', name: 'a.pdf', mimeType: 'application/pdf', size: 1, url: '/files/f' } }]))).toBe(false);
  });

  it('puts a picture kept as a file back too, read before the message is taken back', async () => {
    await editWaiting(msg([words, kept, { type: 'image', mimeType: 'image/png', data: 'AAAA' }]));
    expect(seen.order).toEqual(['/files/file_1', 'chat.cancel']);
    expect(sent).toEqual([{ threadId: 't1', text: 'look', images: [{ mimeType: 'image/jpeg', data: 'AQID' }, { mimeType: 'image/png', data: 'AAAA' }], files: [] }]);
  });

  it('leaves the message where it is when its picture can’t be read', async () => {
    seen.fail = true;
    await editWaiting(msg([words, kept]));
    expect(seen.order).toEqual(['/files/file_1']);
    expect([sent, seen.toasts]).toEqual([[], 1]);
  });
});
