// Settings › Hey Appu: on or off, the mode the next run starts in (Drive only once allowed) and how readily Drive
// pauses for the person, the Planner and Fast checks models (chat's model picker, "Automatic" when none is picked),
// the hold-to-talk and open shortcuts, the confirm pill and its countdown, what the model may see and keep, and the
// companies the screen has gone to. Turning it on opens its first run (HeyAppuSetup.tsx) until that is done. This
// Mac's own settings (`settings.heyAppu`); the page shows only once Hey Appu is on, or in the browser preview with
// `?heyappu=on`.
import { useCallback, useEffect, useState } from 'react';
import { HEY_APPU_LIMITS, heyAppuAvailable, heyAppuPickSupport, type HeyAppuMode, type HeyAppuModelPick, type HeyAppuSettings, type HeyAppuTolerance } from '@appubot/protocol';
import { Button, Select, SettingsSegmented, Switch, TitleTag } from '../../../components/ui';
import { MAC_WINDOW, PLATFORM } from '../../../lib/platform';
import { native } from '../../../lib/native';
import { useT } from '../../../lib/i18n';
import { getState, macSettingsOf, ui, useStore } from '../../../lib/store';
import { updateMacSettings } from '../../../lib/thisMac';
import { ModelPicker } from '../../providers/ModelPicker';
import { refreshComputerStatus } from '../../computer/PermissionRows';
import { shortcutLabel } from '../../floating/shortcut';
import { PERMISSIONS_TITLE, settingAnchorId } from '../nav';
import { HeyAppuSetup, heyAppuTried, useHeyAppuPermissionsMissing } from './HeyAppuSetup';
import { KeptGroup, NotesGroup, PrivateAppRow, useOpenApps } from './HeyAppuKept';
import { call } from '../../../lib/actions';
import { SectionLoading, SettingRow, SettingsGroup } from './shared';

type Keys = Awaited<ReturnType<ReturnType<typeof native>['heyAppuKeys']>>;

const forced = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).get('heyappu') === 'on';

/**
 * The page shows on a Mac (Hey Appu itself is off by default, in beta), while it is on, and in the browser preview with
 * `?heyappu=on`; never while Hey Appu is out of the product (`HEY_APPU_AVAILABLE`).
 */
export function useHeyAppuShown(): boolean {
  const on = useStore((s) => !!macSettingsOf(s)?.heyAppu?.enabled);
  return heyAppuAvailable() && (MAC_WINDOW || on || forced());
}

function update(patch: Partial<HeyAppuSettings>): void {
  const now = macSettingsOf(getState())?.heyAppu;
  if (now) void updateMacSettings({ heyAppu: { ...now, ...patch } });
}

const MODES: HeyAppuMode[] = ['background', 'drive', 'guide', 'dry-run'];
const MODE_LABEL = { background: 'heyAppu.mode.background', drive: 'heyAppu.mode.drive', guide: 'heyAppu.mode.guide', 'dry-run': 'heyAppu.mode.dryRun' } as const;
const TOLERANCES: HeyAppuTolerance[] = ['sensitive', 'standard', 'assistive'];
const TOLERANCE_LABEL = { sensitive: 'heyAppu.settings.tolerance.sensitive', standard: 'heyAppu.settings.tolerance.standard', assistive: 'heyAppu.settings.tolerance.assistive' } as const;
const COUNTDOWNS = Array.from({ length: HEY_APPU_LIMITS.countdownMaxS - HEY_APPU_LIMITS.countdownMinS + 1 }, (_, i) => HEY_APPU_LIMITS.countdownMinS + i);
const CONTROL = 'w-full @min-[400px]:w-auto';

/**
 * A model row: chat's picker, its "Automatic" row while none is picked. `levels`: false keeps no level (Fast checks run
 * without thinking). `use`: what the model is for; a model with no fast path for it is greyed out, a slow planner tagged.
 */
