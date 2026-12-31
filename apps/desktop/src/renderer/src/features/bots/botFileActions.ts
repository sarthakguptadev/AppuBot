/**
 * A bot as a file and back (protocol `botFile.ts`): Export in a bot's menu saves its `.appubot` file, and a bot's
 * sheet in the Marketplace adds one (chat-core `addBotFile`: the person's own agent and model, Ask, routines paused).
 */
import { BOT_FILE_EXTENSION, botFileName, botShapesOf, botFileText, type Bot, type BotFile } from '@appubot/protocol';
import { addBotFile, exportBotFile, type BotFileAgent, type BotFileRpc } from '@appubot/chat-core';
import { openBot } from '../../lib/actions';
import { countDirectoryAdd } from '../../lib/directory';
import { activeComputer, errorMessage, rpc } from '../../lib/gateway';
import { whenCloudReady } from '../../lib/outbox';
import { t } from '../../lib/i18n';
import { native } from '../../lib/native';
import { getState, pushToast } from '../../lib/store';
import { featureUsed } from '../../lib/analytics';
import { trackBotMade } from '../../lib/actions';
import { cloudWords } from '../cloud/cloudWords';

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

/** The bot file shown before Add (BotFilePreview): a directory bot's, the slug first while it loads. */
export interface BotFilePreviewState {
  file?: BotFile;
  /** a directory bot's slug (its add is counted) */
  slug?: string;
  loading?: boolean;
  error?: string;
}

/** Adds the bot, opens its chat and counts a directory add; false when the computer refused it. */
export async function addFromBotFile(file: BotFile, agent: BotFileAgent, slug?: string): Promise<boolean> {
  const s = getState();
  try {
    // a cloud computer asleep wakes first, as for a bot made in New bot
    if (activeComputer() === 'cloud' && !(await whenCloudReady())) throw new Error(cloudWords('app.error.cloudNoAnswer'));
    const { bot, skipped } = await addBotFile(call, file, {
      agent,
      taken: s.bots.map((b) => b.name),
      characters: s.charactersSupported,
      shapes: botShapesOf(s.system),
      ...(slug ? { marketplace: slug } : {}),
    });
    if (slug) countDirectoryAdd(slug);
    trackBotMade(slug ? 'template' : 'import');
    featureUsed(slug ? 'marketplace' : 'import');
    openBot(bot.id);
    if (skipped.length) pushToast({ title: t('bots.preview.skipped', { names: skipped.join(', ') }), level: 'warning' });
    return true;
  } catch (e) {
    pushToast({ title: t('bots.preview.addFailed'), body: errorMessage(e), level: 'error' });
    return false;
  }
}
