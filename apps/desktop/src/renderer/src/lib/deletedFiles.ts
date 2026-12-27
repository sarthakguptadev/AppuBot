/**
 * Files deleted from the computer on screen, so a chat never draws them again (features/chat/deletedParts.ts): the ones
 * deleted in this window, and the ones the computer answers it no longer has. Kept across launches and shared by this
 * browser's open windows, so a chat's first frame is already without them. Ids only, never what was in a file.
 */
import { create } from 'zustand';

const KEY = 'appubot.deletedFiles';
const MAX = 3000;
/** a file is on its way up for this long after its message: until then "no such file" may only mean "not yet" */
export const UPLOAD_MS = 10 * 60_000;

/** by `<computer|local>:<file id>`: 0, it was deleted; else when the computer last answered that it has no such file */
export type DeletedMarks = Readonly<Record<string, number>>;

export const deletedKey = (computer: string | null, id: string): string => `${computer ?? 'local'}:${id}`;

function kept(): Record<string, number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? Object.fromEntries(v.filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number')) : {};
  } catch { return {}; }
}

export const useDeletedFiles = create<{ marks: DeletedMarks }>()(() => ({ marks: kept() }));

/** over what another window has written meanwhile, the newest `MAX` */
function change(fn: (marks: Record<string, number>) => void): void {
  const marks = { ...kept(), ...useDeletedFiles.getState().marks };
  fn(marks);
  const entries = Object.entries(marks).slice(-MAX);
  useDeletedFiles.setState({ marks: Object.fromEntries(entries) });
  try { localStorage.setItem(KEY, JSON.stringify(entries)); } catch { /* full: known for this run */ }
}

/** They were deleted. */
export function markDeleted(computer: string | null, ids: readonly string[]): void {
  if (ids.length) change((m) => { for (const id of ids) m[deletedKey(computer, id)] = 0; });
}

/** The computer has no such file: deleted, or not there yet (`isDeleted` tells by its message's age). */
export function markMissing(computer: string | null, id: string, now = Date.now()): void {
  const key = deletedKey(computer, id);
  if (useDeletedFiles.getState().marks[key] !== 0) change((m) => { m[key] = now; });
}

/** Whether a message's file is gone for good; `at`: when the message was last written. */
export function isDeleted(marks: DeletedMarks, key: string, at: number): boolean {
  const mark = marks[key];
  return mark !== undefined && (mark === 0 || mark - at > UPLOAD_MS);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY) useDeletedFiles.setState((s) => ({ marks: { ...s.marks, ...kept() } })); });
}

/** A computer's answer that it has no such file. `deleted`: it said the file was deleted. */
export class NoSuchFile extends Error {
  constructor(message: string, readonly deleted: boolean) { super(message); this.name = 'NoSuchFile'; }
}

/** What a 404 says of the file asked for; null for one that isn't about a file (the cloud's gateway is off). */
export async function noSuchFile(res: Response, message: string): Promise<NoSuchFile | null> {
  if (res.status !== 404) return null;
  const code = ((await res.json().catch(() => null)) as { error?: { code?: unknown } } | null)?.error?.code;
  return code === 'deleted' || code === 'not_found' ? new NoSuchFile(message, code === 'deleted') : null;
}

/** Remembers a `NoSuchFile`; anything else that went wrong says nothing about the file. */
export function noteNoSuchFile(computer: string | null, id: string, e: unknown): void {
  if (!(e instanceof NoSuchFile)) return;
  if (e.deleted) markDeleted(computer, [id]);
  else markMissing(computer, id);
}
