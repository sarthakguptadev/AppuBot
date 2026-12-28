/**
 * Settings › Devices, its second part, with AppuBot Cloud on screen: where the person is signed in. The browser or device
 * in use comes first and signs out as Account does; any other is signed out from here, for good, and forgets what it kept
 * when it is next opened.
 */
import { useState, type ReactNode } from 'react';
import type { Device } from '@appubot/protocol';
import { Globe, Laptop, LogOut, MonitorSmartphone, MoreHorizontal, Pencil, QrCode, Smartphone, Terminal, type LucideIcon } from '../../components/ui/icons';
import { Badge, Button, Icon, Menu, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, cn, type MenuItem } from '../../components/ui';
import { confirm } from '../../lib/actions';
import { useLocale, useT } from '../../lib/i18n';
import { optimisticCall } from '../../lib/optimistic';
import { ui, useStore } from '../../lib/store';
import { signOutOfCloud, useCloud } from '../cloud/cloudAccount';
import { forgetCloud } from '../cloud/cloudClient';
import { SettingsGroup } from '../settings/sections/shared';
import { BrowserLogo } from './browserLogos';
import { DeviceNameForm, setDeviceNotifications } from './deviceRow';
import { logoOf, longAgo, placeText, signedInHere } from './signedInList';

const ICON: Record<Device['platform'], LucideIcon> = { ios: Smartphone, android: Smartphone, desktop: Laptop, web: Globe, cli: Terminal, unknown: MonitorSmartphone };

export function SignedInGroup({ selfId, now }: { selfId: string | null; now: number }) {
  const t = useT();
  const all = useStore((s) => s.devices);
  const devices = signedInHere(all, selfId);
  const others = devices.filter((d) => d.id !== selfId);
  const signOut = (list: Device[]): void => {
    for (const d of list) void optimisticCall('devices.revoke', { id: d.id }, [{ kind: 'remove', coll: 'devices', id: d.id }], { errorTitle: t('cloud.account.err.signOut') });
  };
  const ask = (title: string, list: Device[]): void => confirm({ title, body: t('devices.signOut.body'), confirmLabel: t('cloud.account.signOut'), danger: true, onConfirm: () => signOut(list) });
  return (
    <div className="space-y-3">
      <SettingsGroup
        title={t('devices.where')}
        action={<Button size="xs" variant="outline" icon={QrCode} onClick={() => ui.openModal({ kind: 'pair' })}>{t('prefs.pair.title')}</Button>}
      >
        {devices.map((d) => <Row key={d.id} device={d} self={d.id === selfId} now={now} onSignOut={() => ask(t('devices.signOut.title', { name: d.name }), [d])} />)}
        {!others.length ? (
          <div className={cn(SETTINGS_ROW, 'flex items-center gap-3 text-copy text-muted')}>
            <Tile><Icon icon={Smartphone} size={18} /></Tile>
            <span className="min-w-0 flex-1 text-balance">{t('devices.signedIn.none')}</span>
          </div>
        ) : null}
      </SettingsGroup>
      {others.length > 1 ? (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" icon={LogOut} onClick={() => ask(t('devices.signOutOthers.title'), others)}>{t('devices.signOutOthers')}</Button>
        </div>
      ) : null}
    </div>
  );
}

const Tile = ({ children }: { children: ReactNode }) => (
  <span className="ab-pill squircle flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg-2">{children}</span>
);

function Row({ device: d, self, now, onSignOut }: { device: Device; self: boolean; now: number; onSignOut: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const leaving = useCloud((s) => !!s.busy.signOut);
  const mobileOn = useStore((s) => s.settings?.notifications.mobile ?? true);
  const logo = d.platform === 'web' ? logoOf(d) : null;
  // the browser's name alone is in the row's own
  const browser = d.browser?.version ? `${d.browser.name} ${d.browser.version}` : '';
  const place = placeText(d.place, locale);
  const seen = self || d.online ? t('devices.activeNow') : longAgo(d.lastSeenAt ?? d.pairedAt, now, locale);
  const line = (...x: string[]): string => x.filter(Boolean).join(' · ');
  const more: MenuItem[] = [
    { label: t('common.rename'), icon: Pencil, onSelect: () => setEditing(true) },
    // a phone that registered for notifications: this switch stops or allows them
    ...(!self && (d.pushOn !== undefined || d.pushOff) ? [{ label: t('general.notifications'), checked: !d.pushOff && mobileOn, disabled: !mobileOn, onSelect: () => setDeviceNotifications(d, !!d.pushOff) }] : []),
  ];
  return (
    <div className={cn(SETTINGS_ROW, '@container flex items-center gap-3')}>
      <Tile>{logo ? <BrowserLogo id={logo} size={22} /> : <Icon icon={ICON[d.platform]} size={18} />}</Tile>
      <div className="min-w-0 flex-1">
        {editing ? <DeviceNameForm device={d} onDone={() => setEditing(false)} /> : (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn(SETTINGS_ROW_TITLE, 'max-w-full truncate')}>{d.name}</span>
              {self ? <Badge tone="neutral" className="hidden @min-[420px]:inline-flex">{t('devices.this')}</Badge> : null}
            </div>
            <div className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>
              <div className="hidden wrap-anywhere @min-[420px]:block">{line(browser, place, seen)}</div>
              {/* a phone's width: the place on a line of its own, and which one this is in the time's place, first so it is never what is cut off */}
              <div className="truncate @min-[420px]:hidden">{line(self ? t('devices.this') : seen, browser)}</div>
              {place ? <div className="truncate @min-[420px]:hidden">{place}</div> : null}
            </div>
          </>
        )}
      </div>
      {editing ? null : (
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm" variant="outline" loading={self && leaving}
            aria-label={self ? undefined : `${t('cloud.account.signOut')}: ${d.name}`}
            onClick={self ? () => { void signOutOfCloud().then((ok) => { if (ok) forgetCloud(); }); } : onSignOut}
          >
            {t('cloud.account.signOut')}
          </Button>
          <Menu align="end" items={more} trigger={(p) => <Button {...p} size="icon-sm" variant="ghost" icon={MoreHorizontal} aria-label={t('rail.more')} title={t('rail.more')} />} />
        </div>
      )}
    </div>
  );
}
