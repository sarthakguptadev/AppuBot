import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  cloudText, contactPill, customCard, paywallIntervalLabel, paywallKindLabel,
  clampMembers, paywallCss, paywallIconPaths, paywallView, stepPeople, stepperText, trialDaysOf, trialPriceOf,
  type CurrentPlan, type PaywallMode, type PaywallCell, type PaywallIcon, type PaywallKind, type PlanGroup, type TrialPriceLine,
} from '@appubot/chat-core';
import { CLOUD_TEAM_MEMBERS, type CloudAccountView, type CloudInterval } from '@appubot/protocol';
import geistUrl from '../../assets/fonts/geist-latin-wght-normal.woff2?url';
import {
  Check, Cloud, Cpu, Database, Download, InfinityIcon, KeyRound, Laptop, LayoutGrid, Minus, MoonStar, Plus, Send, ShieldCheck, Smartphone, Sparkles, Tag, Users, Zap,
  type IconComponent,
} from '../../components/ui/icons';
import { native } from '../../lib/native';
import { SUPPORT_EMAIL, openSupport } from '../support/support';
import { paywallStart } from './cloudAccount';
import { useT } from '../../lib/i18n';
import { soldOutText } from './names';

/**
 * The plan cards (the Plans screen, Add a computer, first-run setup): THE paywall, appu.bot's plan cards, drawn from
 * chat-core `paywall.ts` exactly as the backend's account page draws them (`paywallView` for the cells, `paywallCss`
 * for the site's classes, colours, type and breakpoints, Geist as the site sets it). The control row (Personal | Work
 * at the left; "− 1 person +", whose steps across 1 and 2 switch Personal and Work, and Monthly | Yearly "2 months
 * free" at the right), then the cards in one row: the plans one can buy (the site's Free card isn't here: nobody picks it in the app), Custom last on Work, Pro's or Scale's with
 * the stronger edge and the filled button; each with its price, its big AI figure, "Everything in …, and:" and its
 * rows in groups. Every price is the backend's catalog. On a plan with the trial (`CloudCatalog.trialPlans`), a first
 * plan's card leads with "$1 for 3 days, then $19/mo" and its button reads "Start for $1" (a free trial's: "Start
 * 3-day free trial"; chat-core `trialDaysOf`, `trialPriceOf`, `trialPriceLine`); the others show their price and
 * "Choose Ultra". Someone changing a plan sees theirs
 * marked "Current plan" and the others labelled Upgrade / Downgrade / Switch to yearly; what a pick does is the
 * caller's (`onPick`).
 */

export type { CurrentPlan };

export interface PlanChoice {
  kind: PaywallKind; setKind: (k: PaywallKind) => void;
  interval: CloudInterval; setInterval: (i: CloudInterval) => void;
  /** the team size the Work cards are priced for (kept while Personal shows) */
  members: number; setMembers: (n: number) => void;
}

export function usePlanChoice(start: { kind?: PaywallKind; interval?: CloudInterval; members?: number } = {}): PlanChoice {
  const [kind, setKind] = useState<PaywallKind>(start.kind ?? paywallStart.kind ?? 'personal');
  const [interval, setInterval] = useState<CloudInterval>(start.interval ?? paywallStart.interval ?? 'monthly');
  const [members, setMembersRaw] = useState(() => clampMembers(start.members ?? paywallStart.members ?? CLOUD_TEAM_MEMBERS.min));
  return { kind, setKind, interval, setInterval, members, setMembers: (n) => setMembersRaw(clampMembers(n)) };
}

