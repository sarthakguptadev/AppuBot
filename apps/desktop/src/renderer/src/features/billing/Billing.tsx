import { useState, type ReactNode } from 'react';
import type { CloudAccountView, CloudPlanChangePreview, CloudPlanId, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import { CLOUD_ENDED_KEEP_DAYS, CLOUD_KEEP_DAYS, cloudText, computerSlot, ownServers, planAlone, planGivesText, serverPlaces, keepDaysText, intervalLabel, peopleText, priceText, shortDate, computerDisplayName, trialPriceOf } from '@appubot/chat-core';
import { ChevronRight, CreditCard, ExternalLink, FileText, MoreHorizontal, Plus, Trash2, Users } from '../../components/ui/icons';
import { Badge, Button, Dialog, Icon, Menu, SettingsCard, type MenuItem } from '../../components/ui';
import { useNow } from '../../lib/hooks';
import { machineParams, t, useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { ui, type PlansTarget } from '../../lib/store';
import { busyKey, cancelPlanChange, changePlan, keepPlan, openBilling, previewPlanChange, useCloud } from '../cloud/cloudAccount';
import { CloudSignIn } from '../cloud/CloudSignIn';
import { addComputer } from '../cloud/computers';
import { InviteCard, SeatsDialog } from '../cloud/CloudTeams';
import { Band, CloudTile, LinkRow, MacTile, PlanCardBox, QuietLink, RowIcon, ServerTile, TeamTile, type Fact } from '../cloud/PlanParts';
import { RemoveServerDialog } from '../cloud/RemoveServer';
import {
  brainOwnView, cloudItself, cloudPhase, computerAsView, extraComputers, hasPersonalPlan, mayAddComputer, ownComputerName, perText, phaseWords, planCard, planName, planStatus, seatsBreakdown, seatsFree,
  teamAsView, teamCard, yearlySaving, type CloudPhase,
} from '../cloud/cloudView';
import { CLOUD_ITSELF, exportOnlyText, onHoldText, teamComputerLong, yourComputerCap } from '../cloud/names';
import { useCloudRefresh } from '../cloud/useCloudRefresh';
import { BILLING_PLAN_TITLE, BILLING_PLANS_TITLE, planCardTarget, settingAnchorId } from '../settings/nav';
import { SectionLoading, SettingsEmptyState, SettingsGroup, SettingsPart, SettingsParts } from '../settings/sections/shared';

/*
 * Settings › Billing (`ui.openBilling`: Settings' list, the account menu, a computer's Plan row): the plans one has and
 * their payments. Choosing a plan is the full-window Plans screen's (`ui.openPlans`, features/billing/Plans.tsx), which
 * opens in Billing's place while it would hold nothing else (billingRoute.ts).
 *  - invites waiting for this person on top, each a card with Decline / Join;
 *  - Your plan(s): a card per computer: the person's own ("Sarthak’s Cloud Computer"), each more of their own where the account lists them (its own
 *    plan and billing; Add a computer beside the title while one more may be added) and each team's with a cloud tile (a team's in its colour), or Free
 *    on this Mac. A card has a status badge, one action (Change plan, opening the Plans screen on it) and a ⋯ menu, a coloured band when something
 *    needs the person (a failed payment: Update card; ending: Keep my plan; a downgrade waiting: Keep <plan>), and a
 *    strip of facts: price (a team's as base + extra seats), next charge, seats with a meter (what is used of a plan is on the Usage page);
 *  - no live plan of their own: one row that opens the Plans screen;
 *  - Payments: payment method and invoices, both on Dodo's secure page. Cancel plan lives in each plan card's ⋯ menu.
 */

/** what a plan change will do, asked before it's made */
export interface Pending { title: string; confirm: string; preview: CloudPlanChangePreview; run: () => Promise<unknown> }

function MoreMenu({ items, label }: { items: (MenuItem | 'separator')[]; label: string }) {
  if (!items.length) return null;
  return <Menu align="end" items={items} trigger={(p) => <Button {...p} size="icon-sm" variant="ghost" icon={MoreHorizontal} aria-label={label} />} />;
}

/** The band, the badge and the second fact for a computer's phase (the person's own or a team's). */
function phaseParts(phase: CloudPhase, opts: { plan: string; periodEnd?: number; /** on its trial until then */ trialEndsAt?: number; /** what the trial's days cost ("$1"), absent while they are free */ trialPrice?: string; pastDueEndsAt?: number; exportUntil?: number; team?: string; /** one more computer of the person's own: its slot (its billing page, the person's own words) */ slot?: string; /** the person's bots run in the cloud itself: no computer is named */ itself?: boolean; scheduled?: string[]; onKeep?: () => void; keepLoading?: boolean; /** a press on Keep my plan is under way */ keepingEnding?: boolean; portalLoading: boolean }, now: number) {
  const own = opts.team ? 'team' : 'own';
  const pastDue = opts.itself ? 'cloud.itself.pastDue' as const : `billing.pastDue.${own}` as const;
  const fix = (label: string) => <Button size="xs" variant="primary" loading={opts.portalLoading} onClick={() => void openBilling(opts.team ?? opts.slot)}>{label}</Button>;
  let band: ReactNode = null;
  let fact: Fact | null = null;
  switch (phase) {
    case 'past-due':
      band = <Band tone="danger" action={fix(t('billing.updateCard'))}>{opts.pastDueEndsAt ? t(`${pastDue}.by`, { date: shortDate(opts.pastDueEndsAt, now) }) : t(pastDue)}</Band>;
      fact = { label: t('billing.fact.payment'), value: t('billing.fact.paymentFailed'), tone: 'danger', sub: opts.pastDueEndsAt ? t('billing.fact.pausesOn', { date: shortDate(opts.pastDueEndsAt, now) }) : t('billing.fact.retrying') };
      break;
    case 'on-hold':
      band = <Band tone="danger" action={fix(t('billing.updateCard'))}>{opts.itself ? onHoldText(opts.exportUntil, now, true) : opts.exportUntil ? t(`billing.onHold.${own}.until`, { date: shortDate(opts.exportUntil, now) }) : t(`billing.onHold.${own}.for`, { days: keepDaysText(CLOUD_KEEP_DAYS) })}</Band>;
      fact = { label: t('billing.fact.payment'), value: t('billing.fact.onHold'), tone: 'danger', sub: t('billing.fact.onHoldSub') };
      break;
    case 'ending':
      band = <Band tone="warning" action={<Button size="xs" variant="primary" loading={opts.keepingEnding} onClick={() => void keepPlan(opts.team ?? opts.slot)}>{t('billing.keepMyPlan')}</Button>}>{opts.periodEnd ? t(`billing.ending.${own}`, { plan: opts.plan, date: shortDate(opts.periodEnd, now), days: keepDaysText(CLOUD_ENDED_KEEP_DAYS) }) : t(`billing.ending.${own}.renewal`, { plan: opts.plan, days: keepDaysText(CLOUD_ENDED_KEEP_DAYS) })}</Band>;
      fact = { label: t('billing.fact.endsOn'), value: opts.periodEnd ? shortDate(opts.periodEnd, now) : t('billing.fact.atRenewal'), tone: 'warning', sub: t('billing.fact.noMoreCharges') };
      break;
    case 'export-only': case 'suspended':
      band = <Band tone="neutral">{phase === 'export-only' ? exportOnlyText(opts.plan, opts.exportUntil, now) : opts.itself ? t('cloud.itself.suspended') : phaseWords(phase).line}</Band>;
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
  const { band, fact } = phaseParts(phase, {
    plan: name, itself: cloudItself(view), periodEnd: sub.periodEnd, ...(sub.trialEndsAt ? { trialEndsAt: sub.trialEndsAt } : {}), ...(trialPrice ? { trialPrice } : {}), ...(sub.pastDueEndsAt ? { pastDueEndsAt: sub.pastDueEndsAt } : {}), ...(view.account?.exportUntil ? { exportUntil: view.account.exportUntil } : {}),
    scheduled: card.scheduled ? [card.scheduled] : [], onKeep: () => void cancelPlanChange(), keepLoading: !!busy.cancelPlanChange, keepingEnding: !!busy.keepPlan, portalLoading: !!busy.portal,
  }, now);
  const facts: Fact[] = ended ? [] : [
    { label: t('billing.fact.price'), value: price ? perText(price) : card.price || name, sub: sub.interval === 'yearly' ? t('billing.fact.billedYearly') : <>{t('billing.fact.billedMonthly')}{save ? <> · <QuietLink onClick={onYearly}>{t('billing.fact.saveYearly', { amount: save })}</QuietLink></> : null}</> },
    ...(fact ? [fact] : []),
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
      line={planAlone(view) ? card.shape : [yourComputerCap(), card.shape].filter(Boolean).join(' · ')}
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

/** A plan of their own that ended: the account has no subscription any more, and its bots and files go on the day this says. */
function EndedPlanCard({ view }: { view: CloudAccountView }) {
  useT();
  const now = useNow();
  const plan = view.account?.plan;
  const name = plan ? planName(view, plan) : '';
  const status = planStatus('export-only');
  const { band } = phaseParts('export-only', { plan: name, portalLoading: false, ...(view.account?.exportUntil ? { exportUntil: view.account.exportUntil } : {}) }, now);
  return (
    <PlanCardBox
      id={planCardTarget()}
      band={band}
      tile={<CloudTile size={44} />}
      title={ownComputerName(view)}
      badges={<>{name ? <Badge>{name}</Badge> : null}<Badge tone={status.tone} dot>{status.label}</Badge></>}
      line={null}
      actions={null}
      facts={[]}
    />
  );
}

/**
 * One more computer of the person's own (the account lists them where it sells them): its own plan, state, price, next
 * charge, and its own billing page, as the first one's card has them. It never has a trial.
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
  const { band, fact } = phaseParts(phase, {
    plan: name, slot, periodEnd: sub.periodEnd, ...(sub.pastDueEndsAt ? { pastDueEndsAt: sub.pastDueEndsAt } : {}), ...(entry.computer?.exportUntil ? { exportUntil: entry.computer.exportUntil } : {}),
    scheduled: card.scheduled ? [card.scheduled] : [], onKeep: () => void cancelPlanChange(slot), keepLoading: !!busy[busyKey('cancelPlanChange', slot)], keepingEnding: !!busy[busyKey('keepPlan', slot)], portalLoading: !!busy[busyKey('portal', slot)],
  }, now);
  const facts: Fact[] = ended ? [] : [
    { label: t('billing.fact.price'), value: price ? perText(price) : card.price || name, sub: sub.interval === 'yearly' ? t('billing.fact.billedYearly') : <>{t('billing.fact.billedMonthly')}{save ? <> · <QuietLink onClick={onYearly}>{t('billing.fact.saveYearly', { amount: save })}</QuietLink></> : null}</> },
    ...(fact ? [fact] : []),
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

/** `itself`: Free where the person's bots run in the cloud itself, beside those on this computer (a browser is none) */
function FreePlanCard({ itself }: { itself: boolean }) {
  const t = useT();
  return (
    <PlanCardBox
      tile={itself && IS_WEB ? <CloudTile size={44} /> : <MacTile size={44} />}
      title={t('billing.free')}
      badges={<>
        {itself && IS_WEB ? null : <Badge>{t('billing.free.badge', machineParams())}</Badge>}
        {itself ? <Badge>{CLOUD_ITSELF}</Badge> : null}
      </>}
      line={itself ? undefined : t('billing.free.line', machineParams())}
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
        badges={<>{plan ? <Badge>{plan}</Badge> : null}{team.status === 'on_hold' ? <Badge tone="danger">{t('billing.fact.onHold')}</Badge> : null}</>}
        line={[t('billing.team.memberLine', { people: peopleText(team.members) }), entry.brain ? planGivesText(view.catalog, team.plan ?? entry.computer?.plan?.id) : ''].filter(Boolean).join(' · ')}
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
  const { band, fact } = phaseParts(phase, {
    plan: plan || t('billing.teamPlan'), team: team.id, ...(sub ? { periodEnd: sub.periodEnd } : {}), ...(sub?.trialEndsAt ? { trialEndsAt: sub.trialEndsAt } : {}), ...(trialPrice ? { trialPrice } : {}), ...(sub?.pastDueEndsAt ? { pastDueEndsAt: sub.pastDueEndsAt } : {}),
    scheduled: card.scheduled, onKeep: () => void cancelPlanChange(team.id), keepLoading: !!busy[busyKey('cancelPlanChange', team.id)], keepingEnding: !!busy[busyKey('keepPlan', team.id)], portalLoading: !!busy[busyKey('portal', team.id)],
  }, now);
  const price = card.price.replace(/ a (month|year)$/, ' / $1');
  const facts: Fact[] = team.plan ? [
    { label: t('billing.fact.price'), value: price || plan, sub: seatsBreakdown(view, team) || (work ? '' : undefined) },
    ...(team.seats ? [{
      label: t('billing.fact.seats'), value: t('billing.fact.seatsUsed', { used: team.used, seats: team.seats }), meter: team.used / team.seats,
      sub: <><QuietLink onClick={onSeats}>{t('billing.changeSeats')}</QuietLink>{free ? ` · ${t('billing.seatsOpen', { count: free })}` : ''}</>,
    } satisfies Fact] : []),
    ...(fact ? [fact] : []),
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
      line={entry.brain && card.shape ? card.shape : t('billing.team.adminLine', { computer: teamComputerLong(team.name) })}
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

/** Settings › Billing. */
export function BillingPage() {
  return <SettingsParts><SettingsPart><BillingView /></SettingsPart></SettingsParts>;
}

/** What it holds: invites, the plan cards, servers and payments. */
export function BillingView() {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  const busy = useCloud((s) => s.busy);
  const addRefusedAt = useCloud((s) => s.addRefusedAt);
  const now = useNow();
  const [pending, setPending] = useState<Pending | null>(null);
  const [seatsFor, setSeatsFor] = useState<string | null>(null);
  const [removingServer, setRemovingServer] = useState<{ id: string; name: string } | null>(null);
  useCloudRefresh();
  if (supported === false) return <SettingsEmptyState>{t('billing.updateApp')}</SettingsEmptyState>;
  if (!view) return <SectionLoading />;

  const phase = cloudPhase(view);
  const sub = view.account?.subscription;
  const personal = view.signedIn && hasPersonalPlan(view) && !!sub;
  const live = personal && phase !== 'export-only' && phase !== 'suspended';
  const ended = view.signedIn && !sub && phase === 'export-only';
  const teams = view.signedIn ? (view.teams ?? []) : [];
  const managed = teams.filter((x) => x.team.canManage && x.team.plan);
  const invites = view.signedIn ? (view.account?.invites ?? []) : [];
  const seatsTeam = teams.find((x) => x.team.id === seatsFor);
  const extras = extraComputers(view);
  const cheapest = (view.catalog?.plans ?? []).map((p) => p.monthly).filter((p) => !!p).sort((a, b) => a!.amount - b!.amount)[0];

  const open = (c: PlansTarget) => ui.openPlans(c);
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
    if (await pending.run()) setPending(null);
  };

  // the anchor the search and the switcher land on, whatever the group's title says
  const planGroup = (
    <SettingsGroup
      id={settingAnchorId(BILLING_PLAN_TITLE)}
      title={teams.length || extras.length ? t('billing.yourPlans') : BILLING_PLAN_TITLE}
      action={mayAddComputer(view, addRefusedAt) ? <Button size="sm" variant="outline" icon={Plus} onClick={addComputer}>{cloudText('addAComputer')}</Button> : null}
      bare
    >
      <div className="flex flex-col gap-3">
        {personal ? <OwnPlanCard view={view} phase={phase} onChange={() => open({ kind: 'own' })} onYearly={() => void yearly()} /> : ended ? <EndedPlanCard view={view} /> : <FreePlanCard itself={brainOwnView(view)} />}
        {extras.map((x) => (
          <ExtraPlanCard key={x.id} view={view} entry={x} onChange={() => open({ kind: 'computer', id: x.id })} onYearly={() => void (x.subscription ? yearly({ slot: computerSlot(x.id), plan: x.subscription.plan }) : undefined)} />
        ))}
        {teams.map((x) => (
          <TeamPlanCard key={x.team.id} view={view} entry={x} onChange={() => open({ kind: 'team', team: x.team.id })} onSeats={() => setSeatsFor(x.team.id)} />
        ))}
        {!view.signedIn ? <SettingsCard><CloudSignIn /></SettingsCard> : null}
      </div>
    </SettingsGroup>
  );

  // the person's own servers, where the account offers them
  const servers = ownServers(view);
  const serversGroup = serverPlaces(view).show && servers.length ? (
    <SettingsGroup title={t('shared.server.servers')} bare>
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
    </SettingsGroup>
  ) : null;

  // no live plan of their own: the plans are a row away (signed out too: they are public, and picking one signs in first)
  const plansGroup = !live ? (
    <SettingsGroup id={settingAnchorId(BILLING_PLANS_TITLE)}>
      <LinkRow
        lead={<CloudTile size={32} />}
        title={personal || ended ? t('billing.startAgain') : brainOwnView(view) ? CLOUD_ITSELF : t('billing.ownComputer')}
        description={cheapest ? `${t('billing.ownComputer.desc')} ${t('billing.fromMonthly', { price: cheapest.display })}` : t('billing.ownComputer.desc')}
        action={<Button size="sm" variant="outline" onClick={() => open({ kind: 'auto' })}>{t('billing.seePlans')}</Button>}
      />
    </SettingsGroup>
  ) : null;

  return (
    <div>
      {invites.length ? <div className="flex flex-col gap-2.5">{invites.map((i) => <InviteCard key={i.id} invite={i} />)}</div> : null}

      {planGroup}

      {plansGroup}

      {serversGroup}

      {live || managed.length ? (
        <SettingsGroup title={t('billing.payments')} bare>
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
          <p className="px-[var(--st-inset)] text-note text-muted">{t('billing.paymentsNote')}</p>
        </SettingsGroup>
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

/** "$30 is charged now, less what's left of this period. From then on: $89 a month." / "It changes on 5 Dec. …" */
export function changeWords(p: CloudPlanChangePreview, now: number): string {
  const when = p.when === 'immediate'
    ? (p.chargeNow ? t('billing.change.chargeNow', { amount: p.chargeNow.display }) : t('billing.change.now'))
    : t('billing.change.on', { date: shortDate(p.effectiveAt, now) });
  return p.recurring ? `${when} ${t('billing.change.from', { price: priceText(p.recurring) })}` : when;
}
