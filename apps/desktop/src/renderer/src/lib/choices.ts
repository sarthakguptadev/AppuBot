// The pickers' choices (a chat's model, effort, fast mode, permission mode and agent; Settings' defaults for new bots)
// show the moment they're picked and stay put while the computer catches up (chat-core `ChoiceSync`): each chat's
// requests go one at a time in the order picked, a pick still waiting is replaced by a newer one of the same kind, and
// what the computer reports meanwhile (an older state's event, an agent's late config update) can't flip the picker
// back. Only a refused request puts the picker back, with a small error.
import { useSyncExternalStore } from 'react';
import { withModelOption, type Bot, type ProviderOptionSelection, type Settings, type Thread } from '@appubot/protocol';
import { ChoiceSync, type ChoiceChange } from '@appubot/chat-core';
import { toastCallError } from './actions';
import { activeComputer, onActiveComputer, rpcTarget } from './gateway';
import { byId, getState, setState, upsertBy } from './store';
import { t } from './i18n';

export const choices = new ChoiceSync();

const threadKey = (id: string) => `thread:${id}`;
const botKey = (id: string) => `bot:${id}`;
const SETTINGS = 'settings';

/** Re-render when a pick shows, settles or goes back. */
function useChoicesVersion(): number {
  return useSyncExternalStore(choices.subscribe, choices.getVersion);
}

/** The chat as the pickers show it: what the computer reports, with picks still standing on top. */
export function useThreadChoices(thread: Thread | undefined): Thread | undefined {
  useChoicesVersion();
  return thread ? choices.view(threadKey(thread.id), thread) : thread;
}

/** Send a pick; resolves to the computer's answer, or undefined when it was replaced or refused (refusals toast). */
async function pick<R>(c: ChoiceChange<R>, errorTitle: string): Promise<R | undefined> {
  const out = await choices.change(c);
  if (out.ok) return 'result' in out ? out.result : undefined;
  if (out.latest) toastCallError(out.error, errorTitle);
  return undefined;
}

const threadAnswer = (t: Thread) => ({ [threadKey(t.id)]: t });

/**
 * `modelOptions`: the model's other options as kept for it (another model starts without the old one's, core's
 * `setModel`): shown with the model, and sent one by one after it. One the model has no more is left out.
 */
export function setThreadModel(thread: Thread, modelId: string, modelOptions?: readonly ProviderOptionSelection[]): Promise<Thread | undefined> {
  const key = threadKey(thread.id);
  const { gw } = rpcTarget();
  return pick({
    lane: key, slot: 'model', show: { [key]: { modelId, ...(modelOptions ? { modelOptions: [...modelOptions] } : {}) } },
    send: async () => {
      let answer = await gw.call('threads.setModel', { id: thread.id, modelId });
      // an option the computer refuses fails the pick (the picker falls back with an error): never shown as applied
      for (const option of modelOptions ?? []) answer = await gw.call('threads.setOption', { id: thread.id, optionId: option.id, value: option.value });
      return answer;
    },
    answered: threadAnswer,
  }, t('app.error.switchModel'));
}

/** The effort also becomes the bot's own (core's `threads.setEffort` does both). */
export function setThreadEffort(thread: Thread, effortId: string): Promise<Thread | undefined> {
  const key = threadKey(thread.id);
  const { gw } = rpcTarget();
  return pick({
    lane: key, slot: 'effort', show: { [key]: { effortId }, [botKey(thread.botId)]: { effort: effortId } },
    send: () => gw.call('threads.setEffort', { id: thread.id, effortId }), answered: threadAnswer,
  }, t('app.error.effort'));
}

/** Fast mode also becomes the bot's own (core's `threads.setFast`). */
export function setThreadFast(thread: Thread, fast: boolean): Promise<Thread | undefined> {
  const key = threadKey(thread.id);
  const { gw } = rpcTarget();
  return pick({
    lane: key, slot: 'fast', show: { [key]: { fast }, [botKey(thread.botId)]: { fast } },
    send: () => gw.call('threads.setFast', { id: thread.id, fast }), answered: threadAnswer,
  }, t('app.error.fastMode'));
}

/** One of the model's other options (Thinking, …); it also becomes the bot's own (core's `threads.setOption`). */
export function setThreadOption(thread: Thread, optionId: string, value: string | boolean): Promise<Thread | undefined> {
  const key = threadKey(thread.id);
  const { gw } = rpcTarget();
  const modelOptions = withModelOption(thread.modelOptions, optionId, value);
  return pick({
    lane: key, slot: `option:${optionId}`, show: { [key]: { modelOptions }, [botKey(thread.botId)]: { modelOptions } },
    send: () => gw.call('threads.setOption', { id: thread.id, optionId, value }), answered: threadAnswer,
  }, t('app.error.saveSettings'));
}

