import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CloudAccountView, CloudInterval, CloudPlanChangePreview, CloudPlanId, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import { CLOUD_ENDED_KEEP_DAYS, CLOUD_KEEP_DAYS, cloudText, computerSlot, ownServers, serverPlaces, keepDaysText, intervalLabel, peopleText, priceText, shortDate, computerDisplayName, trialPriceOf } from '@appubot/chat-core';
import { ChevronRight, CreditCard, ExternalLink, FileText, MoreHorizontal, Plus, Trash2, Users, X } from '../../components/ui/icons';
import { Badge, Button, Dialog, Icon, Menu, SETTINGS_SECTION_TITLE, SettingsCard, type MenuItem } from '../../components/ui';
import { useNow } from '../../lib/hooks';
import { machineParams, t, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import { getState, ui } from '../../lib/store';
import { buyCloud, busyKey, cancelPlanChange, changePlan, openBilling, previewPlanChange, useCloud } from '../cloud/cloudAccount';
import { CloudSignIn } from '../cloud/CloudSignIn';
import { addComputer } from '../cloud/computers';
import { InviteCard, SeatsDialog } from '../cloud/CloudTeams';
import { PlanCards, usePlanChoice, type CurrentPlan } from '../cloud/Paywall';
import { Band, CloudTile, LinkRow, MacTile, PlanCardBox, QuietLink, RowIcon, ServerTile, TeamTile, type Fact } from '../cloud/PlanParts';
import { RemoveServerDialog } from '../cloud/RemoveServer';
import {
  cloudPhase, computerAsView, creditFact, extraComputers, hasPersonalPlan, mayAddComputer, ownComputerName, perText, phaseWords, planCard, planMove, planMoveLabel, planName, planStatus, seatsBreakdown, seatsFree,
  teamAsView, teamCard, yearlySaving, type CloudPhase, type PaywallCard,
} from '../cloud/cloudView';
import { exportOnlyText, teamComputerLong, yourComputerCap } from '../cloud/names';
import { useCloudRefresh } from '../cloud/useCloudRefresh';
import { BILLING_PLAN_TITLE, BILLING_PLANS_TITLE, BILLING_TEAMS_TITLE, planCardTarget, settingAnchorId } from '../settings/nav';
import { SectionLoading, SettingsEmptyState } from '../settings/sections/shared';

/*
 * Billing, a popup of its own (`ui.openBilling`; Settings' Billing row, the rail's +, the promo card, Upgrade plan and the
 * command palette all open it), with the site's plan cards laid out as /pricing lays them out:
 *  - invites waiting for this person on top, each a card with Decline / Join;
 *  - Your plan(s): a card per computer: the person's own ("Sarthak’s Cloud Computer"), each more of their own where the account lists them (its own
 *    plan, billing and Claude allowance; Add a computer beside the title while one more may be added) and each team's with a cloud tile (a team's in its colour), or Free
 *    on this Mac. A card has a status badge, one action (Change plan) and a ⋯ menu, a coloured band when something
 *    needs the person (a failed payment: Update card; ending: Keep my plan; a downgrade waiting: Keep <plan>), and a
 *    strip of facts: price (a team's as base + extra seats), next charge, seats with a meter, the launch bonus with one;
 *  - on a plan of their own that can change, its plan cards are open under the list, the current one marked; a team's
 *    Change plan puts that team's cards there instead; picking one previews the change, then makes it;
 *  - no plan of their own: the plan cards (a team member gets one quiet row that opens them); on Free (no team) the
 *    plan cards come first and "Your plan · Free" under them;
 *  - Payments: payment method and invoices, both on Dodo's secure page; Teams: Start a team (Start another team once on one: a person may run several). Cancel plan lives in each plan card's ⋯ menu.
 */

/** which plan's cards are open under the list: the person's own, one more computer's of theirs (its id), a team's (its id), or a new team's */
type Chooser = { kind: 'own' } | { kind: 'computer'; id: string } | { kind: 'team'; team: string } | { kind: 'new-team' } | null;

/** what a plan change will do, asked before it's made */
interface Pending { title: string; confirm: string; preview: CloudPlanChangePreview; run: () => Promise<unknown> }

const scrollTo = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));

