/**
 * What a browser keeps of a cloud's files so a chat seen before shows whole at once (web/keptFiles.ts sets it): the pages
 * its bots made and the pictures in it. Null in the desktop app, whose core and main keep files on disk.
 */
export interface KeptFile { data: string | Uint8Array; type: string; /** when it was last read from the cloud */ checkedAt: number }

export interface WebKeep {
  /** `computer`: as features/cloud/remoteFileCore.ts names it (`computerKey`) */
  read(computer: string, id: string): Promise<KeptFile | null>;
  save(computer: string, id: string, file: KeptFile): Promise<void>;
  /** lets go of these files of a computer, or of all it has */
  forget(computer: string, ids?: readonly string[]): Promise<void>;
  /** the address of the empty sandboxed document a kept page is drawn in (the backend's `/pages/frame`) */
  frameUrl(dark: boolean): string;
}

let keep: WebKeep | null = null;
export const setWebKeep = (k: WebKeep | null): void => { keep = k; };
export const webKeep = (): WebKeep | null => keep;
