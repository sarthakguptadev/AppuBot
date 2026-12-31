/**
 * Files on this computer that a bot or its agent names, and the ones the app reads from a bot's folder by itself.
 * Where the app runs apart from the user the bots run as (`CoreDeps.userFiles`), a file a bot names is opened as that
 * user, so it reaches what the bot itself could. Everywhere else this process opens it, as `plainFiles` does.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface UserFiles {
  read(path: string): Promise<Buffer>;
  readSync(path: string): Buffer;
  /** makes the folders it needs */
  write(path: string, text: string): Promise<void>;
  copySync(from: string, to: string): void;
  /** the file for a library that opens it itself: read it at `path`, then call `done` */
  lend(path: string): Promise<{ path: string; done(): void }>;
  /** a file the app reads from a bot's folder by itself (a skill, its memory); refuses one that is the app's own state */
  ownSync(path: string): Buffer;
}

export const plainFiles: UserFiles = {
  read: (path) => readFile(path),
  readSync: (path) => readFileSync(path),
  write: async (path, text) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text, 'utf8'); },
  copySync: (from, to) => copyFileSync(from, to),
  lend: async (path) => ({ path, done: () => undefined }),
  ownSync: (path) => readFileSync(path),
};

export const userFilesOf = (deps: { userFiles?: UserFiles }): UserFiles => deps.userFiles ?? plainFiles;