export function setThreadMode(thread: Thread, modeId: string): Promise<Thread | undefined> {
  const key = threadKey(thread.id);
  const { gw } = rpcTarget();
  return pick({ lane: key, slot: 'mode', show: { [key]: { modeId } }, send: () => gw.call('threads.setMode', { id: thread.id, modeId }), answered: threadAnswer }, t('app.error.mode'));
}

/**
 * The bot moves to another agent (its model, when one was picked there, with what that model keeps: its level, speed
 * and other options) and the chat continues on it (core's `switchProvider`). Until the computer has the new agent's
 * lists the picker reads that agent's own (empty thread lists).
 */
export async function switchThreadAgent(thread: Thread, bot: Bot, providerId: string, modelId: string, agentName: string, kept: { effort?: string | undefined; fast?: boolean | undefined; modelOptions?: readonly ProviderOptionSelection[] | undefined } = {}): Promise<void> {
  const key = threadKey(thread.id);
  const own = {
    ...(kept.effort === undefined ? {} : { effort: kept.effort }),
    ...(kept.fast === undefined ? {} : { fast: kept.fast }),
    ...(kept.modelOptions === undefined ? {} : { modelOptions: [...kept.modelOptions] }),
  };
  const { effort: effortId, ...rest } = own;
  const { gw, computer } = rpcTarget();
  const updated = await pick({
    lane: key, slot: 'agent',
    show: {
      [key]: { providerId, modelId, models: [], efforts: [], ...(effortId === undefined ? {} : { effortId }), ...rest },
      [botKey(bot.id)]: { providerId, ...(modelId ? { modelId } : {}), ...own },
    },
    send: () => gw.call('bots.update', { id: bot.id, patch: { providerId, ...(modelId ? { modelId } : {}), ...own } }),
    answered: (b) => ({ [botKey(b.id)]: b }),
  }, t('app.error.switchAgent', { name: agentName }));
  // settled on the computer it was picked on only: after a switch the answer belongs to the other computer's roster
  if (updated && activeComputer() === computer) setState((st) => ({ bots: upsertBy(st.bots, updated, byId) }));
}

/* ---------- settings ---------- */

/**
 * Settings live in the store (every page reads them there), so the picks are laid over the computer's copy as it
 * arrives (`settingsFromServer`: the hello, `settings.updated`, an update's answer) and again whenever a pick shows,
 * settles or goes back: fields that stopped standing get the computer's value back, the rest of the store is left be.
 */
let serverSettings: Settings | null = null;
let shownFields = new Set<string>();

function showSettings(base: Settings | null): void {
  if (!base) return;
  const standing = choices.standing(SETTINGS);
  const back = [...shownFields].filter((f) => !(f in standing));
  shownFields = new Set(Object.keys(standing));
  if (!back.length && !shownFields.size && base === getState().settings) return;
  const server = (serverSettings ?? {}) as Record<string, unknown>;
  setState({ settings: { ...base, ...Object.fromEntries(back.map((f) => [f, server[f]])), ...standing } as Settings });
}

choices.subscribe(() => {
  if (shownFields.size || Object.keys(choices.standing(SETTINGS)).length) showSettings(getState().settings);
});

/**
 * Switching computers: the other computer's picks and remembered settings stop standing here (its own settings
 * arrive with its snapshot). Sends already queued still land on the computer they were picked on — their target
 * was captured when they were made — but settle into nothing on this screen.
 */
onActiveComputer(() => {
  serverSettings = null;
  shownFields = new Set();
  choices.reset();
});

/** The computer's settings arrived: they become the store's, under any picks still standing. */
export function settingsFromServer(s: Settings): void {
  serverSettings = s;
  showSettings(s);
}

/**
 * Change settings: shown at once, sent in order (a waiting change of the same fields is replaced by a newer one), the
 * picker put back with an error only if the computer refuses. Nested objects (computer, approvals, notifications,
 * gateway) must be sent whole.
 */
export async function updateSettings(patch: Partial<Settings>): Promise<Settings | undefined> {
  const { gw, computer } = rpcTarget();
  const out = await choices.change({
    lane: SETTINGS, slot: Object.keys(patch).sort().join(','), show: { [SETTINGS]: patch as Record<string, unknown> },
    send: () => gw.call('settings.update', patch), answered: (s) => ({ [SETTINGS]: s }),
  });
  if (out.ok && 'result' in out) {
    // settled after a switch: the answer is the other computer's settings, never shown as this one's
    if (activeComputer() !== computer) return getState().settings ?? undefined;
    settingsFromServer(out.result);
    return out.result;
  }
  if (out.ok) return getState().settings ?? undefined;
  if (out.latest) toastCallError(out.error, t('app.error.saveSettings'));
  return undefined;
}
