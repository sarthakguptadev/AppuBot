import { useEffect, useMemo, useState } from 'react';
import type { Bot, Skill } from '@appubot/protocol';
import { BookOpen, ChevronRight, GraduationCap, Pencil, Sparkles } from '../../components/ui/icons';
import { Badge, Button, EmptyState, Icon, Skeleton, type BadgeTone } from '../../components/ui';
import { PanelPage } from '../../components/layout/PanelPage';
import { PanelCard, PanelScroll } from '../../components/layout/PanelRows';
import { call, confirm } from '../../lib/actions';
import { timeAgo } from '@appubot/chat-core';
import { useNow } from '../../lib/hooks';
import { getState, selectSelectedBot, selectSelectedThread, setState, ui, upsertBy, useStore } from '../../lib/store';
import { isLocalId } from '../../lib/outbox';
import { activeComputer } from '../../lib/gateway';
import { remember } from '../../lib/remembered';
import { t, useT } from '../../lib/i18n';
import { ChatMarkdown } from '../chat/Markdown';

export const skillKey = (k: Skill): string => `${k.botId ?? ''}/${k.name}`;

const SOURCE: Record<Skill['source'], { label: string; tone: BadgeTone }> = {
  taught: { label: 'skills.source.taught', tone: 'accent' },
  bundled: { label: 'skills.source.bundled', tone: 'indigo' },
  user: { label: 'skills.source.user', tone: 'neutral' },
};
/** a skill added from the Marketplace */
const MARKETPLACE = { label: 'marketplace.title', tone: 'success' } as const;

const sourceOf = (k: Skill): { label: string; tone: BadgeTone } => (k.marketplace && k.source === 'user' ? MARKETPLACE : SOURCE[k.source]);

/** "just now" / "5m ago" / "Mar 4" - timeAgo with a readable suffix. */
export function ago(ts: number | undefined, now = Date.now()): string {
  const s = timeAgo(ts, now);
  if (!s) return '';
  if (s === 'now') return t('routines.row.justNow');
  return /^\d+[mhd]$/.test(s) ? t('routines.row.ago', { time: s }) : s;
}

/** Replace a bot's skills in the store with a freshly listed set. */
export function mergeBotSkills(botId: string, list: Skill[]): void {
  setState((s) => {
    const listedKeys = new Set(list.map(skillKey));
    let next = s.skills.filter((k) => k.botId !== botId && !listedKeys.has(skillKey(k)));
    for (const k of list) next = upsertBy(next, k, skillKey);
    return { skills: next };
  });
}

/** Asks, then takes a bot's skill away. */
export function deleteSkill(botId: string, name: string, onGone?: () => void): void {
  confirm({
    title: t('routines.delete.title', { name }),
    body: t('skills.delete.body'),
    confirmLabel: t('skills.delete.confirm'),
    danger: true,
    onConfirm: async () => {
      const res = await call('skills.delete', { botId, name }, { errorTitle: t('skills.error.delete') });
      if (!res) return;
      setState((s) => ({ skills: s.skills.filter((k) => !(k.name === name && (k.botId ?? '') === botId)) }));
      onGone?.();
    },
  });
}

