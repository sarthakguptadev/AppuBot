/**
 * Folders for workflows (protocol `WorkflowFolders`), as plain data shared by the computer that keeps them and the
 * screen that shows a change before the computer answers: a new folder (the workflows named go in it), a new name,
 * a folder gone (its workflows go back to none), workflows moved into one or out of all. A change that can't be made
 * throws a `FolderRefusal`; one that changes nothing gives back the same object.
 */
import { WORKFLOW_FOLDERS_MAX, WORKFLOW_FOLDER_NAME_MAX, type WorkflowFolderAction, type WorkflowFolders } from '@appubot/protocol';

export const NO_FOLDERS: WorkflowFolders = { folders: [], placement: {} };

export type FolderRefusalReason = 'name' | 'too-many' | 'unknown-folder' | 'unknown-workflow' | 'taken-id';
export class FolderRefusal extends Error {
  constructor(readonly reason: FolderRefusalReason) { super(`Folder change refused: ${reason}`); this.name = 'FolderRefusal'; }
}

export function folderName(name: string): string {
  const v = name.trim();
  if (!v || v.length > WORKFLOW_FOLDER_NAME_MAX) throw new FolderRefusal('name');
  return v;
}

/** the placements of workflows that still exist, in folders that still exist */
export function prunedFolders(f: WorkflowFolders, workflows: { has: (id: string) => boolean }): WorkflowFolders {
  const folders = new Set(f.folders.map((x) => x.id));
  const all = Object.entries(f.placement);
  const kept = all.filter(([w, folder]) => workflows.has(w) && folders.has(folder));
  return kept.length === all.length ? f : { ...f, placement: Object.fromEntries(kept) };
}

/** the folder a workflow is in, or null */
export const folderOf = (f: WorkflowFolders | undefined, workflowId: string): string | null => {
  const id = f?.placement[workflowId];
  return id !== undefined && f!.folders.some((x) => x.id === id) ? id : null;
};

const known = (f: WorkflowFolders, id: string) => { if (!f.folders.some((x) => x.id === id)) throw new FolderRefusal('unknown-folder'); };
function put(placement: Record<string, string>, ids: readonly string[], folder: string, workflows: { has: (id: string) => boolean }): Record<string, string> {
  const next = { ...placement };
  for (const id of new Set(ids)) {
    if (!workflows.has(id)) throw new FolderRefusal('unknown-workflow');
    next[id] = folder;
  }
  return next;
}
const same = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

export function applyFolderAction(f: WorkflowFolders, a: WorkflowFolderAction, workflows: { has: (id: string) => boolean }): WorkflowFolders {
  switch (a.type) {
    case 'create': {
      if (f.folders.length >= WORKFLOW_FOLDERS_MAX) throw new FolderRefusal('too-many');
      if (f.folders.some((x) => x.id === a.id)) throw new FolderRefusal('taken-id');
      const folder = { id: a.id, name: folderName(a.name) };
      return { folders: [...f.folders, folder], placement: a.workflowIds?.length ? put(f.placement, a.workflowIds, folder.id, workflows) : f.placement };
    }
    case 'rename': {
      known(f, a.folderId);
      const name = folderName(a.name);
      if (f.folders.some((x) => x.id === a.folderId && x.name === name)) return f;
      return { ...f, folders: f.folders.map((x) => (x.id === a.folderId ? { ...x, name } : x)) };
    }
    case 'delete': {
      known(f, a.folderId);
      return { folders: f.folders.filter((x) => x.id !== a.folderId), placement: Object.fromEntries(Object.entries(f.placement).filter(([, id]) => id !== a.folderId)) };
    }
    case 'place': {
      let placement: Record<string, string>;
      if (a.folderId === null) {
        placement = { ...f.placement };
        for (const id of a.workflowIds) delete placement[id];
      } else {
        known(f, a.folderId);
        placement = put(f.placement, a.workflowIds, a.folderId, workflows);
      }
      return same(placement, f.placement) ? f : { ...f, placement };
    }
  }
}
