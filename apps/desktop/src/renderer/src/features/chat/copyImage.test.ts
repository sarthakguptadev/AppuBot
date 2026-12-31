import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyImage } from './copyImage';

class Item { constructor(readonly data: Record<string, Promise<Blob>>) {} }

describe('copying a picture', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the clipboard in the press itself, before the picture is read (Safari refuses one asked later)', async () => {
    const png = new Blob(['p'], { type: 'image/png' });
    let answer: (r: { blob: () => Promise<Blob> }) => void = () => {};
    vi.stubGlobal('fetch', () => new Promise((r) => { answer = (x) => r({ ok: true, ...x }); }));
    vi.stubGlobal('ClipboardItem', Item);
    const write = vi.fn(async ([item]: Item[]) => { await item!.data['image/png']; });
    vi.stubGlobal('navigator', { clipboard: { write } });
    const done = copyImage('blob:x');
    expect(write).toHaveBeenCalledTimes(1);
    answer({ blob: async () => png });
    await done;
    await expect(write.mock.calls[0]![0][0]!.data['image/png']).resolves.toBe(png);
  });

  it('says so when the picture can’t be read', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('gone'); });
    vi.stubGlobal('ClipboardItem', Item);
    vi.stubGlobal('navigator', { clipboard: { write: async ([item]: Item[]) => { await item!.data['image/png']; } } });
    await expect(copyImage('blob:x')).rejects.toThrow('gone');
  });
});