function Section({ id, title, action, children }: { id?: string; /** none for the plan cards leading the popup */ title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id ?? settingAnchorId(title ?? '')} className="flex scroll-mt-4 flex-col gap-3">
      {title ? (
        <div className="flex min-h-7 items-center justify-between gap-4">
          <h2 className={SETTINGS_SECTION_TITLE}>{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function MoreMenu({ items, label }: { items: (MenuItem | 'separator')[]; label: string }) {
  if (!items.length) return null;
  return <Menu align="end" items={items} trigger={(p) => <Button {...p} size="icon-sm" variant="ghost" icon={MoreHorizontal} aria-label={label} />} />;
}

/** The band, the badge and the second fact for a computer's phase (the person's own or a team's). */
function phaseParts(phase: CloudPhase, opts: { plan: string; periodEnd?: number; /** on its trial until then */ trialEndsAt?: number; /** what the trial's days cost ("$1"), absent while they are free */ trialPrice?: string; pastDueEndsAt?: number; exportUntil?: number; team?: string; /** one more computer of the person's own: its slot (its billing page, the person's own words) */ slot?: string; scheduled?: string[]; onKeep?: () => void; keepLoading?: boolean; portalLoading: boolean }, now: number) {
  const own = opts.team ? 'team' : 'own';
  const fix = (label: string) => <Button size="xs" variant="primary" loading={opts.portalLoading} onClick={() => void openBilling(opts.team ?? opts.slot)}>{label}</Button>;
  let band: ReactNode = null;
  let fact: Fact | null = null;
  switch (phase) {
    case 'past-due':
      band = <Band tone="danger" action={fix(t('billing.updateCard'))}>{opts.pastDueEndsAt ? t(`billing.pastDue.${own}.by`, { date: shortDate(opts.pastDueEndsAt, now) }) : t(`billing.pastDue.${own}`)}</Band>;
      fact = { label: t('billing.fact.payment'), value: t('billing.fact.paymentFailed'), tone: 'danger', sub: opts.pastDueEndsAt ? t('billing.fact.pausesOn', { date: shortDate(opts.pastDueEndsAt, now) }) : t('billing.fact.retrying') };
      break;
    case 'on-hold':
      band = <Band tone="danger" action={fix(t('billing.updateCard'))}>{opts.exportUntil ? t(`billing.onHold.${own}.until`, { date: shortDate(opts.exportUntil, now) }) : t(`billing.onHold.${own}.for`, { days: keepDaysText(CLOUD_KEEP_DAYS) })}</Band>;
      fact = { label: t('billing.fact.payment'), value: t('billing.fact.onHold'), tone: 'danger', sub: t('billing.fact.onHoldSub') };
      break;
    case 'ending':
      band = <Band tone="warning" action={fix(t('billing.keepMyPlan'))}>{opts.periodEnd ? t(`billing.ending.${own}`, { plan: opts.plan, date: shortDate(opts.periodEnd, now), days: keepDaysText(CLOUD_ENDED_KEEP_DAYS) }) : t(`billing.ending.${own}.renewal`, { plan: opts.plan, days: keepDaysText(CLOUD_ENDED_KEEP_DAYS) })}</Band>;
      fact = { label: t('billing.fact.endsOn'), value: opts.periodEnd ? shortDate(opts.periodEnd, now) : t('billing.fact.atRenewal'), tone: 'warning', sub: t('billing.fact.noMoreCharges') };
      break;
    case 'export-only': case 'suspended':
      band = <Band tone="neutral">{phase === 'export-only' ? exportOnlyText(opts.plan, opts.exportUntil, now) : phaseWords(phase).line}</Band>;
      break;
    default:
      if (opts.scheduled?.length) {
        band = <Band tone="neutral" action={opts.onKeep ? <Button size="xs" variant="outline" loading={opts.keepLoading} onClick={opts.onKeep}>{t('billing.keepPlan', { plan: opts.plan })}</Button> : undefined}>{opts.scheduled.join('. ')}.</Band>;
      }
      // on its trial: the plan's first charge the day it ends (a priced trial's days are paid already)
      fact = opts.trialEndsAt ? { label: t('billing.fact.firstCharge'), value: shortDate(opts.trialEndsAt, now), sub: opts.trialPrice ? t('billing.fact.firstCharge.paid') : t('billing.fact.firstCharge.free') }
        : opts.periodEnd ? { label: t('billing.fact.nextCharge'), value: shortDate(opts.periodEnd, now), sub: t('billing.fact.renews') } : null;
  }
  return { band, fact };
}

function OwnPlanCard({ view, phase, onChange, onYearly }: { view: CloudAccountView; phase: CloudPhase; onChange: () => void; onYearly: () => void }) {
  const t = useT();
  const now = useNow();
  const busy = useCloud((s) => s.busy);
  const card = planCard(view, phase, now);
  const sub = view.account?.subscription;
  if (!card || !sub) return null;
  const name = view.computer?.plan?.name ?? planName(view, sub.plan);
  const ended = phase === 'export-only' || phase === 'suspended';
  const price = view.computer?.plan?.price;
  const save = sub.interval === 'monthly' && phase !== 'ending' && !card.attention ? yearlySaving(view, sub.plan) : '';
  const trialPrice = trialPriceOf(view.catalog);
  const status = planStatus(phase, !!sub.trialEndsAt, trialPrice);
  const credit = view.computer?.credit;
  const { band, fact } = phaseParts(phase, {
    plan: name, periodEnd: sub.periodEnd, ...(sub.trialEndsAt ? { trialEndsAt: sub.trialEndsAt } : {}), ...(trialPrice ? { trialPrice } : {}), ...(sub.pastDueEndsAt ? { pastDueEndsAt: sub.pastDueEndsAt } : {}), ...(view.account?.exportUntil ? { exportUntil: view.account.exportUntil } : {}),
    scheduled: card.scheduled ? [card.scheduled] : [], onKeep: () => void cancelPlanChange(), keepLoading: !!busy.cancelPlanChange, portalLoading: !!busy.portal,
  }, now);
  const facts: Fact[] = ended ? [] : [
    { label: t('billing.fact.price'), value: price ? perText(price) : card.price || name, sub: sub.interval === 'yearly' ? t('billing.fact.billedYearly') : <>{t('billing.fact.billedMonthly')}{save ? <> · <QuietLink onClick={onYearly}>{t('billing.fact.saveYearly', { amount: save })}</QuietLink></> : null}</> },
    ...(fact ? [fact] : []),
    ...(credit ? [(() => { const c = creditFact(credit, now); return { label: t('billing.fact.launchBonus'), value: c.value, meter: c.fraction, accent: true, sub: c.sub } satisfies Fact; })()] : []),
  ];
  const menu: (MenuItem | 'separator')[] = ended ? [] : [
    { label: t('billing.manage'), icon: ExternalLink, onSelect: () => void openBilling() },
    ...(save ? [{ label: t('billing.switchYearlySave', { amount: save }), onSelect: onYearly }] : []),
    ...(phase !== 'ending' ? ['separator' as const, { label: t('billing.cancelPlan'), danger: true, onSelect: () => void openBilling() }] : []),
  ];
  return (
    <PlanCardBox
      id={planCardTarget()}
      band={band}
      tile={<CloudTile size={44} />}
      title={ownComputerName(view)}
      badges={<>
        <Badge>{name}</Badge>
        {sub.interval === 'yearly' ? <Badge tone="accent">{intervalLabel(sub.interval)}</Badge> : null}
        <Badge tone={status.tone} dot>{status.label}</Badge>
      </>}
      line={[yourComputerCap(), card.shape].filter(Boolean).join(' · ')}
      actions={ended ? null : (
        <>
          {card.attention || phase === 'ending' ? null : <Button size="sm" variant="outline" onClick={onChange}>{t('billing.changePlan')}</Button>}
          <MoreMenu items={menu} label={t('billing.moreOwn')} />
        </>
      )}
      facts={facts}
    />
  );
}

/**
 * One more computer of the person's own (the account lists them where it sells them): its own plan, state, price, next
 * charge and Claude allowance, and its own billing page, as the first one's card has them. It never has a trial.
 */
function ExtraPlanCard({ view, entry, onChange, onYearly }: { view: CloudAccountView; entry: CloudWorkspaceView; onChange: () => void; onYearly: () => void }) {
  const t = useT();
  const now = useNow();
  const busy = useCloud((s) => s.busy);
  const slot = computerSlot(entry.id);
  const cv = computerAsView(view, entry);
  const phase = cloudPhase(cv);
  const card = planCard(cv, phase, now);
  const sub = entry.subscription;
  if (!card || !sub) return null;
  const name = entry.computer?.plan?.name ?? planName(view, sub.plan);
  const ended = phase === 'export-only' || phase === 'suspended';
  const price = entry.computer?.plan?.price;
  const save = sub.interval === 'monthly' && phase !== 'ending' && !card.attention ? yearlySaving(view, sub.plan) : '';
  const status = planStatus(phase);
  const credit = entry.computer?.credit;
  const { band, fact } = phaseParts(phase, {
    plan: name, slot, periodEnd: sub.periodEnd, ...(sub.pastDueEndsAt ? { pastDueEndsAt: sub.pastDueEndsAt } : {}), ...(entry.computer?.exportUntil ? { exportUntil: entry.computer.exportUntil } : {}),
    scheduled: card.scheduled ? [card.scheduled] : [], onKeep: () => void cancelPlanChange(slot), keepLoading: !!busy[busyKey('cancelPlanChange', slot)], portalLoading: !!busy[busyKey('portal', slot)],
  }, now);
  const facts: Fact[] = ended ? [] : [
    { label: t('billing.fact.price'), value: price ? perText(price) : card.price || name, sub: sub.interval === 'yearly' ? t('billing.fact.billedYearly') : <>{t('billing.fact.billedMonthly')}{save ? <> · <QuietLink onClick={onYearly}>{t('billing.fact.saveYearly', { amount: save })}</QuietLink></> : null}</> },
    ...(fact ? [fact] : []),
    ...(credit ? [(() => { const c = creditFact(credit, now); return { label: t('billing.fact.launchBonus'), value: c.value, meter: c.fraction, accent: true, sub: c.sub } satisfies Fact; })()] : []),
  ];
  const menu: (MenuItem | 'separator')[] = ended ? [] : [
    { label: t('billing.manage'), icon: ExternalLink, onSelect: () => void openBilling(slot) },
    ...(save ? [{ label: t('billing.switchYearlySave', { amount: save }), onSelect: onYearly }] : []),
    ...(phase !== 'ending' ? ['separator' as const, { label: t('billing.cancelPlan'), danger: true, onSelect: () => void openBilling(slot) }] : []),
  ];
  return (
    <PlanCardBox
      id={planCardTarget(slot)}
      band={band}
      tile={<CloudTile team={entry.name} size={44} />}
      title={entry.name}
      badges={<>
        <Badge>{name}</Badge>
        {sub.interval === 'yearly' ? <Badge tone="accent">{intervalLabel(sub.interval)}</Badge> : null}
        <Badge tone={status.tone} dot>{status.label}</Badge>
      </>}
      line={[yourComputerCap(), card.shape].filter(Boolean).join(' · ')}
      actions={ended ? null : (
        <>
          {card.attention || phase === 'ending' ? null : <Button size="sm" variant="outline" onClick={onChange}>{t('billing.changePlan')}</Button>}
          <MoreMenu items={menu} label={t('billing.moreFor', { name: entry.name })} />
        </>
      )}
      facts={facts}
    />
  );
}

function FreePlanCard() {
  const t = useT();
  return (
    <PlanCardBox
      tile={<MacTile size={44} />}
      title={t('billing.free')}
      badges={<Badge>{t('billing.free.badge', machineParams())}</Badge>}
      line={t('billing.free.line', machineParams())}
    />
  );
}

function TeamPlanCard({ view, entry, onChange, onSeats }: { view: CloudAccountView; entry: CloudTeamView; onChange: () => void; onSeats: () => void }) {
  const t = useT();
  const now = useNow();
  const busy = useCloud((s) => s.busy);
  const team = entry.team;
  const card = teamCard(view, entry, now);
  const plan = team.plan ? planName(view, team.plan) : '';
  if (!team.canManage) {
    return (
      <PlanCardBox
        id={planCardTarget(team.id)}
        tile={<CloudTile team={team.name} size={44} />}
        title={computerDisplayName({ team: team.name })}
        badges={plan ? <Badge>{plan}</Badge> : null}
        line={t('billing.team.memberLine', { people: peopleText(team.members) })}
        actions={<Button size="sm" variant="ghost" onClick={() => ui.openSettings('team')}>{t('billing.team.open')}<Icon icon={ChevronRight} size={12} className="text-muted" /></Button>}
      />
    );
  }
  const tv = teamAsView(view, entry);
  const phase = cloudPhase(tv);
  const sub = team.subscription;
  const trialPrice = trialPriceOf(view.catalog);
  const status = planStatus(phase, !!sub?.trialEndsAt, trialPrice);
  const free = seatsFree(team);
  const work = team.plan ? view.catalog?.work?.plans.find((p) => p.id === team.plan) : undefined;
  const credit = entry.computer?.credit;
  const { band, fact } = phaseParts(phase, {
    plan: plan || t('billing.teamPlan'), team: team.id, ...(sub ? { periodEnd: sub.periodEnd } : {}), ...(sub?.trialEndsAt ? { trialEndsAt: sub.trialEndsAt } : {}), ...(trialPrice ? { trialPrice } : {}), ...(sub?.pastDueEndsAt ? { pastDueEndsAt: sub.pastDueEndsAt } : {}),
    scheduled: card.scheduled, onKeep: () => void cancelPlanChange(team.id), keepLoading: !!busy[busyKey('cancelPlanChange', team.id)], portalLoading: !!busy[busyKey('portal', team.id)],
  }, now);
  const price = card.price.replace(/ a (month|year)$/, ' / $1');
  const facts: Fact[] = team.plan ? [
    { label: t('billing.fact.price'), value: price || plan, sub: seatsBreakdown(view, team) || (work ? '' : undefined) },
    ...(team.seats ? [{
      label: t('billing.fact.seats'), value: t('billing.fact.seatsUsed', { used: team.used, seats: team.seats }), meter: team.used / team.seats,
      sub: <><QuietLink onClick={onSeats}>{t('billing.changeSeats')}</QuietLink>{free ? ` · ${t('billing.seatsOpen', { count: free })}` : ''}</>,
    } satisfies Fact] : []),
    ...(fact ? [fact] : []),
    ...(credit ? [(() => { const c = creditFact(credit, now); return { label: t('billing.fact.launchBonus'), value: c.value, meter: c.fraction, accent: true, sub: c.sub } satisfies Fact; })()] : []),
  ] : [];
  const menu: (MenuItem | 'separator')[] = [
    { label: t('billing.manage'), icon: ExternalLink, onSelect: () => void openBilling(team.id) },
    ...(team.plan && team.seats ? [{ label: t('billing.changeSeats'), icon: Users, onSelect: onSeats }] : []),
    { label: t('billing.peopleRoles'), onSelect: () => ui.openSettings('team') },
    ...(team.plan && phase !== 'ending' ? ['separator' as const, { label: t('billing.cancelTeamPlan'), danger: true, onSelect: () => void openBilling(team.id) }] : []),
  ];
  return (
    <PlanCardBox
      id={planCardTarget(team.id)}
      band={band}
      tile={<CloudTile team={team.name} size={44} />}
      title={computerDisplayName({ team: team.name })}
      badges={<>
        {plan ? <Badge>{plan}</Badge> : null}
        {team.interval === 'yearly' ? <Badge tone="accent">{intervalLabel(team.interval)}</Badge> : null}
        {team.plan ? <Badge tone={status.tone} dot>{status.label}</Badge> : null}
      </>}
      line={t('billing.team.adminLine', { computer: teamComputerLong(team.name) })}
      actions={(
        <>
          {team.plan && !card.attention && phase !== 'ending' ? <Button size="sm" variant="outline" onClick={onChange}>{t('billing.changePlan')}</Button> : null}
          <MoreMenu items={menu} label={t('billing.moreFor', { name: computerDisplayName({ team: team.name }) })} />
        </>
      )}
      facts={facts}
    />
  );
}

/** The cards for a plan being changed (or a new team): opened from a card's Change plan or Start a team. */
function ChooserGroup({ view, chooser, onClose, onPending }: { view: CloudAccountView; chooser: NonNullable<Chooser>; /** absent while they are the own plan's cards, open by default */ onClose?: () => void; onPending: (p: Pending) => void }) {
  const t = useT();
  const sub = view.account?.subscription;
  const entry = chooser.kind === 'team' ? (view.teams ?? []).find((x) => x.team.id === chooser.team) : undefined;
  const seats = entry?.team.seats ?? entry?.team.used;
  const extra = chooser.kind === 'computer' ? extraComputers(view).find((x) => x.id === chooser.id) : undefined;
  const personal = chooser.kind === 'own' || chooser.kind === 'computer';
  const current: CurrentPlan | undefined = chooser.kind === 'own' && sub ? { plan: sub.plan, interval: sub.interval }
    : extra?.subscription ? { plan: extra.subscription.plan, interval: extra.subscription.interval }
    : entry?.team.plan ? { plan: entry.team.plan, interval: entry.team.interval ?? 'monthly', ...(seats ? { seats } : {}) } : undefined;
  const choice = usePlanChoice({ kind: personal ? 'personal' : 'work', ...(current ? { interval: current.interval } : {}), ...(seats ? { members: seats } : {}) });
  const [asking, setAsking] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const title = chooser.kind === 'own' ? t('billing.chooser.own') : extra ? t('billing.chooser.team', { team: extra.name }) : chooser.kind === 'team' ? (entry ? t('billing.chooser.team', { team: entry.team.name }) : t('billing.chooser.theTeam')) : t('billing.startTeam');
  const used = entry?.team.used ?? 0;
  const blocked = entry && choice.members < used ? t('billing.chooser.blocked', { people: peopleText(used), team: entry.team.name }) : undefined;

  const pick = async (c: PaywallCard, interval: CloudInterval, members: number) => {
    if (chooser.kind === 'new-team' || !current) { setAsking(c.id); await buyCloud(c.id, interval, members, code); setAsking(null); return; }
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
    onPending({ title: t('billing.confirmTitle', { action: label }), confirm: label, preview, run: () => changePlan(c.id, interval, on, team ? members : undefined) });
  };

  return (
    <Section id="billing-chooser" title={title} action={onClose ? <Button size="icon-sm" variant="ghost" icon={X} aria-label={t('billing.closePlans')} onClick={onClose} /> : null}>
      {view.catalog ? (
        <PlanCards
          view={view}
          choice={choice}
          layout="site"
          mode={personal ? 'personal' : chooser.kind === 'team' ? 'team' : 'buy'}
          current={current}
          blocked={blocked}
          loadingId={asking}
          onPick={(c, i, m) => void pick(c, i, m)}
          {...(chooser.kind === 'new-team' ? { code: { value: code, onChange: setCode } } : {})}
        />
      ) : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>}
    </Section>
  );
}

/** What the Billing popup shows: invites, the plans, the plan cards, payments and teams. */
export function BillingView() {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  const busy = useCloud((s) => s.busy);
  const now = useNow();
  const choice = usePlanChoice();
  const [chooser, setChooser] = useState<Chooser>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [buying, setBuying] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [showPlans, setShowPlans] = useState(false);
  const [seatsFor, setSeatsFor] = useState<string | null>(null);
  const [removingServer, setRemovingServer] = useState<{ id: string; name: string } | null>(null);
  useCloudRefresh();
  // opened at a place (the plan cards from the rail's +, Your plan from search): there once it has drawn
  const landed = useRef(false);
  useEffect(() => {
    const target = getState().billingTarget;
    if (landed.current || !view || !target) return;
    landed.current = true;
    requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ block: 'start' }));
  }, [view]);
  if (supported === false) return <SettingsEmptyState>{t('billing.updateApp')}</SettingsEmptyState>;
  if (!view) return <SectionLoading />;

  const phase = cloudPhase(view);
  const sub = view.account?.subscription;
  const personal = view.signedIn && hasPersonalPlan(view) && !!sub;
  const live = personal && phase !== 'export-only' && phase !== 'suspended';
  const teams = view.signedIn ? (view.teams ?? []) : [];
  const managed = teams.filter((x) => x.team.canManage && x.team.plan);
  const invites = view.signedIn ? (view.account?.invites ?? []) : [];
  const email = view.account?.email;
  const seatsTeam = teams.find((x) => x.team.id === seatsFor);
  const extras = extraComputers(view);
  const addRefusedAt = useCloud((s) => s.addRefusedAt);
  // a plan of their own that can change: its cards are open under it until another plan's are asked for
  const own = personal ? planCard(view, phase, now) : null;
  const changeable = live && !!own && !own.attention && phase !== 'ending';
  const shown: Chooser = chooser ?? (changeable ? { kind: 'own' } : null);
  const cheapest = (view.catalog?.plans ?? []).map((p) => p.monthly).filter((p) => !!p).sort((a, b) => a!.amount - b!.amount)[0];

  const open = (c: NonNullable<Chooser>) => { setChooser(c); scrollTo('billing-chooser'); };
  const startTeam = () => {
    if (!live) { choice.setKind('work'); setShowPlans(true); scrollTo(settingAnchorId(BILLING_PLANS_TITLE)); return; }
    open({ kind: 'new-team' });
  };
  const buy = async (c: PaywallCard, interval: CloudInterval, members: number) => {
    setBuying(c.id);
    await buyCloud(c.id, interval, choice.kind === 'work' ? members : undefined, code);
    setBuying(null);
  };
  /** `on`: one more computer of the person's own (its slot and plan); absent, their first */
  const yearly = async (on?: { slot: string; plan: CloudPlanId }) => {
    const plan = on?.plan ?? sub?.plan;
    if (!plan) return;
    const preview = await previewPlanChange(plan, 'yearly', on?.slot);
    if (preview) setPending({ title: t('billing.switchYearlyAsk'), confirm: t('billing.switchYearly'), preview, run: () => changePlan(plan, 'yearly', on?.slot) });
  };
  // a plan change on its way: the dialog stays until it answers, and it is sent once
  const changing = Object.keys(busy).some((k) => k.startsWith('changePlan'));
  const confirm = async () => {
    if (!pending || changing) return;
    if (await pending.run()) { setPending(null); setChooser(null); }
  };
  // the person's own plan cards: always without a plan, behind one quiet row for someone already on a team
  // signed out too: the plans are public, and picking one signs in first, then opens its checkout (`buyCloud`)
  const plansOpen = !live && (!teams.length || showPlans || choice.kind === 'work');
  // on Free (signed in, no plan of their own, no team) the plans lead and "Your plan · Free" follows them
  const freeFirst = plansOpen && !personal && !teams.length;

  // the anchor the search and the switcher land on, whatever the group's title says
  const planGroup = (
    <Section
      id={settingAnchorId(BILLING_PLAN_TITLE)}
      title={teams.length || extras.length ? t('billing.yourPlans') : BILLING_PLAN_TITLE}
      action={mayAddComputer(view, addRefusedAt) ? <Button size="sm" variant="outline" icon={Plus} onClick={addComputer}>{cloudText('addAComputer')}</Button> : null}
    >
      <div className="flex flex-col gap-3">
        {personal ? <OwnPlanCard view={view} phase={phase} onChange={() => open({ kind: 'own' })} onYearly={() => void yearly()} /> : <FreePlanCard />}
        {extras.map((x) => (
          <ExtraPlanCard key={x.id} view={view} entry={x} onChange={() => open({ kind: 'computer', id: x.id })} onYearly={() => void (x.subscription ? yearly({ slot: computerSlot(x.id), plan: x.subscription.plan }) : undefined)} />
        ))}
        {teams.map((x) => (
          <TeamPlanCard key={x.team.id} view={view} entry={x} onChange={() => open({ kind: 'team', team: x.team.id })} onSeats={() => setSeatsFor(x.team.id)} />
        ))}
        {!view.signedIn ? <SettingsCard><CloudSignIn /></SettingsCard> : null}
      </div>
    </Section>
  );

  // the person's own servers, where the account offers them: the places their plans include, each server in one
  const places = serverPlaces(view);
  const servers = ownServers(view);
  const serversGroup = places.show ? (
    <Section
      title={t('shared.server.servers')}
      action={<span className="text-ui text-muted tabular-nums">{t('shared.server.places', { used: places.used, slots: places.slots })}</span>}
    >
      {servers.length ? (
        <SettingsCard>
          {servers.map((x) => (
            <LinkRow
              key={x.id}
              lead={<ServerTile size={32} />}
              title={x.name}
              action={(
                <>
                  <span className="text-ui text-muted">{t('shared.server.included')}</span>
                  <MoreMenu items={[{ label: t('prefs.providers.remove'), icon: Trash2, danger: true, onSelect: () => setRemovingServer({ id: x.id, name: x.name }) }]} label={t('billing.moreFor', { name: x.name })} />
                </>
              )}
            />
          ))}
        </SettingsCard>
      ) : null}
    </Section>
  ) : null;

  const plansGroup = plansOpen ? (
    <Section id={settingAnchorId(BILLING_PLANS_TITLE)} title={freeFirst ? undefined : personal ? t('billing.startAgain') : t('billing.getComputer')}>
      {view.catalog ? (
        <PlanCards view={view} choice={choice} layout="site" mode="buy" soldOut={phase === 'sold-out'} loadingId={busy.checkout ? buying : null} onPick={(c, i, m) => void buy(c, i, m)} code={{ value: code, onChange: setCode }} />
      ) : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>}
    </Section>
  ) : view.signedIn && !live ? (
    <div id={settingAnchorId(BILLING_PLANS_TITLE)} className="scroll-mt-24"><SettingsCard>
      <LinkRow
        lead={<CloudTile size={32} />}
        title={t('billing.ownComputer')}
        description={cheapest ? `${t('billing.ownComputer.desc')} ${t('billing.fromMonthly', { price: cheapest.display })}` : t('billing.ownComputer.desc')}
        action={<Button size="sm" variant="outline" onClick={() => setShowPlans(true)}>{t('billing.seePlans')}</Button>}
      />
    </SettingsCard></div>
  ) : null;

  return (
    <div className="space-y-8">
      {invites.length ? <div className="flex flex-col gap-2.5">{invites.map((i) => <InviteCard key={i.id} invite={i} />)}</div> : null}

      {freeFirst ? plansGroup : planGroup}

      {shown && view.signedIn ? (
        <ChooserGroup
          key={shown.kind === 'team' ? shown.team : shown.kind === 'computer' ? computerSlot(shown.id) : shown.kind}
          view={view}
          chooser={shown}
          {...(chooser && !(changeable && chooser.kind === 'own') ? { onClose: () => setChooser(null) } : {})}
          onPending={setPending}
        />
      ) : null}

      {freeFirst ? planGroup : plansGroup}

      {serversGroup}

      {live || managed.length ? (
        <Section title={t('billing.payments')}>
          <SettingsCard>
            {live ? (
              <>
                <LinkRow
                  lead={<RowIcon><Icon icon={CreditCard} size={16} /></RowIcon>}
                  title={t('billing.paymentMethod')}
                  description={t('billing.paymentMethod.desc')}
                  action={<Button size="sm" variant="outline" iconRight={ExternalLink} loading={!!busy.portal} onClick={() => void openBilling()}>{t('billing.update')}</Button>}
                />
                <LinkRow
                  lead={<RowIcon><Icon icon={FileText} size={16} /></RowIcon>}
                  title={t('billing.invoices')}
                  description={t('billing.invoices.desc')}
                  action={<Button size="sm" variant="outline" iconRight={ExternalLink} loading={!!busy.portal} onClick={() => void openBilling()}>{t('billing.view')}</Button>}
                />
              </>
            ) : null}
            {managed.map((x) => (
              <LinkRow
                key={x.team.id}
                lead={<TeamTile name={x.team.name} size={32} />}
                title={t('billing.teamPayments', { team: x.team.name })}
                description={t('billing.teamPayments.desc')}
                action={<Button size="sm" variant="outline" iconRight={ExternalLink} loading={!!busy[busyKey('portal', x.team.id)]} onClick={() => void openBilling(x.team.id)}>{t('billing.manage')}</Button>}
              />
            ))}
          </SettingsCard>
          <p className="-mt-1 text-note leading-5 text-muted">{t('billing.paymentsNote')}</p>
        </Section>
      ) : null}

      {view.signedIn ? (
        <Section title={BILLING_TEAMS_TITLE}>
          <SettingsCard>
            <LinkRow
              lead={<RowIcon><Icon icon={Users} size={16} /></RowIcon>}
              title={teams.length ? t('billing.startAnother') : t('billing.startTeam')}
              description={(teams.length ? t('billing.startAnother.desc') : t('billing.startTeam.desc')) + workFrom(view)}
              action={<Button size="sm" variant="outline" onClick={startTeam}>{t('billing.seeWork')}</Button>}
            />
          </SettingsCard>
          {teams.length ? null : <p className="-mt-1 text-note leading-5 text-muted">{email ? <Trans k="billing.joinTeam" params={{ email: <span className="text-fg-2">{email}</span> }} /> : t('billing.joinTeam.noEmail')}</p>}
        </Section>
      ) : null}

      <RemoveServerDialog server={removingServer} onClose={() => setRemovingServer(null)} />
      {seatsTeam?.team.plan ? <SeatsDialog view={view} t={seatsTeam} open={!!seatsFor} onClose={() => setSeatsFor(null)} /> : null}
      <Dialog
        open={!!pending}
        onClose={() => { if (!changing) setPending(null); }}
        size="md"
        title={pending?.title ?? ''}
        description={pending ? changeWords(pending.preview, now) : ''}
        footer={(
          <>
            <Button variant="ghost" disabled={changing} onClick={() => setPending(null)}>{t('common.cancel')}</Button>
            <Button variant="primary" loading={changing} onClick={() => void confirm()}>{pending?.confirm ?? t('billing.confirm')}</Button>
          </>
        )}
      />
    </div>
  );
}

/** " From $29 a month." for Start a team ('' without the catalog) */
function workFrom(view: CloudAccountView): string {
  const p = (view.catalog?.work?.plans ?? []).map((w) => w.base.monthly).filter((x) => !!x).sort((a, b) => a!.amount - b!.amount)[0];
  return p ? ` ${t('billing.fromMonthly', { price: p.display })}` : '';
}

/** "$30 is charged now, less what's left of this period. From then on: $89 a month." / "It changes on 5 Dec. …" */
function changeWords(p: CloudPlanChangePreview, now: number): string {
  const when = p.when === 'immediate'
    ? (p.chargeNow ? t('billing.change.chargeNow', { amount: p.chargeNow.display }) : t('billing.change.now'))
    : t('billing.change.on', { date: shortDate(p.effectiveAt, now) });
  return p.recurring ? `${when} ${t('billing.change.from', { price: priceText(p.recurring) })}` : when;
}

/** Billing as a popup: the app's dialog at its largest, so the plan cards stand side by side at the site's size. */
export function BillingDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useT();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr('settings.page.billing')}
      className="h-[min(880px,calc(100vh-48px))] w-[min(1320px,calc(100vw-48px))]"
      bodyClassName="pb-6"
    >
      <BillingView />
    </Dialog>
  );
}
