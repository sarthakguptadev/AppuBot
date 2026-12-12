/**
 * New bots start on Ask. Bots that were already at Full access and read what others send them (a routine, a channel)
 * keep it, and the person is asked once whether to switch them (core's `moveToAsk` lists them in `settings.askNudge`).
 */
import { useEffect } from 'react';
import { LEVEL_MODE_ID } from '@appubot/protocol';
import { getLocale, permissionModeKind, shownMode } from '@appubot/chat-core';
import { confirm, updateBot } from '../../lib/actions';
import { setThreadMode, updateSettings } from '../../lib/choices';
import { isSideView, useStore } from '../../lib/store';
import { t } from '../../lib/i18n';

export function useAskNudge(): void {
  const ids = useStore((s) => s.settings?.askNudge);
  // once the bots are here, over nothing else
  const ready = useStore((s) => s.hydrated && s.conn === 'connected' && s.modal === null);
  useEffect(() => {
    if (!ready || !ids?.length || isSideView()) return;
    // asked once, whatever the answer
    void updateSettings({ askNudge: [] });
    const bots = useStore.getState().bots.filter((b) => ids.includes(b.id) && permissionModeKind(b.modeId ?? '') === 'full');
    if (!bots.length) return;
    confirm({
      title: t('bots.askNudge.title', { names: new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(bots.map((b) => b.name)) }),
      body: t('bots.askNudge.body'),
      confirmLabel: t('bots.askNudge.switch'),
      // the bot, and its chats already at Full access (a channel's keeps its own level)
      onConfirm: async () => {
        for (const b of bots) await updateBot(b, { modeId: LEVEL_MODE_ID.ask }, { errorTitle: t('bots.saveFailed') });
        const ids = new Set(bots.map((b) => b.id));
        for (const th of useStore.getState().threads) {
          if (ids.has(th.botId) && permissionModeKind(th.modeId ?? '') === 'full') await setThreadMode(th, shownMode(th.modes, LEVEL_MODE_ID.ask));
        }
      },
    });
  }, [ready, ids]);
}
