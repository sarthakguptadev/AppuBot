import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { CloudAccountView, CloudInterval } from '@appubot/protocol';
import { computerDisplayName, computerSlot, peopleText } from '@appubot/chat-core';
import { X } from '../../components/ui/icons';
import { Button, Dialog, Icon, SaidHere, useModalPresence, useSpot } from '../../components/ui';
import { useNow } from '../../lib/hooks';
import { t as tr, useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { buyCloud, changePlan, previewPlanChange, useCloud } from '../cloud/cloudAccount';
import { PlanCards, usePlanChoice, type CurrentPlan } from '../cloud/Paywall';
import { PhonePlans } from './PhonePlans';
import { cloudPhase, extraComputers, hasPersonalPlan, ownComputerName, planMove, planMoveLabel, type PaywallCard } from '../cloud/cloudView';
import { useCloudRefresh } from '../cloud/useCloudRefresh';
import { SectionLoading, SettingsEmptyState } from '../settings/sections/shared';
import { changeWords, type Pending } from './Billing';
import { plansBought, plansFor, plansToBilling, type PlansShown } from './billingRoute';

/*
 * The Plans screen: choosing a plan takes the whole window (the window's own buttons stay usable), over Billing or
 * whatever is on screen, and closes (its ×, Esc) back to it. A title and one line, Monthly | Yearly, the plan cards
 * centred and the "more people" pill under them. Every way to buy or change a plan opens it (`ui.openPlans`); Billing,
 * a page of Settings, keeps the plans one has, payments and invoices, and `ui.openBilling` opens this instead when there
 * is nothing else in it (billingRoute.ts). In a phone's browser (`narrow`) it is the phone app's page: PhonePlans.tsx.
 */

/** The Plans screen, as the store asks for it (ModalHost); where Billing is what there is to see, Settings opens on it. */
export function PlansHost() {
  const plans = useStore((s) => s.plans);
  const onBilling = useStore((s) => s.settingsSection === 'billing');
  const view = useCloud((s) => s.view);
  const now = useNow();
  const away = !!plans && plansToBilling(view, plans, onBilling, now);
  const asked = plans && !away ? plansFor(view, plans, now) : null;
  // which opening it is, and whether that one showed plans to buy
  const opening = useRef<{ plans: typeof plans; buying: boolean }>({ plans: null, buying: false });
  if (opening.current.plans !== plans) opening.current = { plans, buying: false };
  if (asked?.kind === 'buy') opening.current.buying = true;
  const bought = plansBought(opening.current.buying, asked);
  const shown = bought ? null : asked;
  // the last plans shown stay while the screen fades out
  const last = useRef<PlansShown | null>(null);
  if (shown) last.current = shown;
  useEffect(() => { if (away) { ui.closePlans(); ui.openBilling(); } }, [away]);
  useEffect(() => { if (bought) ui.closePlans(); }, [bought]);
  return <PlansScreen shown={shown ?? last.current} open={!!shown} onClose={ui.closePlans} />;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The plans, full-window: fades and grows in, the same out; Reduce motion keeps only the fade (App's MotionConfig). */
export function PlansScreen({ shown, open, onClose }: { shown: PlansShown | null; open: boolean; onClose: () => void }) {
  const t = useT();
  const isTop = useModalPresence(open, onClose);
  const said = useSpot('layer');
  const narrow = useStore((s) => s.narrow);
  const root = useRef<HTMLDivElement>(null);
  const keys = useRef({ isTop, onClose });
  keys.current = { isTop, onClose };
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => { if (!root.current?.contains(document.activeElement)) root.current?.focus(); });
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !keys.current.isTop()) return;
      if (e.key === 'Escape') { e.preventDefault(); keys.current.onClose(); return; }
      // Tab stays on the screen: what's under it is covered
      const el = root.current;
      if (e.key !== 'Tab' || !el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => x.offsetParent !== null && x.tabIndex >= 0);
      if (!items.length) return;
      const first = items[0]!;
      const lastEl = items[items.length - 1]!;
      const inside = el.contains(document.activeElement) && document.activeElement !== el;
      if (e.shiftKey && (!inside || document.activeElement === first)) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && (!inside || document.activeElement === lastEl)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [open]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && shown ? (
        <motion.div
          key="plans"
          ref={root}
          {...said.here}
          role="dialog"
          aria-modal="true"
          aria-labelledby="plans-title"
          tabIndex={-1}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-content text-fg outline-none"
          initial={{ opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }}
          exit={{ opacity: 0, scale: 0.985, transition: { duration: 0.16, ease: [0.23, 1, 0.32, 1] } }}
        >
          {/* the window's own buttons stay clear: macOS's at the left, Windows' and Linux's at the right (--wco-right) */}
          {narrow ? (
            <div className="phone-plans-top flex shrink-0 items-center px-4">
              <button type="button" aria-label={t('common.close')} onClick={onClose} className="ab-press grid size-[46px] place-items-center rounded-full bg-surface text-fg shadow-raised outline-none focus-visible:bg-surface-3"><Icon icon={X} size={21} /></button>
            </div>
          ) : (
            <div className="drag relative h-14 shrink-0">
              <div className="absolute top-3 right-[calc(14px+var(--wco-right))]">
                <Button variant="ghost" size="icon" icon={X} className="no-drag" aria-label={t('common.close')} onClick={onClose} />
              </div>
            </div>
          )}
          <SaidHere spot={said} look="strip" />
          <PlansBody shown={shown} onDone={onClose} />
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function Heading({ title, line }: { title: string; line?: string }) {
  return (
    <div className="flex flex-col items-center text-center">
      <h1 id="plans-title" className="font-display text-display font-medium tracking-display text-balance text-fg [@media(max-height:720px)]:text-heading">{title}</h1>
      {line ? <p className="mt-2 max-w-[520px] text-copy text-balance text-muted">{line}</p> : null}
    </div>
  );
}

export function PlansBody({ shown, onDone }: { shown: PlansShown; onDone: () => void }) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  const narrow = useStore((s) => s.narrow);
  const ready = supported !== false && !!view && shown.kind !== 'loading';
  useCloudRefresh();
  let inner;
  if (supported === false) inner = <><Heading title={t('billing.choosePlan')} /><SettingsEmptyState className="mt-8">{t('billing.updateApp')}</SettingsEmptyState></>;
  else if (!view || shown.kind === 'loading') inner = <><Heading title={t('billing.choosePlan')} /><div className="mt-8"><SectionLoading /></div></>;
  else if (shown.kind === 'buy') inner = <BuyPlans view={view} />;
  else inner = <ChangePlans view={view} shown={shown} onDone={onDone} />;
  // (a team's plan is priced by its seats, which the phone's page has no place for: its cards)
  if (narrow && ready && shown.kind !== 'team') return inner;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 sm:px-10">
      {/* in the middle of a tall window, though never far down; at the top of one it just fits */}
      <div className="max-h-40 flex-1" />
      <div className="mx-auto flex w-full max-w-[1240px] shrink-0 flex-col gap-6 pb-5 [@media(max-height:720px)]:gap-4">{inner}</div>
      <div className="flex-1" />
    </div>
  );
}

/** A first plan: the trial on each card, its checkout in the browser (signing in first where needed). */
function BuyPlans({ view }: { view: CloudAccountView }) {
  const t = useT();
  const busy = useCloud((s) => s.busy);
  const choice = usePlanChoice();
  const [buying, setBuying] = useState<string | null>(null);
  const phase = cloudPhase(view);
  // a plan that ended starts again; else a first plan
  const again = view.signedIn && hasPersonalPlan(view) && !!view.account?.subscription;
  const narrow = useStore((s) => s.narrow);
  const buy = async (c: Pick<PaywallCard, 'id'>, interval: CloudInterval, members?: number) => {
    setBuying(c.id);
    await buyCloud(c.id, interval, choice.kind === 'work' ? members : undefined);
    setBuying(null);
  };
  if (narrow) return <PhonePlans view={view} choice={choice} soldOut={phase === 'sold-out'} loading={!!buying && !!busy.checkout} onPick={(p, i) => void buy(p, i)} />;
  return (
    <>
      <Heading title={again ? t('billing.startAgain') : t('billing.choosePlan')} line={t('billing.ownComputer.desc')} />
      {view.catalog ? (
        <PlanCards view={view} choice={choice} layout="row" centered fit mode="buy" soldOut={phase === 'sold-out'} loadingId={busy.checkout ? buying : null} onPick={(c, i, m) => void buy(c, i, m)} />
      ) : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>}
    </>
  );
}

/** A plan to change (the person's own, one more computer's, a team's): the current one marked; a pick previews the change, then makes it. */
function ChangePlans({ view, shown, onDone }: { view: CloudAccountView; shown: Exclude<PlansShown, { kind: 'buy' | 'loading' }>; onDone: () => void }) {
  const t = useT();
  const now = useNow();
  const narrow = useStore((s) => s.narrow);
  const busy = useCloud((s) => s.busy);
  const sub = view.account?.subscription;
  const entry = shown.kind === 'team' ? (view.teams ?? []).find((x) => x.team.id === shown.team) : undefined;
  const seats = entry?.team.seats ?? entry?.team.used;
  const extra = shown.kind === 'computer' ? extraComputers(view).find((x) => x.id === shown.id) : undefined;
  const personal = shown.kind === 'own' || shown.kind === 'computer';
  const current: CurrentPlan | undefined = shown.kind === 'own' && sub ? { plan: sub.plan, interval: sub.interval }
    : extra?.subscription ? { plan: extra.subscription.plan, interval: extra.subscription.interval }
    : entry?.team.plan ? { plan: entry.team.plan, interval: entry.team.interval ?? 'monthly', ...(seats ? { seats } : {}) } : undefined;
  const choice = usePlanChoice({ kind: personal ? 'personal' : 'work', ...(current ? { interval: current.interval } : {}), ...(seats ? { members: seats } : {}) });
  const [asking, setAsking] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const title = shown.kind === 'own' ? t('billing.chooser.own') : extra ? t('billing.chooser.team', { team: extra.name }) : entry ? t('billing.chooser.team', { team: entry.team.name }) : t('billing.chooser.theTeam');
  const line = shown.kind === 'own' ? ownComputerName(view) : extra ? extra.name : entry ? computerDisplayName({ team: entry.team.name }) : undefined;
  const used = entry?.team.used ?? 0;
  const blocked = entry && choice.members < used ? t('billing.chooser.blocked', { people: peopleText(used), team: entry.team.name }) : undefined;

  const pick = async (c: Pick<PaywallCard, 'id' | 'name'>, interval: CloudInterval, members: number) => {
    if (!current) { setAsking(c.id); await buyCloud(c.id, interval, members); setAsking(null); return; }
    const team = entry?.team.id;
    // whose plan changes: a team's, one more computer's of the person's own (its slot), or their first's
    const on = team ?? (extra ? computerSlot(extra.id) : undefined);
    const order = (team ? view.catalog?.work?.plans : view.catalog?.plans)?.map((p) => p.id) ?? [];
    const move = planMove(order, current, { plan: c.id, interval, ...(team ? { seats: members } : {}) });
    setAsking(c.id);
    const preview = await previewPlanChange(c.id, interval, on, team ? members : undefined);
    setAsking(null);
    if (!preview) return;
    const label = move === 'seats' ? t('billing.changeTo', { people: peopleText(members) }) : planMoveLabel(move, c.name, interval);
    setPending({ title: t('billing.confirmTitle', { action: label }), confirm: label, preview, run: () => changePlan(c.id, interval, on, team ? members : undefined) });
  };
  // a plan change on its way: the dialog stays until it answers, and it is sent once
  const changing = Object.keys(busy).some((k) => k.startsWith('changePlan'));
  const confirm = async () => {
    if (!pending || changing) return;
    if (await pending.run()) { setPending(null); onDone(); }
  };

  return (
    <>
      {narrow && personal ? <PhonePlans view={view} choice={choice} current={current} title={line ?? title} loading={!!asking} onPick={(p, i) => void pick(p, i, choice.members)} /> : <>
      <Heading title={title} {...(line ? { line } : {})} />
      {view.catalog ? (
        <PlanCards
          view={view}
          choice={choice}
          layout={narrow ? 'site' : 'row'}
          centered
          fit={!narrow}
          mode={personal ? 'personal' : shown.kind === 'team' ? 'team' : 'buy'}
          current={current}
          blocked={blocked}
          loadingId={asking}
          onPick={(c, i, m) => void pick(c, i, m)}
        />
      ) : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>}
      </>}
      <Dialog
        open={!!pending}
        onClose={() => { if (!changing) setPending(null); }}
        size="md"
        title={pending?.title ?? ''}
        description={pending ? changeWords(pending.preview, now) : ''}
        footer={(
          <>
            <Button variant="ghost" disabled={changing} onClick={() => setPending(null)}>{tr('common.cancel')}</Button>
            <Button variant="primary" loading={changing} onClick={() => void confirm()}>{pending?.confirm ?? tr('billing.confirm')}</Button>
          </>
        )}
      />
    </>
  );
}
