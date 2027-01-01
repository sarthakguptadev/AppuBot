/**
 * Settings › Devices, its first part, with a cloud on screen that knows devices: those the person's bots can work on
 * (workDevices.ts). A row says a device's name, size and state; it opens the device's own view (`DeviceDetail`), where it is
 * renamed, woken, opened, told how much bots may do there, and deleted.
 */
import { useEffect, useRef, useState } from 'react';
import { deleteNote, deviceNote, devicePrice, deviceSize, deviceState, sortedDevices } from '@appubot/chat-core';
import type { WorkDevice, WorkDeviceAsks } from '@appubot/protocol';
import { ChevronRight, Laptop, Monitor, Moon, Pencil, Plus, RotateCw, Server, Sun, Zap } from '../../components/ui/icons';
import { Button, Icon, SETTINGS_ROW, SETTINGS_ROW_BUTTON, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, StatusDot, Switch, cn } from '../../components/ui';
import { confirm, toastCallError } from '../../lib/actions';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { getState, setState, ui } from '../../lib/store';
import { useCloudLink } from '../cloud/cloudClient';
import { openCloudDesktop } from '../cloud/DesktopView';
import { InfoRow, InnerPage, SectionLoading, SettingRow, SettingsEmptyState, SettingsError, SettingsGroup } from '../settings/sections/shared';
import { AddDeviceDialog } from './AddDevice';
import { LaptopFolders, controlThisLaptop, loadThisLaptop, revokeThisLaptop, useThisLaptop } from './ThisLaptop';
import { useDevicesPage } from './devicesPage';
import { ADD_DEVICE, deleteDevice, loadWorkDevices, makeDevice, sleepDevice, updateDevice, useWorkDevices, wakeDevice } from './deviceStore';

/** Reads the list as Settings opens, or once the cloud says it has devices. */
export function useLoadDevices(open: boolean): void {
  const page = useDevicesPage();
  const team = useCloudLink((s) => s.team);
  useEffect(() => { if (open && page) { void loadWorkDevices(); void loadThisLaptop(); } }, [open, page, team]);
}

const DOT = { starting: 'warn', on: 'online', asleep: 'idle', offline: 'idle', failed: 'error', paused: 'warn' } as const;

/** `new`: one made when a bot needs it; `add`: one more. Anything else is a computer. */
const KIND_ICON: Partial<Record<string, typeof Monitor>> = { laptop: Laptop, server: Server, new: Zap, add: Plus };

/** Its kind on a disc; `state`: a dot of its colour too, as the places signed in have. */
export function DeviceTile({ kind, state }: { kind: string; state?: keyof typeof DOT }) {
  return (
    <span className="ab-pill squircle relative flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg-2">
      <Icon icon={KIND_ICON[kind] ?? Monitor} size={18} />
      {state ? <StatusDot tone={DOT[state]} className="absolute end-0 bottom-0 size-2.5 ring-2 ring-[var(--tile-on,var(--st-card,var(--ab-surface)))]" /> : null}
    </span>
  );
}

export function WorkDevicesGroup({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useT();
  const now = useNow(30_000);
  const list = useWorkDevices((s) => s.list);
  const devices = sortedDevices(list?.devices ?? []);
  const failed = useWorkDevices((s) => s.failed);
  // opened from the bot list's menu, once
  const [adding, setAdding] = useState(() => getState().settingsTarget === ADD_DEVICE);
  useEffect(() => { if (getState().settingsTarget === ADD_DEVICE) setState({ settingsTarget: null }); }, []);
  return (
    <SettingsGroup
      title={t('devices.forBots')}
      bare={!devices.length}
      action={list ? <Button size="xs" variant="outline" icon={Plus} onClick={() => setAdding(true)}>{t('devices.add')}</Button> : undefined}
    >
      {devices.length ? devices.map((d) => <DeviceRow key={d.id} device={d} now={now} onOpen={() => onOpen(d.id)} />)
        : list ? <SettingsEmptyState><DeviceTile kind="stays" /><span className="min-w-0 flex-1 text-balance">{t('devices.none')}</span></SettingsEmptyState>
        : failed ? <SettingsError onRetry={() => void loadWorkDevices()}>{t('devices.readFailed')}</SettingsError>
        : <SectionLoading />}
      {adding ? <AddDeviceDialog onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); onOpen(id); }} /> : null}
    </SettingsGroup>
  );
}

