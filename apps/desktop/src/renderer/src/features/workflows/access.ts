// What the person may do with the workflow on screen: whether they own the computer (owner-only parts of the page,
// such as building a workflow by chat, show only to them) and why, if at all, the workflow is only to look at.
import { createContext, useContext } from 'react';

export type WorkflowLock = 'newer' | 'viewOnly';

export interface WorkflowAccess {
  /** this window is the computer's owner (the computer itself, or its owner's own device) */
  owner: boolean;
  /** the workflow can't be changed, run or renamed here */
  readOnly: boolean;
}

/**
 * Why the workflow can't be changed here: it has steps from a later version of AppuBot (`newer`: saving it would lose
 * them), or this device may only look at the computer (`viewOnly`). Undefined when it can be changed.
 */
export function lockOf(o: { newer: boolean; role: 'owner' | 'full' | 'limited' | null }): WorkflowLock | undefined {
  if (o.newer) return 'newer';
  if (o.role === 'limited') return 'viewOnly';
  return undefined;
}

export const WorkflowAccessContext = createContext<WorkflowAccess>({ owner: true, readOnly: false });
export const useWorkflowAccess = (): WorkflowAccess => useContext(WorkflowAccessContext);
