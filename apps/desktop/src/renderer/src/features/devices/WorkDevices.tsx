/**
 * Settings › Devices, its first part, with a cloud on screen that knows devices: those the person's bots can work on
 * (workDevices.ts). A row says a device's name, size and state; it opens the device's own view (`DeviceDetail`), where it is
 * renamed, woken, opened, told how much bots may do there, and deleted.
 */
import { useEffect, useState } from 'react';
import { deleteNote, deviceNote, deviceSize, deviceState, sortedDevices } from '@appubot/chat-core';
import type { WorkDevice, WorkDeviceAsks } from '@appubot/protocol';
import { ChevronLeft, ChevronRight, Laptop, Monitor, Plus, Zap } from '../../components/ui/icons';
import { Button, Icon, Input, SETTINGS_ROW, SETTINGS_ROW_BUTTON, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, StatusDot, Switch, cn } from '../../components/ui';
import { confirm, toastCallError } from '../../lib/actions';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useCloudLink } from '../cloud/cloudClient';
import { openCloudDesktop } from '../cloud/DesktopView';
import { InfoRow, SectionLoading, SettingRow, SettingsEmptyState, SettingsError, SettingsGroup } from '../settings/sections/shared';
import { AddDeviceDialog } from './AddDevice';
import { LaptopFolders, controlThisLaptop, loadThisLaptop, revokeThisLaptop, useThisLaptop } from './ThisLaptop';
import { useDevicesPage } from './devicesPage';
import { deleteDevice, loadWorkDevices, sleepDevice, updateDevice, useWorkDevices, wakeDevice } from './deviceStore';

/** Reads the list as Settings opens, or once the cloud says it has devices. */
export function useLoadDevices(open: boolean): void {
  const page = useDevicesPage();
  const team = useCloudLink((s) => s.team);
  useEffect(() => { if (open && page) { void loadWorkDevices(); void loadThisLaptop(); } }, [open, page, team]);
}

const DOT = { starting: 'warn', on: 'online', asleep: 'idle', offline: 'idle', failed: 'error' } as const;

/** `new`: one made when a bot needs it; `add`: one more. Anything else is a computer. */
const KIND_ICON: Partial<Record<string, typeof Monitor>> = { laptop: Laptop, new: Zap, add: Plus };

/** Its kind on a disc; `state`: a dot of its colour too, as the places signed in have. */
export function DeviceTile({ kind, state }: { kind: string; state?: WorkDevice['state'] }) {
  return (
    <span className="ab-pill squircle relative flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg-2">
      <Icon icon={KIND_ICON[kind] ?? Monitor} size={18} />
      {state ? <StatusDot tone={DOT[state]} className="absolute -end-0.5 -bottom-0.5 size-2.5 ring-2 ring-[var(--st-card,var(--ab-surface))]" /> : null}
    </span>
  );
}

export function WorkDevicesGroup({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useT();
  const now = useNow(30_000);
  const list = useWorkDevices((s) => s.list);
  const devices = sortedDevices(list?.devices ?? []);
  const failed = useWorkDevices((s) => s.failed);
  const [adding, setAdding] = useState(false);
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
  const note = deviceNote(d, now);
  const size = d.shape ? deviceSize(d.shape) : '';
  return (
    <button type="button" onClick={onOpen} className={cn(SETTINGS_ROW, SETTINGS_ROW_BUTTON)}>
      <DeviceTile kind={d.kind} state={d.state} />
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate', SETTINGS_ROW_TITLE)}>{d.name}</span>
        {note || size ? <span className={cn('mt-0.5 block', SETTINGS_ROW_DESCRIPTION, !note && 'truncate')}>{note ? <span className="text-warning">{note}</span> : size}</span> : null}
      </span>
      <span className="shrink-0 text-ui text-muted">{deviceState(d.state)}</span>
      <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted rtl:-scale-x-100" />
    </button>
  );
}

/** One device's own view, in the page's place. */
export function DeviceDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useT();
  const now = useNow(30_000);
  const team = useCloudLink((s) => s.team);
  const narrow = useStore((s) => s.narrow);
  const d = useWorkDevices((s) => s.list?.devices.find((x) => x.id === id));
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
  const power = !stays || d.held ? null
    : d.state === 'on' && !d.busy ? <Button size="sm" variant="secondary" loading={busy} onClick={() => void act(() => sleepDevice(id))}>{t('devices.sleep')}</Button>
    : d.state === 'asleep' || d.state === 'failed' ? <Button size="sm" variant="secondary" loading={busy} onClick={() => void act(() => wakeDevice(id))}>{t('devices.wake')}</Button>
    : null;
  const open = stays && !d.held && d.state !== 'failed'
    ? <Button size="sm" variant="secondary" onClick={(e) => openCloudDesktop(team, { sandbox: id, from: e.currentTarget.getBoundingClientRect() })}>{t('devices.openScreen')}</Button>
    : null;
  return (
    <div>
      <div className="mb-3 flex items-center px-[var(--st-inset)]">
        {/* the arrow drawn on the text's edge, as a dialog's is (a narrow window's one Back is in the page's header) */}
        {narrow ? null : <Button size="icon-sm" variant="ghost" icon={ChevronLeft} aria-label={t('common.back')} data-rtl-mirror onClick={onBack} className="-ms-3" />}
        <h2 className={cn('min-w-0 truncate', SETTINGS_ROW_TITLE)}>{d.name}</h2>
      </div>
      <SettingsGroup className="mt-0!">
        <SettingRow title={t('bots.name')}><DeviceName key={d.name} name={d.name} onSave={rename} /></SettingRow>
        {d.shape ? <InfoRow label={t('devices.size')}>{deviceSize(d.shape)}</InfoRow> : null}
        <SettingRow title={t('devices.state')} description={note ? <span className="text-warning">{note}</span> : undefined}>
          <span className="me-1.5 text-copy text-muted">{deviceState(d.state)}</span>
          {open}{power}
        </SettingRow>
        <SettingRow title={t('devices.asks')}>
          <Switch label={t('devices.asks')} checked={d.asks === 'ask'} disabled={busy || (d.kind === 'laptop' && !here && d.asks === 'ask')} onChange={(on) => setAsks(on ? 'ask' : 'full')} />
        </SettingRow>
      </SettingsGroup>
      {here ? <LaptopFolders /> : null}
      <div className="mt-5 flex px-[var(--st-inset)]">
        <Button size="sm" variant="danger" onClick={remove}>{stays ? t('devices.deleteThis') : t('prefs.providers.remove')}</Button>
      </div>
    </div>
  );
}

function DeviceName({ name, onSave }: { name: string; onSave: (name: string) => Promise<void> }) {
  const t = useT();
  const [value, setValue] = useState(name);
  const save = (): void => {
    const next = value.trim();
    if (!next || next === name) setValue(name); else void onSave(next).then(() => setValue(name));
  };
  return (
    <Input
      value={value} maxLength={60} spellCheck={false} autoComplete="off" aria-label={t('bots.name')} className="w-full @min-[400px]:w-56"
      onChange={(e) => setValue(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}
