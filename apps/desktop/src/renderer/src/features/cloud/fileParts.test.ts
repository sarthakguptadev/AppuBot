import { describe, expect, test } from 'vitest';
import { fileInParts } from './fileParts';

const BYTES = Uint8Array.from({ length: 10 }, (_, i) => i);
const ranged = (asked: string[], o: { fail?: number; whole?: boolean } = {}) => (async (path: string, init?: RequestInit) => {
  const range = new Headers(init?.headers).get('range')!;
  asked.push(`${path} ${range}`);
  if (o.fail === asked.length) return new Response(null, { status: 404 });
  if (o.whole) return new Response(BYTES, { status: 200 });
  const [from, to] = /(\d+)-(\d+)/.exec(range)!.slice(1).map(Number);
  return new Response(BYTES.slice(from!, to! + 1), { status: 206 });
}) as unknown as typeof fetch;
const bytesOf = async (b: Blob) => [...new Uint8Array(await b.arrayBuffer())];

describe('a file in parts', () => {
  test('comes whole and in order, saying how much is here', async () => {
    const asked: string[] = [];
    const seen: number[] = [];
    expect(await bytesOf(await fileInParts(ranged(asked), { fileId: 'f 1', size: 10 }, (n) => seen.push(n), 4))).toEqual([...BYTES]);
    expect(asked).toEqual(['/files/f%201?download=1 bytes=0-3', '/files/f%201?download=1 bytes=4-7', '/files/f%201?download=1 bytes=8-9']);
    expect(seen).toEqual([4, 8, 10]);
  });
  test('is taken as it comes from one that answers no ranges', async () => {
    const asked: string[] = [];
    expect(await bytesOf(await fileInParts(ranged(asked, { whole: true }), { fileId: 'f', size: 10 }, () => undefined, 4))).toEqual([...BYTES]);
    expect(asked).toHaveLength(1);
  });
  test('fails when a part doesn’t come', async () => {
    await expect(fileInParts(ranged([], { fail: 2 }), { fileId: 'f', size: 10 }, () => undefined, 4)).rejects.toThrow('404');
  });
});
