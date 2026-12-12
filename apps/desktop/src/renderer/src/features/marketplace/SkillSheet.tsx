// A Marketplace skill before Add: what it does, who made it and its licence, and the bot it goes to (the one on
// screen to start; the bots that have it say Added). Add has the computer fetch it from its source (`skills.install`)
// into that bot's skills.
import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, BookOpen, Check, ChevronDown, ExternalLink } from '../../components/ui/icons';
import { BotAvatar, Button, Dialog, EmptyState, Icon, Menu, SettingsCard, Spinner } from '../../components/ui';
import { GatewayError, errorMessage, rpc } from '../../lib/gateway';
import { useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { pushToast, setState, upsertBy, useStore } from '../../lib/store';
import { refreshSkills, useSkillsIndex } from '../../lib/directory';
import { ROW_PICKER, Row } from '../bots/BotPanel';
import { skillKey } from '../skills/SkillsPanel';
import { botsWithSkill, skillSheetState } from './marketplaceStore';
import { Art, useSkillLook } from './CardArt';

/** a computer from before `skills.install` answers this */
export const tooOld = (e: unknown): boolean => (e instanceof GatewayError && e.code === 'unknown_method') || /unknown[_ ]method/i.test(e instanceof Error ? e.message : '');

export function SkillSheet({ slug, onClose }: { slug: string | null; onClose: () => void }) {
  const t = useT();
  const index = useSkillsIndex((s) => s.index);
  const failed = useSkillsIndex((s) => s.failed);
  const loading = useSkillsIndex((s) => s.loading);
  const read = useSkillsIndex((s) => s.read);
  const skill = useMemo(() => index?.skills.find((s) => s.slug === slug), [index, slug]);
  const state = skillSheetState(!!skill, { loading, failed, read });
  // a skill the kept list lacks: the list is read now, if nothing has asked yet
  useEffect(() => { if (slug && state === 'loading' && !loading) void refreshSkills(); }, [slug, state, loading]);
  const bots = useStore((s) => s.bots);
  const selected = useStore((s) => s.selectedBotId);
  const allSkills = useStore((s) => s.skills);
  const has = useMemo(() => new Set(slug ? botsWithSkill(allSkills, slug) : []), [allSkills, slug]);
  const [botId, setBotId] = useState<string>('');
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!slug) return;
    setAdding(false);
    setBotId(bots.some((b) => b.id === selected) ? selected! : bots[0]?.id ?? '');
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps
  const bot = bots.find((b) => b.id === botId);
  const added = !!bot && has.has(bot.id);

  const add = async () => {
    if (!skill || !bot || adding || added) return;
    setAdding(true);
    try {
      const k = await rpc('skills.install', { botId: bot.id, slug: skill.slug });
      setState((s) => ({ skills: upsertBy(s.skills, k, skillKey) }));
      pushToast({ title: t('marketplace.added', { name: bot.name }), level: 'success' });
      onClose();
    } catch (e) {
      pushToast(tooOld(e)
        ? { title: t('marketplace.update'), level: 'warning' }
        : { title: t('marketplace.addFailed', { name: skill.name }), body: errorMessage(e), level: 'error' });
    } finally {
      setAdding(false);
    }
  };

  let body;
  if (state === 'loading') {
    body = <div role="status" aria-label={t('ui.loading')} className="flex h-[220px] items-center justify-center"><Spinner size={18} className="text-muted" /></div>;
  } else if (state === 'failed') {
    body = <EmptyState icon={AlertCircle} title={t('marketplace.failed')} action={<Button size="sm" onClick={() => void refreshSkills()}>{t('workflows.tryAgain')}</Button>} className="h-full" />;
  } else if (!skill) {
    body = <EmptyState icon={AlertCircle} title={t('marketplace.notFound')} className="h-full" />;
  } else {
    body = (
      <div className="flex flex-col gap-3 pb-1">
        <div className="flex items-center gap-3.5 px-0.5 pt-1 pb-1">
          <SkillTile slug={skill.slug} color={skill.color} />
          <div className="min-w-0 flex-1">
            <div dir="auto" className="truncate text-title font-semibold tracking-ui text-fg">{skill.name}</div>
            {skill.author.name ? <div dir="auto" className="truncate text-ui text-muted">{t('bots.preview.by', { name: skill.author.name })}</div> : null}
          </div>
        </div>
        <div dir="auto" className="selectable flex flex-col gap-1.5 px-0.5 text-copy leading-normal">
          {skill.line ? <p className="text-fg">{skill.line}</p> : null}
          {skill.about.filter((p) => p !== skill.line).map((p, i) => <p key={i} className="text-muted">{p}</p>)}
        </div>
        <SettingsCard className="@container shrink-0">
          <Row label={t('marketplace.bot')}>
            {bots.length ? (
              <span className={ROW_PICKER}>
                <Menu
                  align="end"
                  items={bots.map((b) => ({
                    label: b.name,
                    leading: <BotAvatar bot={b} size={16} still />,
                    onSelect: () => setBotId(b.id),
                    ...(has.has(b.id) ? { hint: <span className="ms-4 shrink-0 text-note text-muted">{t('apps.row.added')}</span> } : {}),
                    ...(b.id === botId ? { checked: true } : {}),
                  }))}
                  trigger={(p) => (
                    <button {...p} type="button" className="ab-pill squircle flex h-7 min-w-0 items-center gap-1.5 rounded-full px-2 text-ui text-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)]">
                      {bot ? <BotAvatar bot={bot} size={18} still /> : null}
                      <span className="truncate">{bot?.name ?? ''}</span>
                      <Icon icon={ChevronDown} size={14} className="shrink-0 text-muted" />
                    </button>
                  )}
                />
              </span>
            ) : <span className="text-ui text-muted">{t('marketplace.noBots')}</span>}
          </Row>
          {skill.licence.name ? (
            <Row label={t('marketplace.licence')}>
              <span className="min-w-0 truncate text-ui text-muted">{skill.licence.name}</span>
            </Row>
          ) : null}
          <Row label={t('marketplace.source')}>
            <button type="button" onClick={() => void native().openExternal(`https://github.com/${skill.repo}/tree/${skill.commit}${skill.path ? `/${skill.path}` : ''}`)} className="flex min-w-0 items-center gap-1 text-ui text-muted outline-none hover:text-fg focus-visible:text-fg">
              <span className="truncate">{skill.repo}</span>
              <Icon icon={ExternalLink} size={13} className="shrink-0" />
            </button>
          </Row>
        </SettingsCard>
      </div>
    );
  }

  return (
    <Dialog
      open={!!slug}
      onClose={onClose}
      size="sm"
      className="w-[520px]"
      title={t('marketplace.skill')}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!skill || !bot || added} icon={added ? Check : undefined} loading={adding} onClick={() => void add()}>{added ? t('apps.row.added') : t('prefs.common.add')}</Button>
        </>
      )}
    >
      <div className="min-h-[220px]">{body}</div>
    </Dialog>
  );
}

/** the skill's gradient, with a book on it */
function SkillTile({ slug, color }: { slug: string; color: string }) {
  const { seed, look } = useSkillLook(slug, color);
  return <Art seed={seed} look={look} tile><Icon icon={BookOpen} size={24} className="mk-art-icon" /></Art>;
}