function DeviceRow({ device: d, now, onOpen }: { device: WorkDevice; now: number; onOpen: () => void }) {
  return <Row kind={d.kind} state={d.state} name={d.name} note={deviceNote(d, now)} size={d.shape ? deviceSize(d.shape) : ''} word={deviceState(d.state)} onOpen={onOpen} />;
}

/** One device: its kind and state's dot, its name over what needs saying (`note`) or its size, its state in a word; the whole row opens it. */
export function Row({ kind, state, name, note, size, word, onOpen }: { kind: string; state: keyof typeof DOT; name: string; note?: string; size: string; word: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className={cn(SETTINGS_ROW, SETTINGS_ROW_BUTTON)}>
      <DeviceTile kind={kind} state={state} />
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate', SETTINGS_ROW_TITLE)}>{name}</span>
        {note || size ? <span className={cn('mt-0.5 block', SETTINGS_ROW_DESCRIPTION, !note && 'truncate')}>{note ? <span className="text-warning">{note}</span> : size}</span> : null}
      </span>
      <span className="shrink-0 text-ui text-muted">{word}</span>
      <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted rtl:-scale-x-100" />
    </button>
  );
}

/** One device's own view, in the page's place. `onOpen`: another takes its place. */
export function DeviceDetail({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const t = useT();
  const now = useNow(30_000);
  const team = useCloudLink((s) => s.team);
  const rates = useWorkDevices((s) => s.list?.rates);
  // one that couldn't be made is gone as the next is asked for: it stays in view until that one is here
  const [again, setAgain] = useState<WorkDevice>();
  const d = useWorkDevices((s) => s.list?.devices.find((x) => x.id === id)) ?? again;
  // the laptop this app is on: its own level and folders are set here too
  const here = useThisLaptop((s) => !!d?.linkId && !!s.status?.links.some((l) => l.id === d.linkId));
  const [busy, setBusy] = useState(false);
  // deleted, here or on another device
  useEffect(() => { if (!d) onBack(); }, [d, onBack]);
  if (!d) return null;
  const stays = d.kind === 'stays';
  const note = deviceNote(d, now);
  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    try { await fn(); } catch (e) { toastCallError(e, t('devices.changeFailed')); } finally { setBusy(false); }
  };
  const rename = (name: string): Promise<void> => act(() => updateDevice({ id, name }));
  // a laptop has a level of its own, and the stricter of the two counts: only its own app lets bots do everything there
  const setAsks = (asks: WorkDeviceAsks): void => void act(async () => { if (here) await controlThisLaptop(d.linkId!, asks); await updateDevice({ id, asks }); });
  const remove = (): void => {
    confirm({
      title: t(stays ? 'devices.delete.title' : 'devices.remove.title', { name: d.name }), body: stays ? deleteNote(d) : '', confirmLabel: stays ? t('common.delete') : t('prefs.providers.remove'), danger: true,
      onConfirm: () => act(async () => { await deleteDevice(id); if (here) await revokeThisLaptop(d.linkId!); }),
    });
  };
  // it was never made, so there is nothing on it to keep: another of the same name, size and level takes its place
  const retry = (): void => void act(async () => {
    if (!d.shape) return;
    setAgain(d);
    try {
      const next = await makeDevice({ requestId: `again-${d.id}`, name: d.name, shape: d.shape });
      onOpen(next.id);
      if (d.asks === 'ask') await updateDevice({ id: next.id, asks: 'ask' });
    } finally { setAgain(undefined); }
  });
  // the one thing to do with it now, always in the same place, and beside it putting it to sleep or waking it (a bot at work or an open screen keeps it on)
  const power = d.state === 'on' && !d.busy ? <Button size="sm" variant="secondary" icon={Moon} loading={busy} onClick={() => void act(() => sleepDevice(id))}>{t('devices.sleep')}</Button>
    : d.state === 'asleep' ? <Button size="sm" variant="secondary" icon={Sun} loading={busy} onClick={() => void act(() => wakeDevice(id))}>{t('devices.wake')}</Button>
    : null;
  const actions = !stays ? (d.held ? <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('billing.seePlans')}</Button> : null)
    : d.state === 'failed' ? <Button size="sm" variant="primary" icon={RotateCw} loading={busy} disabled={!d.shape} onClick={retry}>{t('cloud.tryAgain')}</Button>
    : d.held ? <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('billing.seePlans')}</Button>
    : <>{power}<Button size="sm" variant="primary" onClick={(e) => openCloudDesktop(team, { sandbox: id, from: e.currentTarget.getBoundingClientRect() })}>{t('devices.openScreen')}</Button></>;
  const price = d.shape && rates && d.state !== 'failed' ? devicePrice(d.shape, rates) : undefined;
  // more freedom on a laptop is given in its own app alone
  const there = d.kind === 'laptop' && !here && d.asks === 'ask';
  return (
    <InnerPage face={<DeviceTile kind={d.kind} state={d.state} />} title={<DeviceName name={d.name} onSave={rename} />} onBack={onBack}>
      <SettingsGroup>
        <SettingRow
          title={deviceState(d.state)}
          description={note ? <span className="text-warning">{note}</span> : price ? t('devices.perHour', { credits: d.state === 'asleep' ? price.asleep : price.awake }) : undefined}
          controlClassName="flex-row-reverse justify-end @min-[400px]:flex-row"
        >
          {actions}
        </SettingRow>
        {d.shape ? <InfoRow label={t('devices.size')}>{deviceSize(d.shape)}</InfoRow> : null}
        <SettingRow title={t('devices.asks')} description={t(there ? 'devices.asks.there' : 'devices.asks.desc')}>
          <Switch label={t('devices.asks')} checked={d.asks === 'ask'} disabled={busy || there} onChange={(on) => setAsks(on ? 'ask' : 'full')} />
        </SettingRow>
      </SettingsGroup>
      {here ? <LaptopFolders /> : null}
      <div className="mt-4 flex px-[var(--st-inset)]">
        <Button size="sm" variant="plain" className="-ms-pad text-danger hover:bg-danger-soft hover:text-danger active:text-danger" onClick={remove}>{stays ? t('devices.deleteThis') : t('prefs.providers.remove')}</Button>
      </div>
    </InnerPage>
  );
}

