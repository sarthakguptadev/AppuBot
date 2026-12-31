import { afterEach, describe, expect, it, vi } from 'vitest';
import { blobUrl, bytesAt, dropBlobUrl, isSmall } from './blobUrl';

describe('the bytes behind an address', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('are the ones it was made from, never fetched (the page may not fetch a blob: address)', async () => {
    const fetched = vi.fn(async () => { throw new Error('refused'); });
    vi.stubGlobal('fetch', fetched);
    const blob = new Blob(['p'], { type: 'image/jpeg' });
    const url = blobUrl(blob);
    expect(await bytesAt(url)).toBe(blob);
    expect(fetched).not.toHaveBeenCalled();
    dropBlobUrl(url);
    await expect(bytesAt(url)).rejects.toThrow('refused');
  });

  it('are read out of a data: address', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('refused'); });
    const png = await bytesAt(`data:image/png;base64,${btoa('hi')}`);
    expect([png.type, await png.text()]).toEqual(['image/png', 'hi']);
    const svg = await bytesAt('data:image/svg+xml;utf8,%3Csvg/%3E');
    expect([svg.type, await svg.text()]).toEqual(['image/svg+xml;utf8', '<svg/>']);
  });

  it('are fetched from this computer', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
    await expect(bytesAt('http://127.0.0.1/files/f')).rejects.toThrow('404');
  });
});

it('a small copy’s address gives the whole picture’s bytes', async () => {
  const whole = new Blob(['whole']);
  const url = blobUrl(new Blob(['small']), async () => whole);
  expect(isSmall(url)).toBe(true);
  expect(await bytesAt(url)).toBe(whole);
  dropBlobUrl(url);
  expect(isSmall(url)).toBe(false);
});