/** the shared stylesheet, once: the site's paywall CSS with the app's light/dark, and the face */
const STYLE = `@font-face{font-family:"Geist Variable";font-style:normal;font-display:swap;font-weight:100 900;src:url(${geistUrl}) format("woff2-variations");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
${paywallCss({ light: 'html:not(.dark) .pw', dark: 'html.dark .pw' })}
.pw[data-center] .pw-controls{justify-content:center}
/* the Plans screen (\`fit\`): smaller than the site's, so a whole plan is in an ordinary window without scrolling; the more specific selectors win over the row's own steps down */
.pw[data-fit]{width:100%;max-width:1000px;margin-inline:auto}
.pw[data-fit]:has(.pw-cols[data-cols="4"]){max-width:1200px}
.pw[data-fit][data-row] .pw-cols{gap:14px}
.pw[data-fit][data-row] .pw-cell{padding:20px;border-radius:20px}
.pw[data-fit][data-row] .pw-head{min-height:24px}
.pw[data-fit][data-row] .pw-head h3{font-size:16px;line-height:22px}
.pw[data-fit][data-row] .pw-badge{padding:2px 9px;font-size:11.5px}
.pw[data-fit][data-row] .pw-price{margin-top:12px}
.pw[data-fit][data-row] .pw-amount{font-size:36px;line-height:40px}
.pw[data-fit][data-row] .pw-per{font-size:14px}
.pw[data-fit][data-row] .pw-sub{margin-top:4px;font-size:13px;line-height:18px}
.pw[data-fit][data-row] .pw-cta{margin-top:16px}
.pw[data-fit][data-row] .pw-btn{height:38px;font-size:14px}
.pw[data-fit][data-row] .pw-stat{margin-top:18px}
.pw[data-fit][data-row] .pw-stat-big{font-size:28px;line-height:32px}
.pw[data-fit][data-row] .pw-stat-sub{margin-top:2px;font-size:12.5px;line-height:16px}
.pw[data-fit][data-row] .pw-after{margin-top:16px;font-size:13.5px;line-height:18px}
.pw[data-fit][data-row] .pw-group{margin-top:14px}
.pw[data-fit][data-row] .pw-after+.pw-group{margin-top:10px}
.pw[data-fit][data-row] .pw-group-title{padding-bottom:6px;margin-bottom:8px}
.pw[data-fit][data-row] .pw-rows{gap:6px}
.pw[data-fit][data-row] .pw-rows li{font-size:13px;line-height:18px}
.pw[data-fit][data-row] .pw-rows li svg{margin-top:1px}
@media (max-height:920px){
.pw[data-fit]{gap:12px}
.pw[data-fit][data-row] .pw-cell{padding:16px 20px}
.pw[data-fit][data-row] .pw-price{margin-top:8px}
.pw[data-fit][data-row] .pw-cta{margin-top:12px}
.pw[data-fit][data-row] .pw-stat{margin-top:14px}
.pw[data-fit][data-row] .pw-after{margin-top:12px}
.pw[data-fit][data-row] .pw-group{margin-top:10px}
.pw[data-fit][data-row] .pw-after+.pw-group{margin-top:8px}
.pw[data-fit][data-row] .pw-rows{gap:4px}
}
@media (max-height:720px){
.pw[data-fit][data-row] .pw-cell{padding:16px}
.pw[data-fit][data-row] .pw-amount{font-size:30px;line-height:34px}
.pw[data-fit][data-row] .pw-btn{height:34px}
.pw[data-fit][data-row] .pw-stat-big{font-size:24px;line-height:28px}
}`;

