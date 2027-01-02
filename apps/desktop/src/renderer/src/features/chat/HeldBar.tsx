// A message on hold (`Thread.held`), docked on top of the composer as an approval is: its model hit its usage limit
// and the bot asks first. The person sends it to another model now (the bot's first backup that can answer is picked),
// or lets it wait for the reset; ticking the box lets the bot switch by itself from then on. Where AppuBot's free AI is
// used up for the day (`freeDay`), a plan is the way on, and another model only where one can answer.
import { useState } from 'react';
import { motion } from 'motion/react';
import { catalogModel, type BackupModel, type Bot, type Thread, type ThreadHold } from '@appubot/protocol';
import { agentDisplayName, backupsOf, holdPick, holdTime } from '@appubot/chat-core';
import { AlertCircle, Cloud } from '../../components/ui/icons';
import { Button, Checkbox, Icon, Spinner } from '../../components/ui';
import { errorMessage, rpc } from '../../lib/gateway';
import { useNow } from '../../lib/hooks';
import { ui, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { useCloudStart } from '../onboarding/cloudStart';
import { ModelPicker } from '../providers/ModelPicker';
import { modelWithNoPick, useNamedModel, usePickerAgents } from '../providers/pickerAgents';

/** a model's name from its agent's catalog, else the agent's (`Codex · Work`) */
export function useModelName(): (m: Pick<BackupModel, 'providerId' | 'modelId'>) => string {
  const catalogs = useStore((s) => s.catalogs);
  const providers = useStore((s) => s.providers);
  return (m) => {
    const catalog = catalogs[m.providerId];
    const named = (m.modelId ? catalogModel(catalog, m.modelId) : modelWithNoPick(m.providerId, catalog))?.name;
    if (named) return named;
    const p = providers.find((x) => x.id === m.providerId);
    return p ? agentDisplayName(p, providers) : m.providerId;
  };
}

export function HeldBar({ thread, held, bot }: { thread: Thread; held: ThreadHold; bot: Bot }) {
  const t = useT();
  const cloud = useCloudStart();
  const now = useNow();
  useNamedModel(held.providerId);
  const name = useModelName();
  const offers = usePickerAgents();
  const limits = useStore((s) => s.limits);
  const settings = useStore((s) => s.settings);
  const offered = holdPick(held, backupsOf(bot, settings), offers, limits, now);
  const [picked, setPicked] = useState<BackupModel | undefined>(undefined);
  const to = picked ?? offered;
  const others = !held.freeDay || !!to;
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const time = held.until && held.until > now ? holdTime(held.until, now) : undefined;
  // a message from a channel (Telegram, Slack…): what moves is the bot itself, for everyone writing to it there
  const fromChannel = useStore((s) => s.convo[thread.id]?.byId[held.messageId]?.via === 'channel');

  const answer = async (action: 'wait' | 'send') => {
    if (busy || (action === 'send' && !to)) return;
    setBusy(true);
    setError(null);
    try {
      await rpc('chat.hold', { threadId: thread.id, action, ...(action === 'send' ? { to: to!, remember } : {}) });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.section
      role="status"
      aria-label={t('chat.hold.status')}
      initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      className="chat-approval squircle mb-1 w-full rounded-t-card rounded-b-md border border-b-transparent border-[color:var(--ab-surface-border)] bg-[var(--ab-composer)] px-4 pt-3 pb-2.5"
    >
      <div className="flex min-w-0 items-center gap-2 text-ui">
        <Spinner size={14} className="shrink-0 text-muted" />
        <p className="min-w-0 flex-1 truncate font-medium text-fg">{held.freeDay ? t('chat.hold.freeDay') : t('chat.hold.title', { model: name(held) })}</p>
        <span className="ab-pill shrink-0 rounded-full bg-fg/[.06] px-2 py-0.5 text-note text-muted">
          {held.waiting ? (time ? t('chat.hold.waiting', { time }) : t('chat.hold.waitingLater')) : t('chat.hold.status')}
        </span>
      </div>
      <p className="mt-1 ps-[22px] text-note text-muted">{held.freeDay && time ? t('chat.hold.freeDayDetail', { time }) : fromChannel
          ? time ? t('chat.hold.detailChannel', { agent: bot.name, time }) : t('chat.hold.detailChannelLater', { agent: bot.name })
          : time ? t('chat.hold.detail', { time }) : t('chat.hold.detailLater')}</p>
      {error ? (
        <p role="alert" className="mt-2 flex items-start gap-1.5 ps-[22px] text-note text-danger">
          <Icon icon={AlertCircle} size={13} className="mt-px shrink-0" />
          <span className="selectable min-w-0 break-words">{t('chat.hold.failed', { error })}</span>
        </p>
      ) : null}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {others ? <ModelPicker
          context="bot"
          variant="chrome"
          side="top"
          align="start"
          className="min-w-0 [&>button]:text-ui [&_.truncate]:min-w-0 [&_.truncate]:shrink"
          label={t('chat.hold.to')}
          providerId={to?.providerId ?? held.providerId}
          modelId={to?.modelId ?? ''}
          effort={to?.effort ?? ''}
          onChange={(n) => setPicked({ providerId: n.providerId ?? to?.providerId ?? held.providerId, ...(n.modelId ? { modelId: n.modelId } : {}), ...(n.effort ? { effort: n.effort } : {}) })}
        /> : null}
        <span className="min-w-2 flex-1" />
        {cloud ? <Button size="sm" variant={to ? 'secondary' : 'primary'} icon={Cloud} disabled={busy} onClick={cloud}>{t('onboarding.first.cloud')}</Button> : null}
        {held.waiting ? null : <Button size="sm" variant="secondary" disabled={busy} onClick={() => void answer('wait')}>{t('chat.hold.wait')}</Button>}
        {/* nothing else here can answer: the cloud is the way on, until a model is picked */}
        {held.freeDay ? <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('billing.seePlans')}</Button> : null}
        {others && (to || !cloud) ? <Button size="sm" variant={held.freeDay ? 'secondary' : 'primary'} disabled={busy || !to} onClick={() => void answer('send')}>{to ? t('chat.hold.send', { model: name(to) }) : t('chat.hold.to')}</Button> : null}
      </div>
      {others ? <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-note text-muted">
        <Checkbox checked={remember} disabled={busy} size={15} onChange={(e) => setRemember(e.target.checked)} />
        {t('chat.hold.remember')}
      </label> : null}
    </motion.section>
  );
}
