/**
 * The two ends of a transfer from this computer to a cloud, as its run needs them (`TransferIo`): this computer's own
 * gateway packs, the window carries, the cloud unpacks. Settings › Transfer (`useTransfer`) and Bring your bots
 * (`features/bring`) both run on it.
 */
import { groupChats, type Group, type GroupMessage } from '@appubot/protocol';
import { errorMessage, localGateway, type GatewayLike } from '../../lib/gateway';
import { t } from '../../lib/i18n';
import { cloudClientReady } from '../cloud/cloudClient';
import { LONG_MS, blobFrom, uploadTo } from '../bots/MoveBotDialog';
import { sizeRefusalText, type MacRoomChat, type TransferIo } from './transferPlan';

export async function transferIo({ team, target, macGroups, routinesOn }: {
  team?: string | undefined;
  /** the cloud's name, for the words of a refusal */
  target: string;
  macGroups: readonly Group[];
  /** the bots' routines arrive as they were here, on or off; else switched off */
  routinesOn: boolean;
}): Promise<TransferIo> {
  const src = localGateway();
  const dst: GatewayLike = await cloudClientReady(team ?? undefined);
  return {
    exportBot: (id, include, sharedSkills) => src.call('bots.export', { id, include, ...(sharedSkills.length ? { sharedSkills } : {}) }, { timeoutMs: LONG_MS }),
    carry: async (file, name) => {
      let blob: Blob;
      try { blob = await blobFrom(src, 'local', file); } catch (e) { throw new Error(t('transfer.readBundleFailed', { error: errorMessage(e) })); }
      try { return await uploadTo(dst, blob, file.name); } catch (e) {
        throw new Error(sizeRefusalText(e, { name, bytes: file.size, target }) ?? t('transfer.sendFailed', { computer: target, error: errorMessage(e) }));
      }
    },
    // routines arrive switched off (the Mac keeps running its own) unless this is a move
    importBot: (fileId, name) => dst.call('bots.import', { fileId, name, ...(routinesOn ? {} : { routines: false }) }, { timeoutMs: LONG_MS }),
    cloudBots: async () => (await dst.call('bots.list', {})).map((b) => ({ id: b.id, name: b.name })),
    deleteCloudBot: async (id) => { await dst.call('bots.delete', { id, deleteWorkspace: true }); },
    sharedSkill: (name) => src.call('skills.getShared', { name }),
    saveSkill: async (botId, name, description, body) => { await dst.call('skills.save', { botId, name, description, body }); },
    cloudGroups: async () => (await dst.call('groups.list', {})).map((g) => ({ id: g.id, name: g.name })),
    createGroup: async (p) => ({ id: (await dst.call('groups.create', p)).id }),
    setGroupModel: async (id, setup) => { await dst.call('groups.update', { id, patch: { providerId: setup.providerId, ...(setup.modelId ? { modelId: setup.modelId } : {}), ...(setup.effort ? { effort: setup.effort } : {}) } }); },
    macRoom: (id) => macRoom(src, macGroups.find((g) => g.id === id)),
    restoreRoom: async (id, fromId, chats) => { await dst.call('groups.restore', { id, fromId, chats }, { timeoutMs: LONG_MS }); },
  };
}

/** A group's room on this Mac, every thread whole (`groups.history`, 500 at a time, oldest first). */
async function macRoom(src: GatewayLike, group: Group | undefined): Promise<MacRoomChat[]> {
  if (!group) return [];
  const out: MacRoomChat[] = [];
  for (const chat of groupChats(group)) {
    let messages: GroupMessage[] = [];
    let before: number | undefined;
    for (;;) {
      const page = await src.call('groups.history', { id: group.id, chatId: chat.id, limit: 500, ...(before !== undefined ? { before } : {}) });
      messages = [...page.messages, ...messages];
      if (!page.hasMore || !page.messages.length) break;
      before = page.messages[0]!.createdAt;
    }
    out.push({ id: chat.id, title: chat.title, createdAt: chat.createdAt, messages });
  }
  return out;
}