export function PlanCards({ view, choice, layout = 'row', centered, fit, mode, current, soldOut, blocked, loadingId, onPick, extra }: {
  view: CloudAccountView;
  choice: PlanChoice;
  /** `row`: one row at every width, shrinking (first-run setup, the Plans screen); `site`: laid out as the site's /pricing lays them out, the whole row
   * at full size where it fits and two across below it (Add a computer, a team's plans at phone width) */
  layout?: 'row' | 'site';
  /** the controls centred over the cards (the Plans screen) */
  centered?: boolean;
  /** sized to be seen whole in an ordinary window (the Plans screen), with `row` */
  fit?: boolean;
  /**
   * `buy`: no plan yet (the Personal | Work switch); `personal`: changing one's own plan; `team`: a team's
   * (the stepper is its seats); `add`: one more computer for someone with a plan (the personal plans, each button
   * "Add Starter", no trial)
   */
  mode: PaywallMode | 'add';
  current?: CurrentPlan;
  soldOut?: boolean;
  /** why no card can be picked right now (a team smaller than its people), shown under the grid */
  blocked?: string;
  loadingId?: string | null;
  onPick: (card: PaywallCell, interval: CloudInterval, members: number) => void;
  /** one more card after the plans' (Add a computer's Your own server: `OfferCell`) */
  extra?: ReactNode;
}) {
  const t = useT();
  // a first plan starts with the trial: a signed-in person's own (none once they've had a plan), else the catalog's; its days cost what the catalog says ("$1")
  const add = mode === 'add';
  const cards: PaywallMode = add ? 'personal' : mode;
  const trialDays = add ? 0 : trialDaysOf(view.catalog, view.signedIn ? (view.account ?? {}) : null);
  const trialPrice = add ? undefined : trialPriceOf(view.catalog);
  const v = paywallView(view.catalog, { mode: cards, ...(add ? { add } : {}), kind: choice.kind, interval: choice.interval, members: choice.members, current: current ?? null, soldOut: !!soldOut, blocked: !!blocked, trialDays, ...(trialPrice ? { trialPrice } : {}) });
  const bounds = view.catalog?.work?.members ?? CLOUD_TEAM_MEMBERS;
  const setPeople = (n: number) => {
    const next = stepPeople(cards, v.kind, n, bounds);
    if (next.kind !== v.kind) choice.setKind(next.kind);
    if (next.members !== undefined) choice.setMembers(next.members);
  };

  return (
    <div className="pw" data-row={layout === 'row' ? '' : undefined} data-center={centered ? '' : undefined} data-fit={fit ? '' : undefined}>
      <style>{STYLE}</style>
      <div className="pw-controls">
        {v.showKinds ? (
          <Segmented label={t('cloud.paywall.plansFor')} value={v.kind} onChange={choice.setKind} options={(['personal', 'work'] as const).map((k) => ({ value: k, label: paywallKindLabel(k) }))} />
        ) : centered ? null : <span />}
        <div className="pw-controls-end">
          {v.showStepper ? (
            <div className="pw-members" role="group" aria-label={t('cloud.paywall.people')}>
              <button type="button" aria-label={t('cloud.paywall.fewer')} disabled={v.people <= v.stepper.min} onClick={() => setPeople(v.people - 1)}><Icon name="minus" /></button>
              <output aria-live="off">{stepperText(v.people)}</output>
              <button type="button" aria-label={t('cloud.paywall.more')} disabled={v.people >= v.stepper.max} onClick={() => setPeople(v.people + 1)}><Icon name="plus" /></button>
            </div>
          ) : null}
          {v.intervals.length > 1 ? (
            <Segmented
              label={t('cloud.paywall.billing')}
              value={v.interval}
              onChange={choice.setInterval}
              options={v.intervals.map((i) => ({ value: i, label: i === 'yearly' ? <>{paywallIntervalLabel(i)} <span className="pw-save">{cloudText('yearlySaving')}</span></> : paywallIntervalLabel(i) }))}
            />
          ) : null}
        </div>
      </div>

      <div className="pw-grid">
        <div className="pw-cols" data-cols={Math.min(4, v.cells.length + (v.custom ? 1 : 0) + (extra ? 1 : 0))}>
          {v.cells.map((c) => (
            <Cell
              key={c.id}
              name={c.name}
              highlight={c.highlight}
              off={c.off}
              badge={c.badge?.text}
              price={<Price price={c.price} per={c.per} struck={c.struck} sub={c.sub} trial={c.trial} />}
              stat={c.stat ? { big: c.stat, sub: c.statSub } : undefined}
              after={c.after}
              cta={(
                <button
                  type="button"
                  className="pw-btn"
                  data-primary={c.button.primary || undefined}
                  disabled={c.button.disabled || loadingId === c.id}
                  aria-busy={loadingId === c.id || undefined}
                  aria-label={c.button.aria}
                  onClick={() => onPick(c, v.interval, v.members)}
                >
                  {c.button.label}
                </button>
              )}
              groups={c.groups}
            />
          ))}
          {v.custom ? <CustomCell /> : null}
          {extra}
        </div>
      </div>

      {v.contact ? <ContactPill /> : null}
      {blocked ? <p className="pw-warn">{blocked}</p> : soldOut && !current ? <p className="pw-warn">{soldOutText()}</p> : null}
    </div>
  );
}

/** Under the plans: more people than any plan takes, or a server of one's own, is a conversation (the support chat). */
export function ContactPill() {
  const pill = contactPill();
  return (
    <div className="pw-contact">
      <span>{pill.text}</span>
      <button type="button" className="pw-contact-btn" onClick={() => openSupport()}>{pill.button}</button>
    </div>
  );
}

/* ---------- the site's controls ---------- */

const PLAN_ICON: Partial<Record<PaywallIcon, IconComponent>> = {
  send: Send, key: KeyRound, sparkle: Sparkles, shield: ShieldCheck, grid: LayoutGrid, check: Check, minus: Minus, plus: Plus, chip: Cpu, storage: Database,
  users: Users, infinity: InfinityIcon, tag: Tag, moonSleep: MoonStar, phone: Smartphone, cloud: Cloud, laptop: Laptop, bolt: Zap, download: Download,
};