/** The side panel's Skills page: the bot's skills by name and what each does; a click opens one as a page to read. */
export function SkillsPanel() {
  const tr = useT();
  const bot = useStore(selectSelectedBot);
  const allSkills = useStore((s) => s.skills);
  /** the bot whose list was answered since the tab opened: until then an empty list is not news yet */
  const [answered, setAnswered] = useState<string | null>(null);
  /** the bot whose list the computer refused to read */
  const [failed, setFailed] = useState<string | null>(null);
  /** the skill whose page was opened last (kept while the page slides away), and whether it is open */
  const [opened, setOpened] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const botId = bot?.id;
  // the computer on screen's connection: right after switching computers it isn't up yet, so the list waits for it
  // (and comes again once it is) rather than failing
  const connected = useStore((s) => s.conn === 'connected');

  // read on this computer before: its list (kept with the computer's lists) shows at once, and an empty one says so
  // while the computer can't be asked (a cloud computer asleep)
  const readBefore = useStore((s) => !!botId && !!s.remembered[`loaded:skills:${botId}`]);
  const load = async (id: string) => {
    // a bot still being made has nothing to read yet: its list is read once the computer has it
    if (isLocalId(id)) return;
    const from = activeComputer();
    const list = await call('skills.list', { botId: id }, { errorTitle: tr('skills.error.load') });
    if (list) { mergeBotSkills(id, list); remember(`loaded:skills:${id}`, true, from); }
    // a read the connection cut off is asked again once it is back
    if (list || getState().conn === 'connected') { setAnswered(id); setFailed(list ? null : id); }
  };

  // no Refresh button (the owner's call, 2026-11-17: skills are taught or the bot is asked to save one): the list is
  // read when the tab opens, the connection comes up, the bot's turn ends (it may have saved one) and the window
  // comes back to the front
  const working = useStore((s) => { const t = selectSelectedThread(s); return !!t && t.botId === botId && t.status === 'running'; });
  useEffect(() => {
    if (botId && connected) void load(botId);
  }, [botId, connected, working]);
  useEffect(() => {
    if (!botId) return;
    const onFocus = () => { if (useStore.getState().conn === 'connected') void load(botId); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [botId]);

  const skills = useMemo(
    () =>
      allSkills
        .filter((k) => !k.botId || k.botId === botId)
        .sort((a, b) => (a.source === 'bundled' ? 1 : 0) - (b.source === 'bundled' ? 1 : 0) || b.updatedAt - a.updatedAt),
    [allSkills, botId],
  );

  const skill = skills.find((k) => skillKey(k) === opened);

  if (!bot) {
    return (
      <div className="flex h-full flex-col">
        <EmptyState icon={Sparkles} title={tr('routines.noBot')} body={tr('skills.noBot.body')} className="flex-1" />
      </div>
    );
  }
  return (
    <PanelScroll>
      {skills.length === 0 ? (
        answered !== bot.id && (connected || !readBefore) ? (
          <Skeleton />
        ) : failed === bot.id ? (
          <EmptyState
            icon={BookOpen} title={tr('skills.error.load')}
            action={<Button size="sm" variant="secondary" onClick={() => { setAnswered(null); void load(bot.id); }}>{tr('chat.failure.retry')}</Button>}
          />
        ) : (
          <EmptyState icon={BookOpen} title={tr('skills.empty')} body={tr('skills.empty.body', { name: bot.name })} />
        )
      ) : (
        <PanelCard list>
          <ul>
            {skills.map((k) => (
              <li key={skillKey(k)}>
                <button type="button" onClick={(e) => { e.currentTarget.focus(); setOpened(skillKey(k)); setReading(true); }} className="panel-item">
                  <Icon icon={k.source === 'taught' ? GraduationCap : BookOpen} size={18} className="shrink-0 text-fg-2" />
                  <span className="min-w-0 flex-1">
                    <span className="panel-item-title">{k.name}</span>
                    <span dir="auto" className="panel-item-sub line-clamp-2">{k.description || tr(sourceOf(k).label)}</span>
                  </span>
                  <Icon icon={ChevronRight} size={16} className="shrink-0 text-muted" data-rtl-mirror="" />
                </button>
              </li>
            ))}
          </ul>
        </PanelCard>
      )}
      <PanelPage open={reading && !!skill} title={skill?.name ?? ''} onBack={() => setReading(false)}>
        {skill ? <SkillPage key={skillKey(skill)} bot={bot} skill={skill} /> : null}
      </PanelPage>
    </PanelScroll>
  );
}

/** One skill to read: where it comes from, what it does, its steps and its file; one of the bot's own can be edited or deleted. */
function SkillPage({ bot, skill: k }: { bot: Bot; skill: Skill }) {
  const t = useT();
  const now = useNow(60_000);
  const botId = k.botId ?? bot.id;
  const [body, setBody] = useState(k.body);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // read when it opens, and again once it was changed here or by the bot
  useEffect(() => {
    let alive = true;
    setFailed(false);
    void call('skills.get', { botId, name: k.name }, { errorTitle: t('skills.error.loadOne') }).then((got) => {
      if (!alive) return;
      if (got) setBody(got.body ?? ''); else setFailed(true);
    });
    return () => { alive = false; };
  }, [botId, k.name, k.updatedAt, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const source = sourceOf(k);
  return (
    <PanelScroll>
      <div className="flex flex-wrap gap-1.5 px-1">
        <Badge tone={source.tone}>{t(source.label)}</Badge>
        <Badge>{t('skills.updated', { time: ago(k.updatedAt, now) })}</Badge>
      </div>
      {k.description ? <p dir="auto" className="px-1 text-copy text-fg-2 select-text">{k.description}</p> : null}
      {body === undefined
        ? failed ? <Button size="sm" variant="secondary" className="self-start" onClick={() => setAttempt((n) => n + 1)}>{t('chat.failure.retry')}</Button> : <Skeleton rows={[64, 82, 48, 70]} icon={false} />
        : body.trim() ? <ChatMarkdown text={body} className="panel-doc px-1" /> : <p className="px-1 text-ui text-muted">{t('skills.noContent')}</p>}
      {k.path ? <PanelCard className="px-3.5 py-2.5"><span dir="ltr" className="block font-mono text-note break-all text-muted select-text">{k.path}</span></PanelCard> : null}
      {k.source !== 'bundled' && k.botId ? (
        <div className="flex gap-2.5">
          <Button variant="danger" onClick={() => deleteSkill(botId, k.name)}>{t('common.delete')}</Button>
          <Button variant="secondary" icon={Pencil} className="flex-1" onClick={() => ui.openModal({ kind: 'skill', botId, name: k.name })}>{t('skills.edit')}</Button>
        </div>
      ) : null}
    </PanelScroll>
  );
}
