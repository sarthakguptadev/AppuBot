// Settings › Global: what every bot takes unless it has its own. The model and permissions are followed by every bot
// that hasn't picked its own (`Bot.follows`; its Details show a reset for one it has), the language they write in,
// their backup models (a bot's own list replaces them), About you (ABOUT-YOU.md, at the start of each new chat) and
// the instructions every bot gets before its own.
import { useState } from 'react';
import { SIDE_THREAD_DEFAULTS, offersFastMode, type Settings } from '@appubot/protocol';
import { intlLocale } from '@appubot/chat-core';
import { Button, Select } from '../../../components/ui';
import { ChevronLeft, ChevronRight } from '../../../components/ui/icons';
import { useStore } from '../../../lib/store';
import { LOCALES, useT } from '../../../lib/i18n';
import { ModelPicker, type ModelPick } from '../../providers/ModelPicker';
import { PermissionPicker } from '../../providers/PermissionPicker';
import { BackupList } from '../../bots/BackupModels';
import { AboutYouEditor } from './AboutYou';
import { InstructionsEditor } from './Instructions';
import { SectionLoading, SettingRow, SettingsGroup, updateSettings } from './shared';

/** the pickers hug what they say, and give way (the profile's name truncating) before the row's title does */
const CONTROL = 'sm:min-w-0 sm:max-w-[60%] sm:shrink';

/** the choices for each of the computer's side-thread caps (a value set elsewhere joins them) */
export const THREAD_CAPS = {
  atOnce: [1, 2, 3, 4, 5, 6, 7, 8],
  depth: [1, 2, 3],
  perTask: [5, 10, 20, 30, 50],
  turns: [10, 20, 30, 50, 100],
  hours: [1, 2, 3, 6, 12, 24],
  tokens: [0, 1_000_000, 3_000_000, 10_000_000, 30_000_000],
} as const;
type ThreadCap = keyof typeof THREAD_CAPS;
type ThreadCaps = NonNullable<Settings['threads']>;
const choicesFor = (k: ThreadCap, now: number): number[] => [...new Set<number>([...THREAD_CAPS[k], now])].sort((a, b) => a - b);

/**
 * Side threads on this computer, for every bot (`Settings.threads`): the agents they may run on, the model they take
 * when the bot names none (the bot's own while nothing is picked), and the caps every task's tree keeps. Only on a
 * computer that has them.
 */
function ThreadCapsGroup({ settings }: { settings: Settings }) {
  const t = useT();
  const caps: ThreadCaps = { ...SIDE_THREAD_DEFAULTS, ...settings.threads };
  const set = (k: ThreadCap, v: number) => void updateSettings({ threads: { ...caps, [k]: v } });
  const save = (patch: Partial<ThreadCaps>) => void updateSettings({ threads: { ...caps, ...patch } });
  const agents = caps.agents ?? 'any';
  const model = caps.model;
  const providerId = model?.providerId ?? settings.defaultProviderId;
  const pick = (n: ModelPick) => {
    const agent = n.providerId ?? providerId;
    const moved = agent !== providerId;
    save({ model: { providerId: agent, modelId: n.modelId ?? (moved ? '' : model?.modelId ?? ''), effort: n.effort ?? (moved ? '' : model?.effort ?? '') } });
  };
  const tokens = (n: number) => (n ? new Intl.NumberFormat(intlLocale(), { notation: 'compact' }).format(n) : t('prefs.usage.off'));
  const row = (k: ThreadCap, title: string, label: (n: number) => string = String) => (
    <SettingRow title={title}>
      <Select fit aria-label={title} value={String(caps[k])} onChange={(e) => set(k, Number(e.target.value))}>
        {choicesFor(k, caps[k]).map((n) => <option key={n} value={n}>{label(n)}</option>)}
      </Select>
    </SettingRow>
  );
  return (
    <SettingsGroup title={t('bots.threads.on')}>
      <SettingRow title={t('bots.threads.agents')}>
        <Select fit aria-label={t('bots.threads.agents')} value={agents} onChange={(e) => save({ agents: e.target.value as 'any' | 'own' })}>
          <option value="any">{t('bots.threads.any')}</option>
          <option value="own">{t('bots.threads.own')}</option>
        </Select>
      </SettingRow>
      <SettingRow title={t('bots.panel.model')} controlClassName={CONTROL}>
        <ModelPicker
          context="defaults"
          label={t('bots.panel.model')}
          className="w-full sm:w-auto sm:max-w-[24rem]"
          align="end"
          allowAgentSwitch={agents === 'any'}
          providerId={providerId}
          modelId={model?.modelId ?? ''}
          effort={model?.effort ?? ''}
          unset={{ label: t('bots.threads.sameAsBot'), on: !model, onReset: () => save({ model: undefined }) }}
          onChange={pick}
        />
      </SettingRow>
      {row('atOnce', t('bots.threads.atOnce'))}
      {row('depth', t('bots.threads.depth'))}
      {row('perTask', t('bots.threads.perTask'))}
      {row('turns', t('bots.threads.turns'))}
      {row('hours', t('bots.threads.hours'))}
      {row('tokens', t('bots.threads.usage'), tokens)}
    </SettingsGroup>
  );
}

