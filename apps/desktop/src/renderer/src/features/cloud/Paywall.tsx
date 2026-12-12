import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  cloudText, customCard, freeCard, paywallIntervalLabel, paywallKindLabel,
  clampMembers, paywallCss, paywallIconPaths, paywallView, stepPeople, stepperText, trialDaysOf, trialPriceOf,
  type CurrentPlan, type PaywallMode, type PaywallCell, type PaywallIcon, type PaywallKind, type PlanGroup,
} from '@appubot/chat-core';
import { CLOUD_TEAM_MEMBERS, type CloudAccountView, type CloudInterval } from '@appubot/protocol';
import geistUrl from '../../assets/fonts/geist-latin-wght-normal.woff2?url';
import { Input } from '../../components/ui';
import { native } from '../../lib/native';
import { SUPPORT_EMAIL, openSupport } from '../support/support';
import { paywallStart } from './cloudAccount';
import { useT } from '../../lib/i18n';
import { soldOutText } from './names';

/**
 * The plan cards (the Billing popup, first-run setup): THE paywall, appu.bot's plan cards, drawn from
 * chat-core `paywall.ts` exactly as the backend's account page draws them (`paywallView` for the cells, `paywallCss`
 * for the site's classes, colours, type and breakpoints, Geist as the site sets it). The control row (Personal | Work
 * at the left; "− 1 person +", whose steps across 1 and 2 switch Personal and Work, and Monthly | Yearly "2 months
 * free" at the right), then the cards in one row: Free first on Personal, Custom last on Work, Pro's or Scale's with
 * the stronger edge and the filled button; each with its price, its big AI figure, "Everything in …, and:" and its
 * rows in groups. Every price is the backend's catalog. A first plan's buttons read
 * "Start 3-day free trial", or "Start 3-day trial for $1" where the catalog prices it (chat-core `trialDaysOf`, `trialPriceOf`), with the trial's terms said once under the cards. Someone changing a plan sees theirs
 * marked "Current plan" and the others labelled Upgrade / Downgrade / Switch to yearly; what a pick does is the
 * caller's (`onPick`). A checkout's cards take a discount code too (`code`): "Have a code?" under the grid.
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
${paywallCss({ light: 'html:not(.dark) .pw', dark: 'html.dark .pw' })}`;

export function PlanCards({ view, choice, layout = 'row', mode, current, soldOut, blocked, loadingId, onPick, onFree, freeLabel, code, extra }: {
  view: CloudAccountView;
  choice: PlanChoice;
  /** `row`: one row at every width, shrinking (first-run setup); `site`: laid out as the site's /pricing lays them out, the whole row
   * at full size where it fits and two across below it (the Billing popup) */
  layout?: 'row' | 'site';
  /**
   * `buy`: no plan yet (the Personal | Work switch, Free first); `personal`: changing one's own plan; `team`: a team's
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
  /** first-run setup: the Free card's button goes on with this computer (`freeLabel`); elsewhere it only says "Your plan" */
  onFree?: () => void;
  freeLabel?: string;
  /** a checkout's discount code, kept by the caller and sent with the next pick */
  code?: { value: string; onChange: (code: string) => void };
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
    <div className="pw" data-row={layout === 'row' ? '' : undefined}>
      <style>{STYLE}</style>
      <div className="pw-controls">
        {v.showKinds ? (
          <Segmented label={t('cloud.paywall.plansFor')} value={v.kind} onChange={choice.setKind} options={(['personal', 'work'] as const).map((k) => ({ value: k, label: paywallKindLabel(k) }))} />
        ) : <span />}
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
        <div className="pw-cols" data-cols={Math.min(4, v.columns + (extra ? 1 : 0))}>
          {v.free ? <FreeCell onPick={onFree} label={freeLabel} /> : null}
          {v.cells.map((c) => (
            <Cell
              key={c.id}
              name={c.name}
              highlight={c.highlight}
              off={c.off}
              badge={c.badge?.text}
              price={<Price price={c.price} per={c.per} struck={c.struck} sub={c.sub} />}
              stat={c.stat ? { big: c.stat } : undefined}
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

      {code && !soldOut ? <CodeField value={code.value} onChange={code.onChange} trial={v.trialDays ? (v.trialPrice ?? '') : undefined} /> : null}
      {blocked ? <p className="pw-warn">{blocked}</p> : soldOut && !current ? <p className="pw-warn">{soldOutText()}</p> : null}
    </div>
  );
}

/** "Have a code?", then one field: what's typed goes with the next pick. `trial`: the trial on offer, by its price ("$1"; "" when free), which a code replaces. */
function CodeField({ value, onChange, trial }: { value: string; onChange: (code: string) => void; trial?: string }) {
  const t = useT();
  const [open, setOpen] = useState(!!value);
  return (
    <div className="mt-4 flex flex-col items-start gap-2">
      {open ? (
        <Input
          autoFocus value={value} onChange={(e) => onChange(e.target.value)}
          placeholder={t('cloud.paywall.code')} aria-label={t('cloud.paywall.code')} maxLength={64} spellCheck={false} autoComplete="off"
          className="h-8 w-[220px] text-ui"
        />
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="squircle no-drag -mx-2 rounded-control-sm px-2 py-1 text-ui text-muted hover:bg-surface-2 hover:text-fg active:bg-surface-3 focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]">
          {t('cloud.paywall.haveCode')}
        </button>
      )}
      {open && trial !== undefined && value.trim() ? <p className="text-note text-muted">{trial ? t('cloud.paywall.codeReplacesPaid', { price: trial }) : t('cloud.paywall.codeReplaces')}</p> : null}
    </div>
  );
}

/* ---------- the site's controls ---------- */

function Icon({ name, size = 16 }: { name: PaywallIcon; size?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden
      dangerouslySetInnerHTML={{ __html: paywallIconPaths(name) }}
    />
  );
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

function Price({ price, per, struck, sub }: { price: string; per?: string; struck?: string; sub: string }) {
  return (
    <>
      <div className="pw-price">
        {struck ? <span className="pw-struck" aria-hidden="true">{struck}</span> : null}
        <span className="pw-amount">{price}</span>
        {per ? <span className="pw-per">{per}</span> : null}
      </div>
      <p className="pw-sub">{sub}</p>
    </>
  );
}

/** A plan as the site draws it: name and badge, price, button, the big figure, "Everything in …, and:", the rows in groups. */
function Cell({ name, badge, highlight, off, price, cta, stat, after, groups }: {
  name: string; badge?: string | undefined; highlight?: boolean; off?: boolean;
  price: ReactNode; cta: ReactNode; stat?: { big: string; sub?: string } | undefined; after?: string | undefined; groups: readonly PlanGroup[];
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

/** Free, the first card of the Personal row: bots on this computer, on the AI plan you already have. The person's plan until they pick another. */
function FreeCell({ onPick, label }: { onPick?: (() => void) | undefined; label?: string | undefined }) {
  const t = useT();
  const free = freeCard();
  return (
    <Cell
      name={free.name}
      badge={t('cloud.paywall.currentPlan')}
      price={<Price price={free.price} per={free.per} sub={free.sub} />}
      cta={<button type="button" className="pw-btn" disabled={!onPick} onClick={onPick}>{onPick && label ? label : t('cloud.paywall.yourPlan')}</button>}
      groups={free.groups}
    />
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
