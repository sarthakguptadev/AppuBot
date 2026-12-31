/**
 * Backup models: the list editor (`BackupList`), behind Configuration's Backup models row for a bot (`Bot.backups`) and
 * Settings' for every bot (`Settings.defaultBackups`). An ordered list, each one an agent (or another account of
 * one), its model and effort, picked with the model picker; moved up or down, removed, and added (the next suggestion
 * first). An empty list is offered a few from the agents signed in here (chat-core `suggestBackups`). Every change
 * saves at once. A bot without its own list shows the default one, and changing it gives the bot its own.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { BACKUP_MODELS_MAX, type BackupModel, type Bot } from '@appubot/protocol';
import { agentDisplayName, asksFirst, backupSkip, backupsOf, suggestBackups } from '@appubot/chat-core';
import { ArrowDown, ArrowUp, Plus, X } from '../../components/ui/icons';
import { Button, EmptyState, Icon, SETTINGS_ROW, SettingsCard, Switch, cn } from '../../components/ui';
import { PanelCard, PanelScroll } from '../../components/layout/PanelRows';
import { useNow } from '../../lib/hooks';
import { updateBot } from '../../lib/actions';
import { getState, ui, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { AgentGlyph, ModelPicker, type ModelPick } from '../providers/ModelPicker';
import { refreshCatalog } from '../providers/useChoices';
import { usePickerAgents } from '../providers/pickerAgents';

/** a backup as a pick changes it: another agent starts on its own default model and effort */
function picked(b: BackupModel, n: ModelPick): BackupModel {
  if (n.providerId && n.providerId !== b.providerId) return { providerId: n.providerId, ...(n.modelId ? { modelId: n.modelId } : {}) };
  const modelId = n.modelId !== undefined ? n.modelId : b.modelId;
  const effort = n.modelId !== undefined && n.modelId !== b.modelId ? n.effort : n.effort !== undefined ? n.effort : b.effort;
  return { providerId: b.providerId, ...(modelId ? { modelId } : {}), ...(effort ? { effort } : {}) };
}

export function BackupModels({ bot }: { bot: Bot }) {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const list = backupsOf(bot, settings);
  const inherited = !bot.backups?.length && list.length > 0;
  const save = (backups: BackupModel[]) => void updateBot(bot, { backups }, { errorTitle: t('bots.backups.saveFailed') });
  // a computer that holds a message at a usage limit (`Thread.held`) asks first, or switches by itself
  const holds = useStore((s) => !!s.system?.heldMessages);
  const ask = asksFirst(bot, list);
  return (
    <PanelScroll>
      {holds ? (
        <PanelCard>
          <div className="flex min-h-12 items-center gap-3 ps-4 pe-3.5">
            <span className="min-w-0 flex-1 truncate text-copy text-fg">{t('bots.backups.ask')}</span>
            <Switch checked={ask} onChange={(v) => void updateBot(bot, { backupAsk: v }, { errorTitle: t('bots.backups.saveFailed') })} label={t('bots.backups.ask')} />
          </div>
        </PanelCard>
      ) : null}
      <BackupList list={list} own={bot} save={save} title={inherited ? t('bots.backups.default') : undefined} />
      {bot.backups?.length && settings?.defaultBackups?.length ? (
        <div className="flex shrink-0 justify-end">
          <Button size="sm" variant="ghost" onClick={() => save([])}>{t('bots.backups.useDefault')}</Button>
        </div>
      ) : null}
    </PanelScroll>
  );
}

