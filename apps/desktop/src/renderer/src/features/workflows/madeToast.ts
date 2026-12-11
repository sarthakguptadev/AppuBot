// A bot that makes a workflow from its chat (after the person's Allow there) says so in a toast with Open, unless the
// Workflows page is already on screen. Only for a workflow just made, by a bot the person talked to in this window
// lately, so a workflow seen for the first time later, or one made from another device, stays quiet.
import { create } from 'zustand';
import type { Workflow } from '@appubot/protocol';
import { getState, pushToast, dismissToast, ui, type AppState } from '../../lib/store';
import { t } from '../../lib/i18n';

/** a workflow counts as just made this long after it was */
export const MADE_FRESH_MS = 2 * 60_000;
/** the person talked to the bot here this recently */
export const ASKED_HERE_MS = 30 * 60_000;

/** the bot was sent a message from this window lately (in any of its chats loaded here) */
export function askedHere(s: Pick<AppState, 'threads' | 'convo'>, botId: string, now: number): boolean {
  return s.threads.some((th) => {
    if (th.botId !== botId) return false;
    const c = s.convo[th.id];
    return !!c && c.ids.some((id) => { const m = c.byId[id]; return !!m && m.role === 'user' && m.via === 'desktop' && now - m.createdAt < ASKED_HERE_MS; });
  });
}

/** whether `w`, seen for the first time, is a bot's just-made workflow to tell the person about */
export function madeToTell(w: Workflow, s: Pick<AppState, 'threads' | 'convo' | 'mainPage'>, now: number): boolean {
  return !!w.madeBy && now - w.createdAt < MADE_FRESH_MS && s.mainPage !== 'workflows' && askedHere(s, w.madeBy, now);
}

/** the workflow the page should open next (from a toast's Open or a clicked notice), taken by the page once it has it */
export const useWanted = create<{ id: string | null }>(() => ({ id: null }));
export function takeWanted(has: (id: string) => boolean): string | null {
  const id = useWanted.getState().id;
  if (!id || !has(id)) return null;
  useWanted.setState({ id: null });
  return id;
}

/** Workflows, on `id` */
export function openWorkflow(id: string): void {
  useWanted.setState({ id });
  ui.openPage('workflows');
}

export function tellMade(w: Workflow): void {
  const s = getState();
  if (!madeToTell(w, s, Date.now())) return;
  const bot = s.bots.find((b) => b.id === w.madeBy)?.name;
  if (!bot) return;
  const id = pushToast({
    id: `workflow-made:${w.id}`, title: t('workflows.madeBy', { bot }), body: w.name, level: 'info',
    actions: [{ label: t('workflows.open'), primary: true, onClick: () => { dismissToast(id); openWorkflow(w.id); } }],
  });
}
