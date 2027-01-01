import { useEffect, useState } from 'react';
import { type PowerStatus, type Settings } from '@appubot/protocol';
import { Button, Select, Switch } from '../../../components/ui';
import { call } from '../../../lib/actions';
import { getState, macSettingsOf, setState, useStore } from '../../../lib/store';
import { updateMacSettings, useMacSetting } from '../../../lib/thisMac';
import { IS_MAC, PLATFORM } from '../../../lib/platform';
import { LOCALES, localeInfo, machineParams, setLanguage, systemLocale, useLanguageSetting, useT, type LanguageSetting } from '../../../lib/i18n';
import { keepAwakeTitle, openAtLoginTitle } from '../nav';
import { NotchTapRows } from './NotchTap';
import { SectionLoading, SettingRow, SettingsGroup, SettingsSegmented, updateSettings } from './shared';
import { useCloudLacks } from '../../cloud/useCloudLacks';
import { native } from '../../../lib/native';
import { shortcutLabel } from '../../floating/shortcut';
import { useThisComputer } from '../../cloud/thisComputer';
import { useMacRowsShown } from '../../cloud/ComputerPicker';
import { SPONSORED_PAGE } from '../../chat/sponsoredPage';
import { setSponsored, useSponsoredOn } from '../../chat/sponsoredSwitch';

/**
 * Settings › General's interface language: Automatic (the system's language, named) or one of ours by its own name. A
 * device-local preference (lib/i18n.ts), applied at once.
 */
function LanguageRow() {
  const t = useT();
  const setting = useLanguageSetting();
  const auto = localeInfo(systemLocale());
  return (
    <SettingRow title={t('general.language.title')}>
      <Select fit aria-label={t('general.language.title')} value={setting} onChange={(e) => setLanguage(e.target.value as LanguageSetting)}>
        <option value="auto">{t('general.language.auto', { name: auto.native })}</option>
        {LOCALES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
      </Select>
    </SettingRow>
  );
}

/** Sponsored cards under answers, where the page has them (the web app); held off by a browser that sends Global Privacy Control. */
function SponsoredRow() {
  const t = useT();
  const on = useSponsoredOn();
  if (!SPONSORED_PAGE) return null;
  const held = SPONSORED_PAGE.why === 'private';
  return (
    <SettingRow title={t('prefs.sponsored')} description={t(held ? 'prefs.sponsored.private' : 'prefs.sponsored.desc')}>
      <Switch label={t('prefs.sponsored')} checked={on} disabled={held} onChange={(next) => void setSponsored(next)} />
    </SettingRow>
  );
}

/** the Mac's password prompt may stay up a while: don't call it failed (and let a second click in) after the usual minute */
const PASSWORD_WAIT_MS = 15 * 60_000;

/** what lid mode is waiting for, as keys */
const LID_STATUS: Partial<Record<PowerStatus['lidClosed'], string>> = {
  // only macOS has a setup step (its sudoers rule); Linux reports `setup` when there is no systemd-logind to ask
  setup: IS_MAC ? 'prefs.general.lid.setup.mac' : 'prefs.general.lid.setup.linux',
  'paused-battery': 'prefs.general.lid.pausedBattery',
  'paused-heat': 'prefs.general.lid.pausedHeat',
};

/**
 * How lid mode works here: macOS switches system sleep off (pmset, after the Mac's password once); Windows sets the
 * power plan's lid action to "Do nothing" and its sleep timer to never, and puts both back afterwards; Linux holds a
 * systemd-logind lock while AppuBot runs.
 */
const OS_KEY = IS_MAC ? 'mac' : PLATFORM === 'win32' ? 'win' : 'linux';

function PowerRows({ settings }: { settings: Settings }) {
  const t = useT();
  const status = useStore((s) => s.system?.power);
  const [busy, setBusy] = useState(false);
  const lid = settings.power.keepAwake && settings.power.lidClosed;
  const noteKey = status ? LID_STATUS[status.lidClosed] : undefined;
  const note = status?.lidClosed === 'error' ? status.error : noteKey ? t(noteKey) : undefined;

  // through power.setLidClosed, not settings.update: the first time it asks for the Mac's password
  const setLid = async (on: boolean, forgetRule?: boolean) => {
    setBusy(true);
    const res = await call('power.setLidClosed', { on, ...(forgetRule ? { forgetRule } : {}) }, {
      errorTitle: on ? t('prefs.general.lid.failed', machineParams()) : t('prefs.general.lid.changeFailed'),
      timeoutMs: PASSWORD_WAIT_MS,
    });
    if (res) setState((s) => (s.system ? { system: { ...s.system, power: res } } : {}));
    setBusy(false);
  };

  return (
    <>
      <SettingRow title={keepAwakeTitle()} description={t('general.keepAwake.desc')}>
        <Switch
          label={keepAwakeTitle()}
          checked={settings.power.keepAwake}
          onChange={(keepAwake) => void updateSettings({ power: { ...settings.power, keepAwake } })}
        />
      </SettingRow>
      <SettingRow
        title={t('general.lid')}
        description={
          <>
            {t(`general.lid.how.${OS_KEY}`)}
            {note && (lid || status?.lidClosed === 'error') ? <span className="mt-1 block text-fg-2">{note}</span> : null}
          </>
        }
      >
        {lid && status?.lidClosed === 'setup' && IS_MAC ? (
          <Button size="sm" variant="secondary" loading={busy} onClick={() => void setLid(true)}>{t('general.lid.setup')}</Button>
        ) : null}
        {/* only macOS installs something (its sudoers rule) that can be removed */}
        {!lid && status?.lidRule && IS_MAC ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setLid(false, true)}>{t('general.lid.remove')}</Button>
        ) : null}
        <Switch label={t('general.lid')} checked={lid} disabled={!settings.power.keepAwake || busy} onChange={(on) => void setLid(on)} />
      </SettingRow>
    </>
  );
}

