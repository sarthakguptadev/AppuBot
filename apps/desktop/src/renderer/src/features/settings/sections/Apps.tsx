import { Button, Skeleton, cn } from '../../../components/ui';
import { tn, useT } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { AppLogoStack } from '../../apps/AppRow';
import { activeSlugs } from '@appubot/chat-core';
import { signOut, useAppsLive, useAppsUi, useConnectedApps } from '../../apps/appsData';
import { DISCONNECT_APPS_TITLE } from '../nav';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingRow, SettingsCard, SettingsGroup } from './shared';
import { ConnectorsGroup } from './Connectors';
import { openMarketApps } from '../../marketplace/marketplaceStore';

/**
 * Settings › Apps: how many apps are connected and the way to them, and Disconnect all apps. It never names the
 * service the apps come through (the owner's call 2026-11-27, "apps works, that's all"): signing in to it is part of
 * the Connect apps popup's own flow. The apps themselves, and the bots that may use each, are in that popup.
 */
export function AppsSection() {
  const t = useT();
  // signed in to the apps service, or apps connected on their own servers (those need no sign-in)
  const signedIn = useStore((s) => !!s.apps?.configured);
  const error = useStore((s) => s.apps?.error);
  useAppsLive();
  const connected = useConnectedApps();
  // the apps here still on their way (the status, then the connections it calls for): not "none" yet
  const asks = useStore((s) => !s.apps || s.apps.configured || !!s.apps.direct);
  const unread = useAppsUi((s) => !s.connections && !s.connectionsError);
  const reading = asks && unread;
  const total = connected.slugs.length;
  // as the Connect apps popup counts them: one that is signed out is listed, and said to be
  const working = activeSlugs(useAppsUi((s) => s.connections));

  return (
    <div className="space-y-6">
      <SettingsGroup title={t('prefs.apps.connected')} bare>
        <SettingsCard>
          {total ? (
            <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
              <AppLogoStack toolkits={connected.toolkits} ring="var(--ab-surface)" />
              <div className="min-w-0 flex-1">
                <h3 className={SETTINGS_ROW_TITLE}>{tn('prefs.apps.count', total)}</h3>
                <p className={cn('truncate', SETTINGS_ROW_DESCRIPTION)}>{connected.toolkits.map((k) => (working.includes(k.slug) ? k.name : t('prefs.apps.signedOut', { name: k.name }))).join(', ')}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => openMarketApps({ view: 'connected' })}>{t('prefs.apps.manage')}</Button>
            </div>
          ) : reading ? (
            <Skeleton rows={[44]} className="px-2 py-1.5" />
          ) : (
            <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
              <p className={cn('min-w-0 flex-1', SETTINGS_ROW_DESCRIPTION)}>{t('prefs.apps.none')}</p>
              <Button size="sm" variant="secondary" onClick={() => openMarketApps()}>{t('prefs.apps.connect')}</Button>
            </div>
          )}
          {/* the apps can't be reached, or their sign-in ended: said here too, not only on the Marketplace's Apps */}
          {error ? <p className="selectable px-4 pb-3 text-ui leading-snug text-danger">{error}</p> : null}
        </SettingsCard>
      </SettingsGroup>

      {signedIn ? (
        <SettingsCard>
          <SettingRow title={DISCONNECT_APPS_TITLE} description={t('prefs.apps.disconnectAll.desc')}>
            <Button size="sm" variant="ghost" onClick={signOut}>{t('prefs.apps.disconnectAll')}</Button>
          </SettingRow>
        </SettingsCard>
      ) : null}

      <ConnectorsGroup />
    </div>
  );
}
