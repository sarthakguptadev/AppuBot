import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  handler: null as null | ((e: unknown, req: unknown) => Promise<unknown>),
  picked: [] as string[],
}));

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: async () => ({ canceled: h.picked.length === 0, filePaths: h.picked }) },
  ipcMain: { handle: (_channel: string, fn: typeof h.handler) => { h.handler = fn; } },
}));

const webp = (size = 64) => {
  const b = new Uint8Array(size);
  b.set(new TextEncoder().encode('RIFF'), 0);
  b.set(new TextEncoder().encode('WEBP'), 8);
  return b;
};

describe('the chat picture', async () => {
  const { KEEP_MAX_BYTES, PICK_MAX_BYTES, chatPicturePath, isWebp, registerChatPictureIpc } = await import('./chatPicture');
  let dir = '';
  const call = (req: unknown) => h.handler!({ sender: {} }, req);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'chat-picture-'));
    h.picked = [];
    registerChatPictureIpc(dir);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('tells a WebP from anything else', () => {
    expect(isWebp(webp())).toBe(true);
    expect(isWebp(new TextEncoder().encode('\x89PNG\r\n\x1a\n....'))).toBe(false);
    expect(isWebp(webp().subarray(0, 12))).toBe(false);
  });

  it('keeps one WebP in the data folder, loads it back and clears it', async () => {
    expect(await call({ op: 'load' })).toBeNull();
    const bytes = webp();
    expect(await call({ op: 'save', bytes })).toBe(true);
    expect(new Uint8Array(readFileSync(chatPicturePath(dir)))).toEqual(bytes);
    expect(await call({ op: 'load' })).toEqual(bytes);
    expect(await call({ op: 'clear' })).toBe(true);
    expect(existsSync(chatPicturePath(dir))).toBe(false);
    expect(await call({ op: 'load' })).toBeNull();
  });

  it('refuses to keep anything but a WebP of a sane size', async () => {
    await expect(call({ op: 'save', bytes: new TextEncoder().encode('not a picture at all') })).rejects.toThrow();
    await expect(call({ op: 'save', bytes: 'RIFF....WEBP' })).rejects.toThrow();
    await expect(call({ op: 'save', bytes: webp(KEEP_MAX_BYTES + 1) })).rejects.toThrow();
    await expect(call({ op: 'remove' })).rejects.toThrow();
    expect(existsSync(chatPicturePath(dir))).toBe(false);
  });

  it('reads the picked file once, and nothing when the pick is cancelled', async () => {
    expect(await call({ op: 'pick' })).toBeNull();
    const picked = join(dir, 'holiday.jpg');
    writeFileSync(picked, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    h.picked = [picked];
    expect(await call({ op: 'pick' })).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    expect(PICK_MAX_BYTES).toBeGreaterThan(KEEP_MAX_BYTES);
  });
});
