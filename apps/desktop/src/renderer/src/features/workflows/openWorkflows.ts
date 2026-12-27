// Which workflows can be shown: the ones listed, and the blank ones made here that nothing has been changed in yet
// (never saved, so never kept between runs of the app). Read from the list as it came, so it can be asked often.
import { getState, type AppState } from '../../lib/store';
import { WORKFLOWS_KEY } from './workflowsClient';

/** blank workflows' ids */
export const blankWorkflows = new Set<string>();

type Listed = { id?: unknown; name?: unknown; lastRun?: { status?: unknown } };
const listed = (s: Pick<AppState, 'remembered'>): Listed[] | null => { const v = s.remembered[WORKFLOWS_KEY]?.value; return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : null; };

/** Whether workflow `id` is still there (yes while the list isn't here yet). */
export function workflowIsThere(id: string, s: Pick<AppState, 'remembered'> = getState()): boolean {
  const list = blankWorkflows.has(id) ? null : listed(s);
  return !list || list.some((w) => w.id === id);
}
/** a listed workflow's name, and how its last run stands */
export function workflowNamed(s: Pick<AppState, 'remembered'>, id: string): string | undefined { const n = listed(s)?.find((w) => w.id === id)?.name; return typeof n === 'string' ? n : undefined; }
export function workflowRunStatus(s: Pick<AppState, 'remembered'>, id: string): string | undefined { const v = listed(s)?.find((w) => w.id === id)?.lastRun?.status; return typeof v === 'string' ? v : undefined; }
