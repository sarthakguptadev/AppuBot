// Settings › Agents › Switch accounts at a limit (`Settings.accountPools`): for each agent with two or more plan
// accounts, a switch and the order a turn tries them in when the account it runs on is at its usage limit.
import { PROFILE_HOME_ENV, type Provider, type Settings } from '@appubot/protocol';
import { agentDisplayName, poolAccounts, poolOn } from '@appubot/chat-core';
import { ArrowDown, ArrowUp } from '../../components/ui/icons';
import { Button, Switch, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { SETTINGS_ROW, SettingRow, SettingsCard, SettingsGroup, updateSettings } from '../settings/sections/shared';
import { AgentGlyph } from './ModelPicker';

function AgentPool({ base, accounts, providers, settings }: { base: Provider; accounts: Provider[]; providers: Provider[]; settings: Settings }) {
  const t = useT();
  const on = poolOn(base.id, settings);
  const save = (patch: { off?: boolean; order?: string[] }) =>
    void updateSettings({ accountPools: { ...settings.accountPools, [base.id]: { ...settings.accountPools?.[base.id], ...patch } } });
  const move = (i: number, by: -1 | 1) => {
    const order = accounts.map((p) => p.id);
    [order[i], order[i + by]] = [order[i + by]!, order[i]!];
    save({ order });
  };
  const name = base.name;
  return (
    <SettingsCard>
      <SettingRow title={name}>
        <Switch label={t('prefs.providers.poolFor', { agent: name })} checked={on} onChange={(v) => save({ off: !v })} />
      </SettingRow>
      {on ? accounts.map((p, i) => (
        <div key={p.id} className={cn(SETTINGS_ROW, 'flex min-h-11 items-center gap-2.5 py-1.5 pe-3')}>
          <span className="w-4 shrink-0 text-ui tabular-nums text-muted">{i + 1}</span>
          <AgentGlyph agent={p} size={15} />
          <span className="min-w-0 flex-1 truncate text-copy text-fg">{agentDisplayName(p, providers)}</span>
          <Button size="icon-xs" variant="ghost" icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('bots.backups.moveUp')} title={t('bots.backups.moveUp')} />
          <Button size="icon-xs" variant="ghost" icon={ArrowDown} disabled={i === accounts.length - 1} onClick={() => move(i, 1)} aria-label={t('bots.backups.moveDown')} title={t('bots.backups.moveDown')} />
        </div>
      )) : null}
    </SettingsCard>
  );
}

export function AccountPools() {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const settings = useStore((s) => s.settings);
  if (!settings) return null;
  const pools = providers
    .filter((p) => !p.profile && PROFILE_HOME_ENV[p.id])
    .map((base) => ({ base, accounts: poolAccounts(base.id, providers, settings) }))
    .filter((x) => x.accounts.length > 1);
  if (!pools.length) return null;
  return (
    <SettingsGroup bare title={t('prefs.providers.pool')}>
      <div className="space-y-3">
        {pools.map(({ base, accounts }) => <AgentPool key={base.id} base={base} accounts={accounts} providers={providers} settings={settings} />)}
      </div>
    </SettingsGroup>
  );
}
