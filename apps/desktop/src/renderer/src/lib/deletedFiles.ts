/**
 * Files deleted from a computer, so a chat never draws them again (features/chat/deletedParts.ts): the ones deleted
 * here, and the ones the computer says were (`files.deleted`, a chat's page, its answer for the file). Kept across
 * launches and shared by this browser's open windows, so a chat's first frame is already without them. Ids only, never
 * what was in a file.
 */
import { cloudFilesDir, serverSlot } from '@appubot/chat-core';
import { create } from 'zustand';
import { computerOnScreen } from './store';

const KEY = 'appubot.deletedFiles';
const MAX = 3000;

/** by `<computer|local>:<file id>` */
export type DeletedFiles = ReadonlySet<string>;

export const deletedKey = (computer: string | null, id: string): string => `${computer ?? 'local'}:${id}`;

function kept(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
  } catch { return []; }
}

export const useDeletedFiles = create<{ files: DeletedFiles }>()(() => ({ files: new Set(kept()) }));

/** They were deleted from `computer` (as features/cloud/remoteFiles.ts names it; null: this Mac). */
export function markDeleted(computer: string | null, ids: readonly string[]): void {
  const { files } = useDeletedFiles.getState();
  const fresh = ids.map((id) => deletedKey(computer, id)).filter((k) => !files.has(k));
  if (!fresh.length) return;
  // over what another window has written meanwhile
  const next = [...new Set([...kept(), ...files, ...fresh])].slice(-MAX);
  useDeletedFiles.setState({ files: new Set(next) });
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* full: known for this run */ }
}

/** The same, from the computer on screen. */
export function filesDeleted(ids: readonly string[]): void {
  const on = computerOnScreen();
  markDeleted(on === 'local' ? null : cloudFilesDir(on.startsWith('server:') ? serverSlot(on.slice(7)) : on.slice('cloud:'.length)), ids);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY) useDeletedFiles.setState((s) => ({ files: new Set([...kept(), ...s.files]) })); });
}

/** Whether a computer's answer for a file says that it was deleted; one that isn't there may only not be there yet. */
export async function saysDeleted(res: Response): Promise<boolean> {
  return res.status === 404 && ((await res.json().catch(() => null)) as { error?: { code?: unknown } } | null)?.error?.code === 'deleted';
}