/** Backup models for every bot without its own list (`Settings.defaultBackups`): the page's own view */
function DefaultBackups({ settings, onBack }: { settings: Settings; onBack: () => void }) {
  const t = useT();
  return (
    <div className="space-y-4">
      <div className="-ms-2 flex items-center gap-1">
        <Button size="icon-sm" variant="ghost" icon={ChevronLeft} aria-label={t('common.back')} onClick={onBack} />
        <h2 className="text-title font-semibold text-fg">{t('bots.panel.backups')}</h2>
      </div>
      <BackupList
        settings
        list={settings.defaultBackups ?? []}
        own={{ providerId: settings.defaultProviderId, modelId: settings.defaultModelId }}
        save={(defaultBackups) => void updateSettings({ defaultBackups })}
      />
    </div>
  );
}

export function GlobalSection() {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const backupModels = useStore((s) => !!s.system?.backupModels);
  const sideThreads = useStore((s) => s.sideThreads);
  const [backups, setBackups] = useState(false);
  if (!settings) return <SectionLoading />;
  if (backupModels && backups) return <DefaultBackups settings={settings} onBack={() => setBackups(false)} />;

  return (
    <div className="space-y-6">
      <SettingsGroup title={t('global.bots')}>
        <SettingRow title={t('bots.panel.model')} controlClassName={CONTROL}>
          <ModelPicker
            context="defaults"
            label={t('bots.panel.model')}
            className="w-full sm:w-auto sm:max-w-[24rem]"
            align="end"
            providerId={settings.defaultProviderId}
            modelId={settings.defaultModelId}
            effort={settings.defaultEffort}
            fast={settings.defaultFast}
            fastAvailable={offersFastMode(settings.defaultProviderId)}
            // another agent has other models: the one picked there, else its own default
            onChange={(n) => void updateSettings({
              ...(n.providerId && n.providerId !== settings.defaultProviderId ? { defaultProviderId: n.providerId, defaultModelId: n.modelId ?? '' } : n.modelId !== undefined ? { defaultModelId: n.modelId } : {}),
              ...(n.effort !== undefined ? { defaultEffort: n.effort } : {}),
              ...(n.fast !== undefined ? { defaultFast: n.fast } : {}),
            })}
          />
        </SettingRow>
        <SettingRow title={t('bots.panel.permissions')} controlClassName={CONTROL}>
          <PermissionPicker
            generic
            label={t('bots.panel.permissions')}
            className="w-full sm:w-auto sm:max-w-[24rem]"
            align="end"
            providerId={settings.defaultProviderId}
            value={settings.defaultModeId}
            onChange={(defaultModeId) => void updateSettings({ defaultModeId })}
          />
        </SettingRow>
        <SettingRow title={t('general.language')}>
          <Select fit aria-label={t('general.language')} value={settings.replyLanguage ?? ''} onChange={(e) => void updateSettings({ replyLanguage: e.target.value })}>
            <option value="">{t('prefs.voice.automatic')}</option>
            {LOCALES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
          </Select>
        </SettingRow>
        {/* a computer from before backup models keeps none */}
        {backupModels ? (
          <SettingRow title={t('bots.panel.backups')} controlClassName={CONTROL}>
            <Button size="sm" variant="secondary" iconRight={ChevronRight} className="tabular-nums" onClick={() => setBackups(true)}>
              {settings.defaultBackups?.length || t('bots.panel.backups.none')}
            </Button>
          </SettingRow>
        ) : null}
      </SettingsGroup>

      {/* a computer without side threads (or from before them) keeps none */}
      {sideThreads ? <ThreadCapsGroup settings={settings} /> : null}

      <AboutYouEditor title={t('settings.page.about-you')} />

      <InstructionsEditor title={t('settings.page.instructions')} />
    </div>
  );
}
