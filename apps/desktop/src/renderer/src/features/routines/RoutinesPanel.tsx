import { useEffect, useMemo, useState } from 'react';
import type { Routine } from '@appubot/protocol';
import { ArrowUpRight, CalendarClock, Clock, MoreHorizontal, Pencil, Play, Plus, Trash2 } from '../../components/ui/icons';
import { Badge, Button, EmptyState, Icon, Menu, Skeleton, Switch, cn } from '../../components/ui';
import { PanelCard, PanelScroll } from '../../components/layout/PanelRows';
import { call, confirm, openThread } from '../../lib/actions';
import { optimisticCall } from '../../lib/optimistic';
import { routineScheduleText, timeAgo, timeUntil } from '@appubot/chat-core';
import { useNow } from '../../lib/hooks';
import { byId, getState, selectSelectedBot, setState, ui, upsertBy, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { activeComputer } from '../../lib/gateway';
import { remember } from '../../lib/remembered';
import { t, useT } from '../../lib/i18n';

export async function runRoutineNow(r: Routine): Promise<void> {
  const thread = await call('routines.runNow', { id: r.id }, { errorTitle: t('routines.error.run') });
  if (!thread) return;
  setState((s) => ({ threads: upsertBy(s.threads, thread, byId) }));
  pushDone({ title: t('routines.running', { name: r.name }), level: 'info', threadId: thread.id });
  await openThread(thread.id);
}

function RoutineRow({ r, now }: { r: Routine; now: number }) {
  const t = useT();
  const toggle = (enabled: boolean) => {
    void optimisticCall('routines.update', { id: r.id, patch: { enabled } }, [{ kind: 'patch', coll: 'routines', id: r.id, fields: { enabled } }], {
      errorTitle: t('routines.error.update'), answered: (x) => ({ coll: 'routines', entity: x }),
    });
  };

  const remove = () =>
    confirm({
      title: t('routines.delete.title', { name: r.name }),
      body: t('routines.delete.body'),
      confirmLabel: t('routines.delete.confirm'),
      danger: true,
      onConfirm: () => {
        void optimisticCall('routines.delete', { id: r.id }, [{ kind: 'remove', coll: 'routines', id: r.id }], { errorTitle: t('routines.error.delete') });
      },
    });

  const last = timeAgo(r.lastRunAt, now);
  const lastLabel = last ? (last === 'now' ? t('routines.row.justNow') : /^\d+[mhd]$/.test(last) ? t('routines.row.ago', { time: last }) : last) : '';

  const edit = () => ui.openModal({ kind: 'routine', routineId: r.id });

  return (
    <div className="panel-item relative flex-col items-stretch! gap-2! py-3!">
      {/* the whole row opens its editor; its switch and buttons lie over that */}
      <button type="button" aria-label={r.name} onClick={edit} className="absolute inset-0 rounded-[12px] outline-none" />
      <div className="pointer-events-none flex items-center gap-3">
        <span className={cn('min-w-0 flex-1', !r.enabled && 'opacity-60')}>
          <span className="panel-item-title font-medium">{r.name}</span>
          <span className="panel-item-sub block truncate">{routineScheduleText(r)}</span>
        </span>
        <span className="pointer-events-auto flex shrink-0 items-center gap-1">
          <Switch checked={r.enabled} onChange={(v) => toggle(v)} label={r.enabled ? t('routines.row.pause', { name: r.name }) : t('routines.row.resume', { name: r.name })} />
          <Menu
            align="end"
            trigger={(p) => (
              <Button
                variant="ghost" size="icon-xs" icon={MoreHorizontal} aria-label={t('routines.row.options', { name: r.name })} aria-haspopup="menu"
                aria-expanded={p['aria-expanded']} onClick={p.onClick}
              />
            )}
            items={[
              { label: t('routines.row.edit'), icon: Pencil, onSelect: edit },
              'separator',
              { label: t('common.delete'), icon: Trash2, danger: true, onSelect: remove },
            ]}
          />
        </span>
      </div>
      <p dir="auto" className={cn('pointer-events-none line-clamp-2 text-ui leading-snug text-fg-2', !r.enabled && 'opacity-60')}>{r.prompt}</p>
      <div className="pointer-events-none flex flex-wrap items-center gap-1.5 *:pointer-events-auto">
        {r.enabled
          ? r.nextRunAt ? <Badge><Icon icon={Clock} size={12} />{t('routines.row.next', { time: timeUntil(r.nextRunAt, now) })}</Badge> : null
          : <Badge>{t('routines.row.off')}</Badge>}
        {last ? r.lastThreadId ? (
          <button type="button" onClick={() => void openThread(r.lastThreadId!)} className="ab-pill inline-flex rounded-[6px] outline-none hover:brightness-110 focus-visible:brightness-110">
            <Badge tone="indigo">{t('routines.row.last', { time: lastLabel })}<Icon icon={ArrowUpRight} size={12} data-rtl-mirror="" /></Badge>
          </button>
        ) : <Badge>{t('routines.row.last', { time: lastLabel })}</Badge> : null}
        <span className="flex-1" />
        <Button variant="secondary" size="xs" icon={Play} onClick={() => void runRoutineNow(r)}>{t('routines.row.runNow')}</Button>
      </div>
    </div>
  );
}

/** The side panel's Routines page: New routine, then each of the bot's with its switch, its prompt, its runs and Run now. */
export function RoutinesPanel() {
  const t = useT();
  const bot = useStore(selectSelectedBot);
  const all = useStore((s) => s.routines);
  /** the list was answered since the tab opened (until then an empty one is not news yet), or the computer refused it */
  const [answered, setAnswered] = useState<'no' | 'yes' | 'failed'>('no');
  /** Try again after a failed read */
  const [attempt, setAttempt] = useState(0);
  const now = useNow(30_000);
  // read on this computer before: the kept list shows at once, and an empty one says so while the computer can't be
  // asked (a cloud computer asleep)
  const readBefore = useStore((s) => !!s.remembered['loaded:routines']);
  // the computer on screen's connection: the list is read once it is up (again after it comes back)
  const connected = useStore((s) => s.conn === 'connected');

  useEffect(() => {
    if (!connected) return;
    let alive = true;
    const from = activeComputer();
    void call('routines.list', {}, { errorTitle: t('routines.error.load') }).then((list) => {
      if (!alive) return;
      if (list) { setState({ routines: list }); remember('loaded:routines', true, from); }
      // a read the connection cut off is asked again once it is back
      if (list || getState().conn === 'connected') setAnswered(list ? 'yes' : 'failed');
    });
    return () => { alive = false; };
  }, [connected, attempt]);
  const retry = () => { setAnswered('no'); setAttempt((n) => n + 1); };

  const routines = useMemo(
    () => all.filter((r) => r.botId === bot?.id).sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity)),
    [all, bot?.id],
  );

  if (!bot) {
    return (
      <div className="flex h-full flex-col">
        <EmptyState icon={CalendarClock} title={t('routines.noBot')} body={t('routines.noBot.body')} className="flex-1" />
      </div>
    );
  }

  return (
    <PanelScroll>
      <Button variant="secondary" icon={Plus} className="w-full shrink-0" onClick={() => ui.openModal({ kind: 'routine' })}>{t('routines.new')}</Button>
      {routines.length ? (
        <PanelCard list>
          <ul>{routines.map((r) => <li key={r.id}><RoutineRow r={r} now={now} /></li>)}</ul>
        </PanelCard>
      ) : answered === 'no' && (connected || !readBefore) ? (
        <Skeleton />
      ) : answered === 'failed' ? (
        <EmptyState
          icon={CalendarClock} title={t('routines.error.load')}
          action={<Button size="sm" variant="secondary" onClick={retry}>{t('chat.failure.retry')}</Button>}
        />
      ) : (
        <EmptyState icon={CalendarClock} title={t('routines.empty')} body={t('routines.empty.body', { name: bot.name })} />
      )}
    </PanelScroll>
  );
}