function ModelRow({ title, pick, levels, use, onPick }: { title: string; pick: HeyAppuModelPick | undefined; levels: boolean; use: 'planner' | 'fastCheck'; onPick: (p: HeyAppuModelPick | undefined) => void }) {
  const t = useT();
  const fallback = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const rowNote = useCallback((providerId: string, modelId: string) => {
    const support = heyAppuPickSupport(providerId, modelId);
    if (use === 'fastCheck') return support.fastCheck ? undefined : { off: t('heyAppu.settings.unsupported') };
    return support.planner === 'none' ? { off: t('heyAppu.settings.unsupported') } : support.planner === 'slow' ? { tag: t('heyAppu.settings.slow') } : undefined;
  }, [use, t]);
  return (
    <SettingRow title={title} controlClassName={CONTROL}>
      <ModelPicker
        context="defaults"
        label={title}
        className="w-full sm:w-auto sm:max-w-[24rem]"
        align="end"
        providerId={pick?.providerId ?? fallback}
        modelId={pick?.modelId ?? ''}
        effort={levels ? pick?.effort ?? '' : ''}
        efforts={pick && levels ? undefined : []}
        unset={{ label: t('prefs.voice.automatic'), on: !pick, onReset: () => onPick(undefined) }}
        rowNote={rowNote}
        onChange={(n) => {
          const providerId = n.providerId ?? pick?.providerId ?? fallback;
          const moved = providerId !== pick?.providerId;
          const modelId = n.modelId !== undefined ? n.modelId : moved ? '' : pick?.modelId ?? '';
          const effort = levels ? (n.effort !== undefined ? n.effort : moved ? '' : pick?.effort ?? '') : '';
          onPick({ providerId, ...(modelId ? { modelId } : {}), ...(effort ? { effort } : {}) });
        }}
      />
    </SettingRow>
  );
}

/** The shortcuts as main applies them, asked again once a change has landed (it registers the open one as it does). */
function useHeyAppuKeys(h: HeyAppuSettings | undefined): Keys {
  const [keys, setKeys] = useState<Keys>(null);
  const ptt = useStore((s) => macSettingsOf(s)?.floating);
  const key = `${h?.enabled}:${h?.talkShortcut}:${h?.openShortcut}:${ptt?.talk}:${ptt?.talkShortcut}`;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => { void native().heyAppuKeys().then((k) => { if (live) setKeys(k); }).catch(() => undefined); }, 150);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  return keys;
}

function ShortcutsGroup({ h, keys }: { h: HeyAppuSettings; keys: Keys }) {
  const t = useT();
  if (!keys?.choices.length) return null;
  const free = keys.choices.filter((c) => c !== keys.pushToTalk);
  const label = (c: string) => shortcutLabel(c, PLATFORM, t('general.onScreen.space'));
  // picking the other's shortcut swaps the two
  const pick = (which: 'talk' | 'open', c: string) => {
    const other = which === 'talk' ? keys.open : keys.talk;
    const swap = c === other ? { [which === 'talk' ? 'openShortcut' : 'talkShortcut']: (which === 'talk' ? keys.talk : keys.open) ?? '' } : {};
    update({ [which === 'talk' ? 'talkShortcut' : 'openShortcut']: c, ...swap });
  };
  const row = (which: 'talk' | 'open', title: string, now: string | null, taken: boolean) => (
    <SettingRow title={title} description={taken ? <span className="text-warning">{t('general.onScreen.taken')}</span> : undefined}>
      <Select fit aria-label={title} value={now ?? ''} disabled={!h.enabled} onChange={(e) => pick(which, e.target.value)}>
        {free.map((c) => <option key={c} value={c}>{label(c)}</option>)}
      </Select>
    </SettingRow>
  );
  return (
    <SettingsGroup title={t('heyAppu.settings.shortcuts')}>
      {row('talk', t('heyAppu.settings.talkKey'), keys.talk, false)}
      {row('open', t('heyAppu.settings.openKey'), keys.open, h.enabled && !!keys.open && !keys.openRegistered)}
    </SettingsGroup>
  );
}