/** The name as the page's title: pressed, it is a field in the same place, kept as the field is left. */
export function DeviceName({ name, onSave }: { name: string; onSave: (name: string) => Promise<void> }) {
  const t = useT();
  const [value, setValue] = useState<string | null>(null);
  // the new name shows until the answer is here
  const [saving, setSaving] = useState<string | null>(null);
  const dropped = useRef(false);
  const box = 'squircle ab-pill -mx-2.5 block max-w-full rounded-control-lg px-2.5 py-0.5 text-start';
  if (value === null) {
    const shown = saving ?? name;
    return (
      <button type="button" title={t('prefs.devices.rename', { name: shown })} onClick={() => setValue(shown)} className={cn(box, 'flex items-center gap-2.5 outline-none hover:bg-surface-2 focus-visible:bg-surface-2')}>
        <span className="min-w-0 truncate">{shown}</span>
        <Icon icon={Pencil} size={14} className="shrink-0 text-muted" />
      </button>
    );
  }
  const save = (): void => {
    const next = dropped.current ? '' : value.trim();
    dropped.current = false;
    setValue(null);
    if (!next || next === name) return;
    setSaving(next);
    void onSave(next).finally(() => setSaving(null));
  };
  return (
    <input
      autoFocus value={value} maxLength={60} spellCheck={false} autoComplete="off" aria-label={t('bots.name')}
      className={cn(box, 'w-[24rem] bg-surface-2 text-heading! text-fg outline-none')}
      onFocus={(e) => e.currentTarget.select()} onChange={(e) => setValue(e.target.value)} onBlur={save}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') e.currentTarget.blur();
        // the old name stays, and Settings with it
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dropped.current = true; e.currentTarget.blur(); }
      }}
    />
  );
}