function Icon({ name, size = 16 }: { name: PaywallIcon; size?: number }) {
  const Line = PLAN_ICON[name];
  if (Line) return <Line size={size} aria-hidden />;
  // a brand's own mark (Claude's)
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden dangerouslySetInnerHTML={{ __html: paywallIconPaths(name) }} />;
}

/** `.seg`: a radio group pill, arrow keys and one tab stop */
function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : step ? (i + step + options.length) % options.length : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(options[to]!.value);
    refs.current[to]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="pw-seg">
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- one plan's card ---------- */

/** the price line; a trial plan's leads with what the trial costs: "$1 for 3 days, then $19/mo" (chat-core `trialPriceLine`) */
function Price({ price, per, struck, sub, trial }: { price: string; per?: string; struck?: string; sub: string; trial?: TrialPriceLine | undefined }) {
  return (
    <>
      {trial ? (
        <div className="pw-price">
          <span className="pw-amount">{trial.cost}</span>
          <span className="pw-per">{trial.before}<span className="pw-then">{trial.then}</span>{trial.after}</span>
        </div>
      ) : (
        <div className="pw-price">
          {struck ? <span className="pw-struck" aria-hidden="true">{struck}</span> : null}
          <span className="pw-amount">{price}</span>
          {per ? <span className="pw-per">{per}</span> : null}
        </div>
      )}
      <p className="pw-sub">{sub}</p>
    </>
  );
}

/** A plan as the site draws it: name and badge, price, button, the big figure, "Everything in …, and:", the rows in groups. */
function Cell({ name, badge, highlight, off, price, cta, stat, after, groups }: {
  name: string; badge?: string | undefined; highlight?: boolean; off?: boolean;
  price: ReactNode; cta: ReactNode; stat?: { big: string; sub?: string | undefined } | undefined; after?: string | undefined; groups: readonly PlanGroup[];
}) {
  const t = useT();
  return (
    <article className="pw-cell" data-highlight={highlight || undefined} data-off={off || undefined} aria-label={t('cloud.paywall.planAria', { name })}>
      <div className="pw-head">
        <h3>{name}</h3>
        {badge ? <span className="pw-badge">{badge}</span> : null}
      </div>
      {price}
      <div className="pw-cta">{cta}</div>
      {stat ? (
        <div className="pw-stat">
          <p className="pw-stat-big">{stat.big}</p>
          {stat.sub ? <p className="pw-stat-sub">{stat.sub}</p> : null}
        </div>
      ) : null}
      {after ? <p className="pw-after">{after}</p> : null}
      {groups.map((g) => (
        <div key={g.title} className="pw-group">
          <p className="pw-group-title">{g.title}</p>
          <ul className="pw-rows">
            {g.rows.map((r) => <li key={r.text}><Icon name={r.icon} />{r.text}</li>)}
          </ul>
        </div>
      ))}
    </article>
  );
}

/** A card beside the plans for something they include (Your own server): its name, one word where a price goes, its button (an empty line under the word keeps the button level with the plans'). */
export function OfferCell({ name, price, button, onClick, loading }: { name: string; price: string; button: string; onClick: () => void; loading?: boolean }) {
  return (
    <Cell
      name={name}
      price={<Price price={price} sub={'\u00a0'} />}
      cta={<button type="button" className="pw-btn" disabled={loading} aria-busy={loading || undefined} onClick={onClick}>{button}</button>}
      groups={[]}
    />
  );
}

/** Cards in the plan cards' grid on their own (Add a computer when only a server can be added). */
export function OfferCards({ children }: { children: ReactNode }) {
  return (
    <div className="pw">
      <style>{STYLE}</style>
      <div className="pw-grid"><div className="pw-cols max-w-[320px]" data-cols={1}>{children}</div></div>
    </div>
  );
}

/** Custom: bigger or unusual teams, priced in a conversation. */
function CustomCell() {
  const custom = customCard();
  return (
    <Cell
      name={custom.name}
      price={<Price price={custom.price} sub={custom.sub} />}
      cta={(
        <div className="pw-cta-stack">
          <button type="button" className="pw-btn" data-primary onClick={() => openSupport()}>{custom.talk}</button>
          <button type="button" className="pw-btn" onClick={() => void native().openExternal(`mailto:${SUPPORT_EMAIL}`)}>{custom.email}</button>
        </div>
      )}
      stat={custom.stat}
      groups={custom.groups}
    />
  );
}
