// Pictures dropped or pasted onto the board become asset steps: in rows of 4 from where they landed, a new step's
// size plus two grid squares apart; several at once are grouped under one name.
import { WORKFLOW_GRID, WORKFLOW_NODE_SIZE, WorkflowNodeSchema, newId, type FileAttachment, type WorkflowNode } from '@appubot/protocol';
import type { BoardDoc } from '../boardOps';
import type { Point } from '../geometry';

export const ASSETS_PER_ROW = 4;

/** where the `i`th of the files goes, the first at `at` */
export const assetSpot = (at: Point, i: number): Point => ({
  x: at.x + (i % ASSETS_PER_ROW) * (WORKFLOW_NODE_SIZE.w + 2 * WORKFLOW_GRID),
  y: at.y + Math.floor(i / ASSETS_PER_ROW) * (WORKFLOW_NODE_SIZE.h + 2 * WORKFLOW_GRID),
});

/** the board with an asset step for each file at `at` (grouped as `groupName` when there are several), and the new steps' ids */
export function addAssets(d: BoardDoc, files: readonly FileAttachment[], at: Point, groupName: string): { doc: BoardDoc; ids: string[] } {
  const nodes: WorkflowNode[] = files.map((file, i) => WorkflowNodeSchema.parse({ id: newId('wfn'), kind: 'asset', ...assetSpot(at, i), file }));
  const ids = nodes.map((n) => n.id);
  const groups = ids.length > 1 ? [...d.groups, { id: newId('wfg'), name: groupName, ids }] : d.groups;
  return { doc: { ...d, nodes: [...d.nodes, ...nodes], groups }, ids };
}

/** the pictures, clips and sounds among dropped or pasted files */
export const assetFiles = (files: Iterable<File>, ok: (mime: string) => boolean): File[] => [...files].filter((f) => ok(f.type));
