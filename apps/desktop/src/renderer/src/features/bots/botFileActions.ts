/**
 * A bot as a file and back (protocol `botFile.ts`): Export in a bot's menu saves its `.appubot` file, and New bot's
 * preview adds one (chat-core `addBotFile`: the person's own agent and model, Ask, routines paused).
 */
import { create } from 'zustand';
import { BOT_FILE_EXTENSION, botFileName, botShapesOf, botFileText, type Bot, type BotFile } from '@appubot/protocol';
import { addBotFile, exportBotFile, type BotFileAgent, type BotFileRpc } from '@appubot/chat-core';
import { openBot } from '../../lib/actions';
import { countDirectoryAdd } from '../../lib/directory';
import { activeComputer, errorMessage, rpc } from '../../lib/gateway';
import { whenCloudReady } from '../../lib/outbox';
import { t } from '../../lib/i18n';
import { native } from '../../lib/native';
import { getState, pushToast } from '../../lib/store';

const call = rpc as unknown as BotFileRpc;

/** Saves a bot's file where the person picks (Downloads to start). */
export async function exportBot(bot: Bot): Promise<void> {
  try {
    const file = await exportBotFile(call, bot, { characters: getState().characters });
    const name = botFileName(file);
    const text = botFileText(file);
    const save = native().saveFile;
    if (save) { await save({ name, text, filter: { name: 'AppuBot', extensions: [BOT_FILE_EXTENSION] } }); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  } catch (e) {
    pushToast({ title: t('bots.export.failed'), body: errorMessage(e), level: 'error' });
  }
}

/**
 * The bot file New bot shows before Add: from a file, a pasted link, Browse, or an `appubot://directory/add` link
 * (main hands it over with `onBotFile`, the slug first while it loads).
 */
export interface BotFilePreviewState {
  file?: BotFile;
  /** a directory bot's slug (its add is counted) */
  slug?: string;
  loading?: boolean;
  error?: string;
}
export const useBotFilePreview = create<{ preview: BotFilePreviewState | null }>()(() => ({ preview: null }));

/** Adds the bot, opens its chat and counts a directory add; false when the computer refused it. */
export async function addFromBotFile(file: BotFile, agent: BotFileAgent, slug?: string): Promise<boolean> {
  const s = getState();
  try {
    // a cloud computer asleep wakes first, as for a bot made in New bot
    if (activeComputer() === 'cloud' && !(await whenCloudReady())) throw new Error(t('app.error.cloudNoAnswer'));
    const { bot, skipped } = await addBotFile(call, file, {
      agent,
      taken: s.bots.map((b) => b.name),
      characters: s.charactersSupported,
      shapes: botShapesOf(s.system),
      ...(slug ? { marketplace: slug } : {}),
    });
    if (slug) countDirectoryAdd(slug);
    openBot(bot.id);
    if (skipped.length) pushToast({ title: t('bots.preview.skipped', { names: skipped.join(', ') }), level: 'warning' });
    return true;
  } catch (e) {
    pushToast({ title: t('bots.preview.addFailed'), body: errorMessage(e), level: 'error' });
    return false;
  }
}
