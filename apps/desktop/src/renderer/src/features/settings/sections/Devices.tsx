import { useCallback, useEffect, useState } from 'react';
import { PhoneAppCodes } from '../PhoneApps';
import { Globe, Laptop, MonitorSmartphone, Pencil, QrCode, Smartphone, Terminal, type LucideIcon } from '../../../components/ui/icons';
import type { ConnectStatus, Device, NetRoute } from '@appubot/protocol';
import { Badge, Button, EmptyState, Icon, StatusDot, Switch, cn, type BadgeTone } from '../../../components/ui';
import { call, confirm } from '../../../lib/actions';
import { optimisticCall } from '../../../lib/optimistic';
import { timeAgo } from '@appubot/chat-core';
import { useNow } from '../../../lib/hooks';
import { native } from '../../../lib/native';
import { machineParams, t, useT } from '../../../lib/i18n';
import { setState, ui, useStore } from '../../../lib/store';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingRow, SettingsGroup, updateSettings } from './shared';
import { TailscaleGuide } from '../TailscaleGuide';
import { useThisComputer } from '../../cloud/thisComputer';
import { settingAnchorId } from '../nav';
import { DeviceDetail, WorkDevicesGroup } from '../../devices/WorkDevices';
import { useDevicesCloud, useDevicesPage } from '../../devices/devicesPage';
import { DeviceNameForm, setDeviceNotifications } from '../../devices/deviceRow';
import { SignedInGroup } from '../../devices/SignedIn';
import { cloudGateway } from '../../../lib/gateway';
import { LockedButton, LockedSwitch, useReachLocked } from '../../billing/Locked';
import { OwnServersGroup, ServerDetail } from '../../devices/OwnServers';

const PLATFORM_ICON: Partial<Record<Device['platform'], LucideIcon>> = {
  ios: Smartphone, android: Smartphone, desktop: Laptop, web: Globe, cli: Terminal,
};
/** How a device reaches this Mac (its latest connection), online now or last time: `prefs.devices.via.<route>` */
const routeText = (route: Exclude<NetRoute, 'local'>, online: boolean): string => t(`prefs.devices.${online ? 'via' : 'lastVia'}.${route}`);

const ROLE: Record<Device['role'], { label: string; tone: BadgeTone }> = {
  owner: { label: 'prefs.devices.role.owner', tone: 'accent' },
  full: { label: 'prefs.devices.role.full', tone: 'indigo' },
  limited: { label: 'prefs.devices.role.limited', tone: 'neutral' },
};

