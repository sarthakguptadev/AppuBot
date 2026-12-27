/**
 * The computer a bot starts on (protocol `Bot.computerId`), from the last row of its side panel: a new one when it needs
 * one, one of the person's that stay, or one added here. With a cloud that doesn't keep a bot's computer yet
 * (`BOT_COMPUTER_FEATURE`) nothing is marked as chosen: the ways are only told, and one can be added.
 */
import { useEffect, type ReactNode } from 'react';
import { botComputer, canStartOn, deviceNote, deviceSize, deviceState, sortedDevices } from '@appubot/chat-core';
import type { Bot, WorkDevice } from '@appubot/protocol';
import { Check } from '../../components/ui/icons';
import { Icon, SETTINGS_ROW, SETTINGS_ROW_BUTTON, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsCard, cn } from '../../components/ui';
import { updateBot } from '../../lib/actions';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { useStore } from '../../lib/store';
import { StaysChoice, StaysDialog } from './AddDevice';
import { DeviceTile } from './WorkDevices';
import { useDevicesPage } from './devicesPage';
import { loadWorkDevices, useWorkDevices } from './deviceStore';

/** Whether the bot's panel has the row: on the web, where its person has Devices, on a bot of their own (a device is its person's alone). */
export function useBotComputerRow(bot: Bot): boolean {
  const page = useDevicesPage();
  const mine = useStore((s) => (bot.memberId ?? '') === (s.person ?? ''));
  const shown = IS_WEB && page && mine;
  const unread = useWorkDevices((s) => !s.list && !s.failed);
  useEffect(() => { if (shown && unread) void loadWorkDevices(); }, [shown, unread]);
  return shown;
}

/** What the row says at its end; undefined while that isn't known. */
export function useBotComputerValue(bot: Bot): string | undefined {
  const t = useT();
  const { list, forBot } = useWorkDevices();
  if (!forBot || (bot.computerId && !list)) return undefined;
  return botComputer(bot, list?.devices ?? [])?.name ?? t('devices.whenNeeded');
}

export function BotComputerDialog({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const t = useT();
  const forBot = useWorkDevices((s) => s.forBot);
  const pick = (id: string): void => {
    if (forBot && id !== (bot.computerId ?? '')) void updateBot(bot, { computerId: id });
    onClose();
  };
  return (
    <StaysDialog
      title={t('nav.panel.computer')} onClose={onClose} onAdded={pick}
      first={({ list, onStays }) => {
        const devices = sortedDevices(list?.devices ?? []).filter((d) => d.kind === 'stays');
        const on = botComputer(bot, devices)?.id ?? '';
        const way = (id: string) => (forBot ? { chosen: on === id, onPick: () => pick(id) } : {});
        return (
          <SettingsCard>
            <Way {...way('')} tile={<DeviceTile kind="new" />} title={t('devices.whenNeeded')} desc={t('devices.whenNeeded.desc')} />
            {devices.map((d) => <DeviceWay key={d.id} device={d} {...way(d.id)} />)}
            <StaysChoice kind="add" title={t('devices.addStays')} list={list} onClose={onClose} onStays={onStays} />
          </SettingsCard>
        );
      }}
    />
  );
}

interface Pickable { /** absent: nothing is chosen here */ chosen?: boolean; onPick?: () => void }

function DeviceWay({ device: d, ...pick }: { device: WorkDevice } & Pickable) {
  const note = deviceNote(d, useNow(30_000));
  return (
    <Way
      {...pick} disabled={!canStartOn(d)} tile={<DeviceTile kind={d.kind} state={d.state} />} title={d.name} end={deviceState(d.state)}
      desc={note ? <span className="text-warning">{note}</span> : d.shape ? deviceSize(d.shape) : undefined}
    />
  );
}

function Way({ tile, title, desc, end, chosen, disabled, onPick }: { tile: ReactNode; title: string; desc?: ReactNode; end?: string; disabled?: boolean } & Pickable) {
  const line = (
    <>
      {tile}
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate', SETTINGS_ROW_TITLE, onPick && disabled && 'text-muted')}>{title}</span>
        {desc ? <span className={cn('mt-0.5 block', SETTINGS_ROW_DESCRIPTION)}>{desc}</span> : null}
      </span>
      {end ? <span className="shrink-0 text-ui text-muted">{end}</span> : null}
      {onPick ? <span className="w-[15px] shrink-0">{chosen ? <Icon icon={Check} size={15} className="text-fg" /> : null}</span> : null}
    </>
  );
  return onPick
    ? <button type="button" aria-pressed={!!chosen} disabled={disabled} onClick={onPick} className={cn(SETTINGS_ROW, SETTINGS_ROW_BUTTON, disabled && 'pointer-events-none')}>{line}</button>
    : <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>{line}</div>;
}