export function HeyAppuSection() {
  const t = useT();
  const h = useStore((s) => macSettingsOf(s)?.heyAppu);
  const keys = useHeyAppuKeys(h);
  const missing = useHeyAppuPermissionsMissing();
  const [setup, setSetup] = useState(false);
  const apps = useOpenApps(!!h?.enabled);
  useEffect(() => { void refreshComputerStatus(); }, []);
  if (!h) return <SectionLoading />;
  const off = !h.enabled;
  const modes = MODES.filter((m) => m !== 'drive' || h.driveAllowed);

  return (
    <div className="space-y-6">
      <SettingsGroup>
        <SettingRow title={<span className="inline-flex items-center gap-2">{t('settings.page.heyAppu')}<TitleTag title="Beta" /></span>}>
          <Switch
            label={t('settings.page.heyAppu')}
            checked={h.enabled}
            onChange={(enabled) => { update({ enabled }); if (enabled && (missing || !heyAppuTried())) setSetup(true); }}
          />
        </SettingRow>
        <SettingRow title={t('heyAppu.mode')} controlClassName={CONTROL}>
          <SettingsSegmented
            label={t('heyAppu.mode')}
            options={modes.map((m) => ({ value: m, label: t(MODE_LABEL[m]) }))}
            value={modes.includes(h.mode) ? h.mode : 'background'}
            onChange={(mode) => update({ mode })}
          />
        </SettingRow>
        <SettingRow title={t('heyAppu.settings.allowDrive')}>
          <Switch
            label={t('heyAppu.settings.allowDrive')}
            checked={h.driveAllowed}
            disabled={off}
            onChange={(driveAllowed) => update({ driveAllowed, ...(!driveAllowed && h.mode === 'drive' ? { mode: 'background' as const } : {}) })}
          />
        </SettingRow>
        {h.driveAllowed ? (
          <SettingRow title={t('heyAppu.settings.tolerance')} controlClassName={CONTROL}>
            <SettingsSegmented
              label={t('heyAppu.settings.tolerance')}
              options={TOLERANCES.map((v) => ({ value: v, label: t(TOLERANCE_LABEL[v]) }))}
              value={h.tolerance}
              onChange={(tolerance) => update({ tolerance })}
            />
          </SettingRow>
        ) : null}
        <SettingRow title={t('heyAppu.settings.speak')}>
          <Switch label={t('heyAppu.settings.speak')} checked={h.speak} disabled={off} onChange={(speak) => update({ speak })} />
        </SettingRow>
        <PrivateAppRow h={h} apps={apps} update={update} />
      </SettingsGroup>

      {missing ? (
        <SettingsGroup>
          <SettingRow title={t('prefs.computer.permissionsNeeded')}>
            <Button size="sm" variant="secondary" onClick={() => ui.openSettings('permissions', settingAnchorId(PERMISSIONS_TITLE))}>{t('prefs.computer.openPermissions')}</Button>
          </SettingRow>
        </SettingsGroup>
      ) : null}

      <SettingsGroup title={t('heyAppu.settings.models')}>
        <ModelRow title={t('heyAppu.settings.planner')} pick={h.planner} levels use="planner" onPick={(planner) => update({ planner })} />
        <ModelRow title={t('heyAppu.settings.fastCheck')} pick={h.fastCheck} levels={false} use="fastCheck" onPick={(fastCheck) => update({ fastCheck })} />
      </SettingsGroup>

      <ShortcutsGroup h={h} keys={keys} />

      <SettingsGroup title={t('heyAppu.settings.privacy')}>
        <SettingRow title={t('heyAppu.settings.confirm')}>
          {h.confirmations ? (
            <Select fit aria-label={t('heyAppu.settings.countdown')} value={h.countdownS} disabled={off} onChange={(e) => update({ countdownS: Number(e.target.value) })}>
              {COUNTDOWNS.map((n) => <option key={n} value={n}>{t('heyAppu.settings.seconds', { n })}</option>)}
            </Select>
          ) : null}
          <Switch label={t('heyAppu.settings.confirm')} checked={h.confirmations} disabled={off} onChange={(confirmations) => update({ confirmations })} />
        </SettingRow>
        <SettingRow title={t('heyAppu.settings.seeAppu')}>
          <Switch label={t('heyAppu.settings.seeAppu')} checked={h.seeAppu} disabled={off} onChange={(seeAppu) => update({ seeAppu })} />
        </SettingRow>
        <SettingRow title={t('heyAppu.settings.memory')}>
          {h.memory ? <Button size="sm" variant="secondary" disabled={off} onClick={() => void call('heyAppu.memoryClear', {})}>{t('heyAppu.settings.clear')}</Button> : null}
          <Switch label={t('heyAppu.settings.memory')} checked={h.memory} disabled={off} onChange={(memory) => update({ memory })} />
        </SettingRow>
      </SettingsGroup>

      <NotesGroup h={h} apps={apps} update={update} />

      <KeptGroup h={h} />

      {h.consent.length ? (
        <SettingsGroup title={t('heyAppu.settings.screenTo')}>
          {h.consent.map((c) => (
            <SettingRow key={c.company} title={c.company}>
              <Button size="sm" variant="secondary" onClick={() => update({ consent: h.consent.filter((o) => o.company !== c.company) })}>{t('heyAppu.settings.forget')}</Button>
            </SettingRow>
          ))}
        </SettingsGroup>
      ) : null}

      <HeyAppuSetup open={setup} talkKey={keys?.talk ?? null} onClose={() => setSetup(false)} />
    </div>
  );
}