function DeviceRow({ device: d, self, now }: { device: Device; self: boolean; now: number }) {
  const t = useT();
  const [editing, setEditing] = useState(false);

  const revoke = () =>
    confirm({
      title: t('prefs.devices.revoke.title', { name: d.name }),
      body: t('prefs.devices.revoke.body'),
      confirmLabel: t('prefs.devices.revoke'),
      danger: true,
      onConfirm: () => {
        void optimisticCall('devices.revoke', { id: d.id }, [{ kind: 'remove', coll: 'devices', id: d.id }], { errorTitle: t('prefs.devices.revokeFailed') });
      },
    });

  // a phone's notifications from here: it registers for them itself (AppuBot on the phone › Settings › Notifications);
  // this switch only stops or allows them, and the computer-wide one in General stops every phone's
  const phone = d.platform === 'ios' || d.platform === 'android';
  const pushSetUp = d.pushOn !== undefined || !!d.pushOff;
  const mobileOn = useStore((s) => s.settings?.notifications.mobile ?? true);

  const seen = d.online ? t('prefs.devices.onlineNow') : d.lastSeenAt ? (timeAgo(d.lastSeenAt, now) === t('shared.time.now') ? t('prefs.devices.seenNow') : t('prefs.devices.seen', { ago: timeAgo(d.lastSeenAt, now) })) : t('prefs.devices.never');
  const meta = [d.tailscaleUser, d.lastIp].filter(Boolean).join(' · ');
  const via = d.route && d.route !== 'local' ? routeText(d.route, d.online) : null;
  const locked = useReachLocked() && !self;

  return (
    <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
      <div className="relative ab-pill squircle flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg-2">
        <Icon icon={PLATFORM_ICON[d.platform] ?? MonitorSmartphone} size={18} />
        <StatusDot tone={d.online ? 'online' : 'idle'} className="absolute end-0 bottom-0 size-2.5 ring-2 ring-[var(--st-card)]" title={d.online ? t('prefs.devices.online') : t('prefs.devices.offline')} />
      </div>
      {/* where the name and the buttons don't fit side by side, the buttons go under it */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_200px]">
          {editing ? (
            <DeviceNameForm device={d} onDone={() => setEditing(false)} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn(SETTINGS_ROW_TITLE, 'truncate')}>{d.name}</span>
              <Badge tone={ROLE[d.role].tone}>{t(ROLE[d.role].label)}</Badge>
              {self ? <Badge tone="neutral">{t('prefs.devices.thisMachine', machineParams())}</Badge> : null}
            </div>
          )}
          <div className={cn('mt-0.5 flex flex-wrap items-center gap-x-2', SETTINGS_ROW_DESCRIPTION)}>
            <span>{locked ? t('shared.server.paidPlan') : seen}</span>
            {via && !locked ? <span title={d.route === 'lan' ? t('prefs.devices.via.lan.title', machineParams()) : t('prefs.devices.via.tailscale.title')}>{via}</span> : null}
            {d.appVersion && !self ? <span title={t('prefs.devices.version.title')}>AppuBot {d.appVersion}</span> : null}
            {meta ? <span className="selectable font-mono text-note">{meta}</span> : null}
            {phone && !self && !pushSetUp ? <span title={t('prefs.devices.noPush.title')}>{t('prefs.devices.noPush')}</span> : null}
          </div>
        </div>
        {!editing ? (
          <div className="ms-auto flex shrink-0 items-center gap-1">
            {phone && !self && pushSetUp ? (
              <label className="me-2 flex items-center gap-2 text-ui text-fg-2" title={mobileOn ? t('prefs.devices.push.title') : t('prefs.devices.push.off')}>
                {t('general.notifications')}
                <Switch label={t('prefs.devices.push.label', { name: d.name })} checked={!d.pushOff && mobileOn} disabled={!mobileOn} onChange={(on) => setDeviceNotifications(d, on)} />
              </label>
            ) : null}
            <Button size="icon-sm" variant="ghost" icon={Pencil} aria-label={t('prefs.devices.rename', { name: d.name })} title={t('common.rename')} onClick={() => setEditing(true)} />
            {!self ? <Button size="sm" variant="danger" onClick={revoke}>{t('prefs.devices.revoke')}</Button> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** What AppuBot Connect's state means, in the row's words. */
function connectDescription(c: ConnectStatus | undefined, enabled: boolean, paired: boolean): string {
  if (!enabled) return t('prefs.devices.connect.off', machineParams());
  if (!paired) return t('prefs.devices.connect.unpaired');
  switch (c?.state) {
    case 'up': return t('prefs.devices.connect.up');
    case 'starting': return t('prefs.devices.connect.connecting');
    case 'down': return t('prefs.devices.connect.down');
    case 'error': return c.error ?? t('prefs.devices.connect.error');
    default: return t('prefs.devices.connect.starting');
  }
}

/** AppuBot Connect: its switch, state and key (settings.connect.enabled, SystemInfo.connect). */
function ConnectRow() {
  const t = useT();
  const enabled = useStore((s) => s.settings?.connect.enabled ?? true);
  const status = useStore((s) => s.system?.connect);
  const paired = useStore((s) => s.devices.length > 0);
  const locked = useReachLocked();
  const [busy, setBusy] = useState(false);
  const setOn = async (on: boolean) => {
    setBusy(true);
    const res = await call('connect.set', { enabled: on }, { errorTitle: on ? t('prefs.devices.connect.onFailed') : t('prefs.devices.connect.offFailed') });
    setBusy(false);
    if (res) setState((s) => (s.system ? { system: { ...s.system, connect: res } } : {}));
  };
  const reset = () =>
    confirm({
      title: t('prefs.devices.newKey.title'),
      body: t('prefs.devices.newKey.body', machineParams()),
      confirmLabel: t('prefs.devices.newKey'),
      onConfirm: async () => {
        const res = await call('connect.reset', {}, { errorTitle: t('prefs.devices.newKey.failed') });
        if (res) setState((s) => (s.system ? { system: { ...s.system, connect: res } } : {}));
      },
    });
  const tone: BadgeTone = status?.state === 'up' ? 'success' : status?.state === 'error' ? 'danger' : status?.state === 'down' ? 'warning' : 'neutral';
  const label = !enabled ? null : status?.state === 'up' ? t('prefs.devices.connect.badge.up') : status?.state === 'error' ? t('prefs.devices.connect.badge.error') : status?.state === 'down' ? t('prefs.devices.connect.badge.down') : status?.state === 'off' ? (paired ? t('prefs.devices.connect.badge.starting') : null) : t('prefs.devices.connect.badge.connecting');
  return (
    <div id={settingAnchorId('AppuBot Connect')} className={cn(SETTINGS_ROW, 'flex scroll-mt-24 items-center gap-3')}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={SETTINGS_ROW_TITLE}>AppuBot Connect</h3>
          {label && !locked ? <Badge tone={tone}>{label}</Badge> : null}
        </div>
        <p className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>{locked ? t('shared.server.paidPlan') : connectDescription(status, enabled, paired)}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {enabled && status?.connectId && status.state !== 'off' ? <Button size="xs" variant="ghost" onClick={reset}>{t('prefs.devices.newKey')}</Button> : null}
        {locked ? <LockedSwitch label="AppuBot Connect" /> : <Switch label="AppuBot Connect" checked={enabled} disabled={busy} onChange={(on) => void setOn(on)} />}
      </div>
    </div>
  );
}

/** AppuBot Connect, local-network access (settings.gateway.allowLan) and the Tailscale guide. */
function ConnectionGroup() {
  const t = useT();
  const gateway = useStore((s) => s.settings?.gateway);
  const locked = useReachLocked();
  if (!gateway) return null;
  return (
    <SettingsGroup
      title={t('prefs.devices.connection')}
    >
      <ConnectRow />
      <SettingRow
        title={t('prefs.devices.sameWifi')}
        description={locked ? t('shared.server.paidPlan') : t('prefs.devices.sameWifi.desc', machineParams())}
      >
        {locked ? <LockedSwitch label={t('prefs.devices.sameWifi')} /> : <Switch
          label={t('prefs.devices.sameWifi')}
          checked={gateway.allowLan}
          disabled={gateway.bind !== 'tailscale'}
          onChange={(allowLan) => void updateSettings({ gateway: { ...gateway, allowLan } })}
        />}
      </SettingRow>
      {locked ? null : <TailscaleGuide onPair={() => ui.openModal({ kind: 'pair' })} />}
    </SettingsGroup>
  );
}

export function DevicesSection() {
  const t = useT();
  const devices = useStore((s) => s.devices);
  // a remote computer's devices are paired through the account; its Connect, Wi-Fi and Tailscale settings don't apply
  const computer = useThisComputer();
  const now = useNow(30_000);
  const [selfId, setSelfId] = useState<string | null>(null);
  // the devices bots work on, above the places signed in
  const forBots = useDevicesPage();
  const cloudItself = useDevicesCloud();
  const locked = useReachLocked();
  const [opened, setOpened] = useState<string | null>(null);
  const [server, setServer] = useState<string | null>(null);
  const back = useCallback(() => { setOpened(null); setServer(null); }, []);

  useEffect(() => {
    let alive = true;
    native().getGateway().then((g) => { if (alive) setSelfId(g.deviceId); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const sorted = [...devices].sort(
    (a, b) => Number(b.id === selfId) - Number(a.id === selfId) || Number(b.online) - Number(a.online) || (b.lastSeenAt ?? b.pairedAt) - (a.lastSeenAt ?? a.pairedAt),
  );
  const others = sorted.filter((d) => d.id !== selfId);

  if (opened) return <DeviceDetail id={opened} onBack={back} onOpen={setOpened} />;
  if (server) return <ServerDetail id={server} onBack={back} />;

  return (
    <div className="space-y-6">
      {forBots ? <><WorkDevicesGroup onOpen={setOpened} /><OwnServersGroup onOpen={setServer} /></> : null}
      {cloudItself ? <SignedInGroup selfId={cloudGateway()?.deviceId ?? null} now={now} /> : (
        <SettingsGroup
          title={t('prefs.devices.paired')}
          action={locked ? <LockedButton size="xs" variant="outline">{t('prefs.pair.title')}</LockedButton> : <Button size="xs" variant="outline" icon={QrCode} onClick={() => ui.openModal({ kind: 'pair' })}>{t('prefs.pair.title')}</Button>}
        >
          {sorted.map((d) => <DeviceRow key={d.id} device={d} self={d.id === selfId} now={now} />)}
          {!others.length ? (
            <EmptyState
              icon={Smartphone}
              title={t('prefs.devices.none')}
              body={locked ? t('shared.server.paidPlan') : computer.remote ? t('prefs.devices.none.remote', { name: computer.name }) : t('prefs.devices.none.body')}
              action={computer.remote || locked ? undefined : <Button size="sm" variant="secondary" icon={QrCode} onClick={() => ui.openModal({ kind: 'pair' })}>{t('prefs.pair.title')}</Button>}
            />
          ) : null}
          {!others.length && !locked ? (
            <div className="flex flex-col items-center gap-1 px-4 pt-3 pb-4">
              <div className="text-note text-muted">{t('prefs.devices.getApp')}</div>
              <PhoneAppCodes size={64} />
            </div>
          ) : null}
        </SettingsGroup>
      )}
      {computer.remote ? null : <ConnectionGroup />}
    </div>
  );
}