export function GeneralSection() {
  const settings = useStore((s) => s.settings);
  const lacks = useCloudLacks();
  const computer = useThisComputer();
  // with every computer's bots showing and another computer picked, the page is that computer's alone
  const mac = useMacRowsShown();
  if (!settings) return <SectionLoading />;

  return (
    <div className="space-y-6">
      {/* the page's first card, under its title: the app's language, then how it starts and stays up */}
      <SettingsGroup>
        <LanguageRow />
        <SponsoredRow />
        {/* opening at login is this app's own, also with an AppuBot computer on screen (it used to be hidden there,
            so someone who works only in the cloud couldn't change it) */}
        {mac ? <StartupRow remote={computer.remote} /> : null}
        {/* the cloud computer never sleeps on its own terms: no power or lid settings there */}
        {lacks.power ? null : <PowerRows settings={settings} />}
      </SettingsGroup>

      {mac ? <OnScreenGroup /> : null}
    </div>
  );
}

/**
 * What AppuBot puts on this computer's screen outside its window (main's electron/floatingViews.ts): push to talk and
 * its shortcut, the bots at the top of the screen and on which screens, the dock and its edge. This Mac's own settings, whichever computer
 * is on screen. A shortcut another app holds says so, since a press of it would do nothing.
 */
function OnScreenGroup() {
  const t = useT();
  const floating = useStore((s) => macSettingsOf(s)?.floating);
  const heyAppu = useStore((s) => !!macSettingsOf(s)?.heyAppu.enabled);
  const [status, setStatus] = useState<{ shortcut: string | null; registered: boolean; choices: string[] } | null>(null);
  const key = floating ? `${floating.talk}:${floating.talkShortcut}` : '';
  // asked again once main has applied a change (it registers the shortcut as the setting lands)
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => { void native().talkStatus().then((s) => { if (live) setStatus(s); }).catch(() => undefined); }, 150);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  if (!floating) return null;
  const set = (patch: Partial<Settings['floating']>) => {
    const mac = macSettingsOf(getState());
    if (mac) void updateMacSettings({ floating: { ...mac.floating, ...patch } });
  };
  const current = status?.shortcut ?? floating.talkShortcut;
  const taken = floating.talk && status?.shortcut && !status.registered;
  return (
    <SettingsGroup title={t('general.onScreen')}>
      <SettingRow title={t('general.onScreen.talk')} description={taken ? <span className="text-warning">{t('general.onScreen.taken')}</span> : undefined}>
        {floating.talk && status?.choices.length ? (
          <Select fit aria-label={t('general.onScreen.shortcut')} value={current} onChange={(e) => set({ talkShortcut: e.target.value })}>
            {status.choices.map((c) => <option key={c} value={c}>{shortcutLabel(c, PLATFORM, t('general.onScreen.space'))}</option>)}
          </Select>
        ) : null}
        <Switch label={t('general.onScreen.talk')} checked={floating.talk} onChange={(talk) => set({ talk })} />
      </SettingRow>
      <SettingRow title={t('general.onScreen.glance')}>
        {floating.glance ? (
          <SettingsSegmented
            label={t('general.onScreen.screens')}
            options={[{ value: 'all' as const, label: t('general.onScreen.allScreens') }, { value: 'main' as const, label: t('general.onScreen.mainScreen') }]}
            value={floating.glanceScreens ?? 'all'}
            onChange={(glanceScreens) => set({ glanceScreens })}
          />
        ) : null}
        <Switch label={t('general.onScreen.glance')} checked={floating.glance} onChange={(glance) => set({ glance })} />
      </SettingRow>
      {IS_MAC && (floating.glance || heyAppu) ? <NotchTapRows floating={floating} set={set} /> : null}
      <SettingRow title={t('general.onScreen.dock')}>
        {floating.dock ? (
          <SettingsSegmented
            label={t('general.onScreen.dockSide')}
            options={[{ value: 'left' as const, label: t('general.onScreen.left') }, { value: 'right' as const, label: t('general.onScreen.right') }]}
            value={floating.dockSide}
            onChange={(dockSide) => set({ dockSide })}
          />
        ) : null}
        <Switch label={t('general.onScreen.dock')} checked={floating.dock} onChange={(dock) => set({ dock })} />
      </SettingRow>
    </SettingsGroup>
  );
}

function StartupRow({ remote }: { remote: boolean }) {
  const t = useT();
  // this Mac's own setting (lib/thisMac.ts); with an AppuBot computer on screen the routines run there, so the line
  // says what opening at login is for here
  const on = useMacSetting((s) => s.launchAtLogin as boolean | undefined, undefined);
  if (on === undefined) return null;
  return (
    <SettingRow title={openAtLoginTitle()} description={t(remote ? 'general.openAtLogin.cloud' : IS_MAC ? 'general.openAtLogin.menubar' : 'general.openAtLogin.tray')}>
      <Switch
        label={openAtLoginTitle()}
        checked={on}
        onChange={(launchAtLogin) => void updateMacSettings({ launchAtLogin })}
      />
    </SettingRow>
  );
}
