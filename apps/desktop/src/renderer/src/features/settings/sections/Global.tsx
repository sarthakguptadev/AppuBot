// Settings › Global: what every bot takes unless it has its own. The model and permissions are followed by every bot
// that hasn't picked its own (`Bot.follows`; its Details show a reset for one it has), the language they write in,
// their backup models (a bot's own list replaces them), About you (ABOUT-YOU.md, at the start of each new chat) and
// the instructions every bot gets before its own.
import { useState } from 'react';
import { offersFastMode, type Settings } from '@appubot/protocol';
import { Button, Select } from '../../../components/ui';
import { ChevronLeft, ChevronRight } from '../../../components/ui/icons';
import { useStore } from '../../../lib/store';
import { LOCALES, useT } from '../../../lib/i18n';
import { ModelPicker } from '../../providers/ModelPicker';
import { PermissionPicker } from '../../providers/PermissionPicker';
import { BackupList } from '../../bots/BackupModels';
import { AboutYouEditor } from './AboutYou';
import { InstructionsEditor } from './Instructions';
import { SectionLoading, SettingRow, SettingsGroup, updateSettings } from './shared';

/** the pickers hug what they say, and give way (the profile's name truncating) before the row's title does */
const CONTROL = 'sm:min-w-0 sm:max-w-[60%] sm:shrink';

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

      <AboutYouEditor title={t('settings.page.about-you')} />

      <InstructionsEditor title={t('settings.page.instructions')} />
    </div>
  );
}
