// Dragging in the Library, pure: what is being dragged, what it is over, and whether it may land there (and why
// not). The page (useDrag.tsx) follows the pointer; its tests share these.
import { ANY_BOT, LIBRARY_FOLDER_DEPTH, branchHeight, folderBranch, folderLevel, type LibraryFolder, type LibraryItem } from '@appubot/protocol';
import { canNest } from './folders';

/** how far the pointer goes before a press becomes a drag */
export const DRAG_START = 6;
/** a folder row's top and bottom share that puts a folder before or after it instead of into it */
export const DRAG_BAND = 0.28;
/** how long a drag rests on a closed row, a crumb or a tile before it opens */
export const SPRING_MS = 700;
/** how long a landing shows on the row or tile it landed on */
export const FLASH_MS = 900;
/** how far from a list's top or bottom edge dragging scrolls it, and how fast at most (px a frame) */
export const DRAG_EDGE = 48;
export const DRAG_SPEED = 14;

export type Dragged = { kind: 'files'; files: LibraryItem[] } | { kind: 'folder'; folder: LibraryFolder };

/** where a drag can land: a bot's row or crumb, a folder (row, favourite row, crumb, tile), Not in a folder, the new-folder tile */
export type DropSpot =
  | { kind: 'bot'; botId: string }
  | { kind: 'folder'; folderId: string; lines?: boolean }
  | { kind: 'unsorted' }
  | { kind: 'ghost'; botId: string; parentId: string | null };

/** over a folder row: into it, or before or after it among its siblings */
export type Zone = 'into' | 'before' | 'after';

export type Landing =
  | { ok: true; zone: Zone; /** what it lands in, null for a bot's top */ into: string | null; /** for a line: the sibling it goes before */ before?: string | null }
  | { ok: false; why: 'otherBot' | 'mixed' }
  | null;

/** which part of a row the pointer is in (top and bottom bands only where lines are allowed) */
export function zoneOf(y: number, top: number, height: number, lines: boolean): Zone {
  if (!lines || height <= 0) return 'into';
  const at = (y - top) / height;
  return at < DRAG_BAND ? 'before' : at > 1 - DRAG_BAND ? 'after' : 'into';
}

/** the bot every dragged file is of: a workflow's outputs go with any (ANY_BOT when all are); null: more than one */
export function botOfFiles(files: readonly LibraryItem[]): string | null {
  if (!files.length) return null;
  let bot = ANY_BOT;
  for (const f of files) {
    if (f.workflow) continue;
    if (bot === ANY_BOT) bot = f.botId;
    else if (f.botId !== bot) return null;
  }
  return bot;
}

/**
 * Whether a drag may land on a spot, and where it then goes. Null: the spot takes nothing from this drag (a folder
 * into itself or its own branch, where it already is, past the depth limit, or files with nowhere to go).
 * Files of another bot, or of several bots together, are refused with the reason.
 */
export function land(d: Dragged, spot: DropSpot, folders: readonly LibraryFolder[], zone: Zone = 'into'): Landing {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const target = spot.kind === 'folder' ? byId.get(spot.folderId) : undefined;
  if (spot.kind === 'folder' && !target) return null;
  const spotBot = spot.kind === 'bot' || spot.kind === 'ghost' ? spot.botId : target?.botId;
  if (d.kind === 'files') {
    const bot = botOfFiles(d.files);
    if (spot.kind === 'unsorted') return d.files.some((f) => f.folderId) ? { ok: true, zone: 'into', into: null } : null;
    if (!bot) return { ok: false, why: 'mixed' };
    if (bot !== ANY_BOT && spotBot !== bot) return { ok: false, why: 'otherBot' };
    if (spot.kind === 'ghost') return canNest(folders, byId, spot.parentId) ? { ok: true, zone: 'into', into: spot.parentId } : null;
    const into = spot.kind === 'folder' ? spot.folderId : null;
    if (d.files.every((f) => (f.folderId ?? null) === into)) return null;
    return { ok: true, zone: 'into', into };
  }
  const f = byId.get(d.folder.id);
  if (!f || spot.kind === 'unsorted' || spot.kind === 'ghost') return null;
  if (spotBot !== f.botId) return { ok: false, why: 'otherBot' };
  const line = spot.kind === 'folder' && spot.lines && zone !== 'into';
  const parent = spot.kind === 'bot' ? null : line ? target!.parentId : target!.id;
  if (parent && folderBranch(folders, f.id).has(parent)) return null;
  if (folderLevel(folders, parent) + branchHeight(folders, f.id) > LIBRARY_FOLDER_DEPTH) return null;
  if (!line) return parent === f.parentId ? null : { ok: true, zone: 'into', into: parent };
  if (target!.id === f.id) return null;
  const siblings = folders.filter((x) => x.botId === f.botId && x.parentId === parent && x.id !== f.id);
  const at = siblings.findIndex((x) => x.id === target!.id);
  const before = zone === 'before' ? target!.id : siblings[at + 1]?.id ?? null;
  const now = folders.filter((x) => x.botId === f.botId && x.parentId === f.parentId);
  if (f.parentId === parent && now[now.indexOf(f) + 1]?.id === (before ?? undefined)) return null;
  return { ok: true, zone, into: parent, before };
}

/** a list's scroll step while dragging near its edge (0 away from it) */
export function dragScroll(y: number, top: number, bottom: number): number {
  if (y < top + DRAG_EDGE) return -Math.min(DRAG_SPEED, Math.ceil(((top + DRAG_EDGE - y) / DRAG_EDGE) * DRAG_SPEED));
  if (y > bottom - DRAG_EDGE) return Math.min(DRAG_SPEED, Math.ceil(((y - (bottom - DRAG_EDGE)) / DRAG_EDGE) * DRAG_SPEED));
  return 0;
}