/** An ordered list of backups for a bot on `own` (or for new bots, on the default model), saved with `save`. */
export function BackupList({ list, own: ownModel, save, title, settings }: {
  list: readonly BackupModel[];
  own: Pick<BackupModel, 'providerId' | 'modelId'>;
  save: (backups: BackupModel[]) => void;
  /** a heading in the card (`Default`: the list a bot without its own uses) */
  title?: string;
  /** on a Settings page: its rows' insets */
  settings?: boolean;
}) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const limits = useStore((s) => s.limits);
  const now = useNow();
  const own = { providerId: ownModel.providerId, ...(ownModel.modelId ? { modelId: ownModel.modelId } : {}) };
  const offered = usePickerAgents();
  const suggested = useMemo(() => suggestBackups(own, offered, list), [own.providerId, own.modelId, offered, list]);
  // the rows name their models from each agent's catalog, read here since no picker has been opened yet
  const agents = [...new Set(list.map((b) => b.providerId))].join('\n');
  useEffect(() => {
    const missing = agents.split('\n').filter((id) => id && !getState().catalogs[id]);
    if (missing.length) void refreshCatalog('stale', missing);
  }, [agents]);
  const move = (i: number, by: -1 | 1) => {
    const next = [...list];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    save(next);
  };
  const full = list.length >= BACKUP_MODELS_MAX;
  const agentOf = (b: BackupModel) => {
    const p = providers.find((x) => x.id === b.providerId);
    return p ? agentDisplayName(p, providers) : b.providerId;
  };
  const inset = settings ? 'px-4' : 'px-3.5';
  const heading = (text: string, action?: ReactNode) => (
    <div className={cn('flex min-h-9 items-center gap-2 pt-1.5 pb-0.5', inset)}>
      <span className="flex-1 text-note font-medium text-muted">{text}</span>
      {action}
    </div>
  );
  if (list.length) {
    return (
      <SettingsCard className="@container shrink-0">
        {title ? heading(title) : null}
        {list.map((b, i) => (
          <div key={`${i}:${b.providerId}`} className={cn('flex min-h-11 items-center gap-1 py-1.5', settings ? cn(SETTINGS_ROW, 'py-2 pe-3') : 'ps-3.5 pe-2')}>
            <span className="w-4 shrink-0 text-ui tabular-nums text-muted">{i + 1}</span>
            <span className="flex min-w-0 flex-1 items-center">
              <ModelPicker
                context="bot"
                variant="chrome"
                side="bottom"
                align="start"
                className="min-w-0 [&>button]:text-ui [&_.truncate]:min-w-0 [&_.truncate]:shrink"
                label={t('bots.backups.number', { n: i + 1 })}
                providerId={b.providerId}
                modelId={b.modelId ?? ''}
                effort={b.effort ?? ''}
                onChange={(n) => save(list.map((x, j) => (j === i ? picked(x, n) : x)))}
              />
            </span>
            {(() => {
              const skip = backupSkip(b, providers, limits, now);
              return skip ? <span className="me-1 hidden min-w-0 shrink truncate text-note text-muted @[360px]:inline">{t(skip === 'limit' ? 'bots.backups.skip.limit' : 'bots.backups.skip.off')}</span> : null;
            })()}
            <Button size="icon-xs" variant="ghost" icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('bots.backups.moveUp')} title={t('bots.backups.moveUp')} />
            <Button size="icon-xs" variant="ghost" icon={ArrowDown} disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label={t('bots.backups.moveDown')} title={t('bots.backups.moveDown')} />
            <Button size="icon-xs" variant="ghost" icon={X} onClick={() => save(list.filter((_, j) => j !== i))} aria-label={t('bots.backups.remove')} title={t('bots.backups.remove')} />
          </div>
        ))}
        <button
          type="button"
          disabled={full || !suggested.length}
          onClick={() => save([...list, suggested[0]!])}
          className={cn('flex min-h-11 w-full items-center gap-2 py-1.5 text-start', inset, 'text-copy text-fg outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04] active:bg-fg/[.07]', 'disabled:pointer-events-none disabled:text-muted')}
        >
          <Icon icon={Plus} size={15} className="shrink-0 text-muted" />
          {full ? t('bots.backups.full', { count: BACKUP_MODELS_MAX }) : t('bots.backups.add')}
        </button>
      </SettingsCard>
    );
  }
  if (suggested.length) {
    return (
      <SettingsCard className="shrink-0">
        {heading(t('bots.backups.suggested'), <Button size="sm" variant="secondary" onClick={() => save(suggested)}>{t('bots.backups.useThese')}</Button>)}
        {suggested.map((b) => {
          const p = providers.find((x) => x.id === b.providerId);
          return (
            <div key={b.providerId} className={cn('flex min-h-11 items-center gap-2.5 py-1.5', inset)}>
              {p ? <AgentGlyph agent={p} size={15} /> : null}
              <span className="min-w-0 flex-1 truncate text-copy text-fg">{agentOf(b)}</span>
            </div>
          );
        })}
      </SettingsCard>
    );
  }
  return (
    <EmptyState
      title={t('bots.backups.nothing')}
      action={<Button size="sm" variant="secondary" onClick={() => ui.openSettings('providers')}>{t('settings.page.providers')}</Button>}
    />
  );
}
