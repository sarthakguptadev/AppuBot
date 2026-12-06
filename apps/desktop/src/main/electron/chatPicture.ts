// The person's own picture behind the chat (Settings › Appearance › Chat background): picked here, read in the window,
// which decodes it (PNG, JPEG or WebP), shrinks it to the screen and sends it back as a WebP, kept in the app's data
// folder as one file. The picked file itself is never kept or pointed to, so moving or deleting it changes nothing.
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, dialog, ipcMain } from 'electron';

/** a picked picture larger than this is refused (the window shrinks it to the screen anyway) */
export const PICK_MAX_BYTES = 40 * 1024 * 1024;
/** what the window sends back to keep: a screen-sized WebP is far below this */
export const KEEP_MAX_BYTES = 12 * 1024 * 1024;
export const PICTURE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'];

export function chatPicturePath(dataDir: string): string {
  return join(dataDir, 'chat-background', 'picture.webp');
}

/** whether bytes are a WebP file (RIFF….WEBP) */
export function isWebp(bytes: Uint8Array): boolean {
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  return bytes.length > 12 && tag(0) === 'RIFF' && tag(8) === 'WEBP';
}

export function registerChatPictureIpc(dataDir: string): void {
  const file = chatPicturePath(dataDir);
  ipcMain.handle('appubot:chatPicture', async (e, req: { op?: string; bytes?: unknown }) => {
    switch (req?.op) {
      case 'pick': {
        const win = BrowserWindow.fromWebContents(e.sender);
        const opts = { properties: ['openFile' as const], filters: [{ name: 'Images', extensions: PICTURE_EXTENSIONS }] };
        const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
        const path = res.canceled ? undefined : res.filePaths[0];
        if (!path || statSync(path).size > PICK_MAX_BYTES) return null;
        return new Uint8Array(await readFile(path));
      }
      case 'load':
        return existsSync(file) ? new Uint8Array(await readFile(file)) : null;
      case 'save': {
        const bytes = req.bytes;
        if (!(bytes instanceof Uint8Array) || bytes.length > KEEP_MAX_BYTES || !isWebp(bytes)) throw new Error('Not a picture to keep');
        mkdirSync(join(dataDir, 'chat-background'), { recursive: true });
        writeFileSync(`${file}.tmp`, bytes);
        renameSync(`${file}.tmp`, file);
        return true;
      }
      case 'clear':
        rmSync(file, { force: true });
        return true;
      default:
        throw new Error(`Unknown chat picture op: ${String(req?.op)}`);
    }
  });
}
