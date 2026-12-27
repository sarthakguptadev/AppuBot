/**
 * The AppuBot computer's words and numbers, shared by the desktop and the phone: the plans ("Pro · 4 vCPU · 8 GB RAM ·
 * 20 GB disk", "$49 a month"), the awake line ("Awake this month: 37 h": information, never a limit), the computer's state
 * as the apps explain it (payment on hold, plan ended) and the notices the Mac raises for cloud bots while its window
 * is hidden ("Ada finished", "Ada needs you"). Pure functions over plain numbers and the protocol's `CloudState`.
 * Prices and plan names come from the backend's catalog (the backend's config is the one place they live).
 */
import { APPUBOT_AI_PROVIDER_ID, CLOUD_TEAM_MEMBERS, cloudPaidSeats, type CloudCatalog, type CloudCredit, type CloudCreditStatus, type CloudInterval, type CloudPlanId, type CloudPrice, type CloudShape, type CloudState, type CloudTeam, type CloudTeamLogins, type CloudTeamRole, type CloudWorkCatalogPlan, type PushKind } from '@appubot/protocol';
import { intlLocale, t, tn } from './i18n';

// ---------------------------------------------------------------------------------------------------------------
// Plans

/**
 * A profile picture (`CloudAccount.photoUrl`) as the apps may load it, asked for at `px` pixels square: only https (or a
 * `data:image/` one, the mocks'), else null and the initials show. Google's photo URLs end in a size option (`=s96-c`),
 * which is swapped (or added) so a large avatar isn't a blurry 96 px one; other URLs stay as they are.
 */
export function profilePhoto(url: string | undefined | null, px: number): string | null {
  if (!url) return null;
  if (url.startsWith('data:image/')) return url;
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    host = u.hostname;
  } catch { return null; }
  if (!/(^|\.)googleusercontent\.com$/.test(host)) return url;
  const size = Math.max(16, Math.min(1024, Math.round(px)));
  return /=s\d+(-c)?$/.test(url) ? url.replace(/=s\d+(-c)?$/, `=s${size}-c`) : `${url}=s${size}-c`;
}

/**
 * A word's first letter with its marks (a Hindi vowel sign, an accent typed apart), digits and signs passed over. A mark
 * that only joins a letter to the next one is left out, and so are the vowels Thai and Lao write before their consonant.
 */
const FIRST_LETTER = /(?![\u0e40-\u0e44\u0ec0-\u0ec4])\p{L}(?:(?![\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d4d\u0dca])\p{M})*/u;
const JOINING = /^[\u0600-\u08ff]/;

/**
 * A person's initials for the picture of somebody without a photo, two at most: of the first and last word of their name
 * ("Ada Lovelace" → "AL"), without one of the email's first two parts before the @ ("ada.lovelace@…" → "AL"). Empty
 * when there is no letter in either.
 */
export function personInitials(email: string, name?: string | null): string {
  const letters = (parts: string[]) => parts.map((p) => FIRST_LETTER.exec(p)?.[0].toUpperCase() ?? '').filter(Boolean);
  const named = letters((name ?? '').split(/\s+/));
  const both = named.length ? [named[0]!, ...(named.length > 1 ? [named.at(-1)!] : [])] : letters((email.split('@')[0] ?? '').split(/[._+-]+/)).slice(0, 2);
  // Arabic letters side by side would join into a word
  return both.join(both.every((l) => JOINING.test(l)) ? '\u200c' : '');
}

/** "4 vCPU · 8 GB RAM · 20 GB disk" (a plan's size, or what the computer actually has). */
export function shapeText(s: CloudShape): string {
  return t('shared.cloud.shape', { memory: s.memory, cpu: s.cpu, disk: s.disk });
}

/** A plan's storage in GB: the catalog's `storageQuotaBytes` once the cloud brain is on, else its computer's disk. */
export function planStorageGb(s: Pick<CloudShape, 'disk'>, quotaBytes?: number): number {
  return quotaBytes === undefined ? s.disk : Math.round((quotaBytes / 1024 ** 3) * 10) / 10;
}

/** A plan's size as `shapeText`, with its cloud storage in place of the disk once the catalog gives it. */
export function planShapeText(s: CloudShape, quotaBytes?: number): string {
  return quotaBytes === undefined ? shapeText(s) : t('shared.cloud.shapeStorage', { memory: s.memory, cpu: s.cpu, disk: planStorageGb(s, quotaBytes) });
}

/** Whether the plans include Usage Credits (the catalog's `gives`), and so no monthly Claude of their own. */
export const plansGiveCredits = (catalog: Pick<CloudCatalog, 'plans'> | null | undefined): boolean => !!catalog?.plans.some((p) => p.gives);

/**
 * What a plan gives where its bots start computers as they need them, in the plan cards' words: "3 cloud computers at
 * once · 20 GB storage" ('' where the catalog doesn't say).
 */
export function planGivesText(catalog: CloudCatalog | null | undefined, id: CloudPlanId | null | undefined): string {
  const p = id ? catalog?.plans.find((x) => x.id === id) ?? catalog?.work?.plans.find((x) => x.id === id) : undefined;
  return p?.gives ? [tn('shared.plan.computersAtOnce', p.gives.computers), t('shared.plan.storage', { disk: planStorageGb(p.shape, p.storageQuotaBytes) })].join(' · ') : '';
}

/** The catalog's `storageQuotaBytes` for a plan (absent until the cloud brain is on). */
export function catalogStorageQuota(catalog: CloudCatalog | null | undefined, id: CloudPlanId | undefined): number | undefined {
  return id ? catalog?.plans.find((p) => p.id === id)?.storageQuotaBytes : undefined;
}

/** "4 vCPU / 8 GB" for a short label (the plan card's second line, the switcher). */
export function shapeShort(s: Pick<CloudShape, 'cpu' | 'memory'>): string {
  return t('shared.cloud.shapeShort', { memory: s.memory, cpu: s.cpu });
}

/** "a month", "a year" ('' for a one-off). */
export function intervalText(p: Pick<CloudPrice, 'interval'>): string {
  return p.interval === 'month' ? t('shared.cloud.aMonth') : p.interval === 'year' ? t('shared.cloud.aYear') : '';
}

/** "$49 a month", "$490 a year" (the backend's own display string; tax as it says). */
export function priceText(p: CloudPrice): string {
  const per = intervalText(p);
  return per ? t('shared.cloud.price', { price: p.display, per }) : p.display;
}

/** "Monthly" / "Yearly" (the interval as the plan card and the picker's switch say it). */
export function intervalLabel(i: CloudInterval): string {
  return i === 'yearly' ? t('shared.paywall.interval.yearly') : t('shared.paywall.interval.monthly');
}

/** "Pro · Monthly" (the plan card's title). */
export function planTitle(name: string, interval: CloudInterval): string {
  return `${name} · ${intervalLabel(interval)}`;
}

/** The yearly plan's saving next to its switch: "2 months free" (ten months' price for twelve). */
export const YEARLY_SAVING = '2 months free';

/** Said next to Open desktop: watching keeps the computer awake (no hours are spent: plans have no limit). */
export const WATCHING_KEEPS_AWAKE = 'Watching keeps it awake';

/**
 * Strings both apps show, in the interface's language (the backend says some of them in English: `YEARLY_SAVING`,
 * `WATCHING_KEEPS_AWAKE`, `DROP_SEAT_QUESTION`).
 */
export type CloudTextKey = 'yearlySaving' | 'watchingKeepsAwake' | 'onHold' | 'exportOnly' | 'membersLabel' | 'fitsYourTeam'
  | 'teamLoginsTermsNote' | 'teamLoginsMemberNote' | 'addComputer' | 'addAComputer' | 'dropSeatQuestion' | 'creditName' | 'creditNote' | 'creditSharedNote' | 'creditEnded';
export function cloudText(key: CloudTextKey): string {
  if (key === 'onHold') return t('shared.cloud.onHold', { days: keepDaysText(CLOUD_KEEP_DAYS) });
  if (key === 'exportOnly') return t('shared.cloud.exportOnly', { days: keepDaysText(CLOUD_ENDED_KEEP_DAYS) });
  return t(`shared.cloud.${key}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Hours

/** Seconds as hours with at most one decimal ("37.5", "100", "0.3"); whole hours have none. */
export function formatHours(seconds: number): string {
  const h = Math.max(0, seconds) / 3600;
  const rounded = Math.round(h * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** A day and month, in the user's language ("3 Dec"), with the year only when it isn't this one. */
export function shortDate(ts: number, now = Date.now(), locale?: string): string {
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  try {
    return d.toLocaleDateString(locale ?? intlLocale(), { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  } catch {
    return d.toDateString();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The computer's state

/** how long a computer stopped on hold (a payment that didn't go through) is kept before it is deleted (the backend's `retention.keepDays`) */
export const CLOUD_KEEP_DAYS = 1;
/** how long a computer stopped by an ended plan is kept before it is deleted (the backend's `retention.endedKeepDays`) */
export const CLOUD_ENDED_KEEP_DAYS = 1;
/** "one day", "7 days" */
export const keepDaysText = (days: number): string => tn('shared.cloud.keepDays', days);

/**
 * One line for the computer's state, or '' while it works (`ok`). `host: 'self'` (`CloudInfo.host`): a person's own
 * server, paused while their plans have no place for it; nothing on it is ever deleted, so its line says only that.
 */
export function cloudStateText(state: CloudState, o: { host?: string } = {}): string {
  if (state !== 'ok' && o.host === 'self') return t('shared.server.pausedReply');
  switch (state) {
    case 'ok': return '';
    case 'on-hold': return cloudText('onHold');
    case 'export-only': return cloudText('exportOnly');
  }
}

/** A short title for the state ("Payment on hold"), for a computer's card or its chat's notice; a person's own server's is Paused. */
export function cloudStateTitle(state: CloudState, o: { host?: string } = {}): string {
  if (state !== 'ok' && o.host === 'self') return t('shared.server.paused');
  switch (state) {
    case 'ok': return '';
    case 'on-hold': return t('shared.cloud.onHoldTitle');
    case 'export-only': return t('shared.cloud.exportOnlyTitle');
  }
}

/** "Changes to Starter on 3 Dec" (a scheduled downgrade), for the plan card. */
export function scheduledChangeText(planName: string, interval: CloudInterval, at: number, now = Date.now()): string {
  return t('shared.cloud.changesTo', { plan: planTitle(planName, interval), date: shortDate(at, now) });
}

/** The notice listing the routines that didn't run while the computer was paused (payment on hold), once it is back. */
export function skippedRoutinesText(names: readonly string[]): string {
  const list = [...new Set(names)];
  if (!list.length) return '';
  const quoted = list.slice(0, 6).map((n) => t('shared.tool.quoted', { text: n }));
  const shown = quoted.join(t('shared.list.separator'));
  const all = list.length > 6 ? tn('shared.cloud.andMore', list.length - 6, { names: shown }) : shown;
  return tn('shared.cloud.skippedRoutines', list.length, { names: all });
}

/** A cloud bot's notice, with only its name and the kind: "Ada finished", "Ada needs you", "Ada couldn’t finish". */
export function cloudNoticeTitle(kind: PushKind, botName: string): string {
  switch (kind) {
    case 'done': return t('shared.cloud.notice.done', { bot: botName });
    case 'needs-you': return t('shared.cloud.notice.needsYou', { bot: botName });
    case 'failed': return t('shared.cloud.notice.failed', { bot: botName });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Work plans and teams: the price is the plan's base (the first member included) plus a price per extra member, both from
// the backend's catalog (Dodo's products), so the apps compute a team's price only by adding what the catalog says.

/** The rules every team runs by (the website and the account pages say them too). */
export const TEAM_RULES = [
  'The person who buys the plan is the first admin.',
  'Admins invite and remove people, choose the plan and manage billing.',
  'Members use the team’s bots, routines and apps, but can’t change the plan or billing.',
  'Everyone signs in with their own email.',
  'Someone removed loses access at once; what they made stays with the team.',
] as const;

/** A member count within what any team may have (2–30), whole. */
export function clampMembers(n: number): number {
  if (!Number.isFinite(n)) return CLOUD_TEAM_MEMBERS.default;
  return Math.min(CLOUD_TEAM_MEMBERS.max, Math.max(CLOUD_TEAM_MEMBERS.min, Math.round(n)));
}

/** Whether a Work plan takes this many people. */
export function fitsMembers(plan: Pick<CloudWorkCatalogPlan, 'maxMembers' | 'minMembers'>, members: number): boolean {
  return members <= plan.maxMembers && members >= plan.minMembers;
}

const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'HUF', 'TWD', 'UGX', 'XAF', 'XOF']);
const SYMBOL: Record<string, string> = { USD: '$', INR: '₹', EUR: '€', GBP: '£', JPY: '¥', AUD: 'A$', CAD: 'C$', SGD: 'S$' };
/** "3040" → "3,040" (the integer part grouped in threes; the fraction left as is) */
export function groupThousands(text: string): string {
  const [int, frac] = text.split('.');
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}
/** An amount in a currency's minor unit as the backend shows prices ("$79", "$12.50", "₹999", "$3,040"). */
export function moneyText(amount: number, currency: string): string {
  const cur = currency.toUpperCase();
  const major = ZERO_DECIMAL.has(cur) ? amount : amount / 100;
  const text = groupThousands(Number.isInteger(major) ? String(major) : major.toFixed(2));
  const sym = SYMBOL[cur];
  return sym ? `${sym}${text}` : `${text} ${cur}`;
}

/**
 * A Work plan's price for a team of this many people at an interval: base (the first member included) + each member after it × per member, from the
 * catalog's own prices. Undefined while either isn't on sale, or when they disagree on currency.
 */
export function workPrice(plan: Pick<CloudWorkCatalogPlan, 'base' | 'perMember'>, members: number, interval: CloudInterval): CloudPrice | undefined {
  const base = plan.base[interval], per = plan.perMember[interval];
  if (!base || !per || base.currency !== per.currency) return undefined;
  const amount = base.amount + per.amount * cloudPaidSeats(members);
  return { amount, currency: base.currency, display: moneyText(amount, base.currency), interval: base.interval, taxInclusive: base.taxInclusive };
}

/** "Up to 5 members" (a Work plan's limit; the paywall greys a plan too small for the team and says it on its button). */
export function upToMembersText(max: number): string {
  return tn('shared.cloud.upToMembers', max);
}

/** "5 people" / "1 person" for the stepper and the plan cards. */
export function peopleText(n: number): string {
  return tn('shared.paywall.people', n);
}

/** "3 of 5 seats used" for the team card. */
export function seatsText(used: number, seats: number): string {
  return tn('shared.cloud.seatsUsed', seats, { used });
}

/** "Admin" / "Member". */
export function teamRoleText(role: CloudTeamRole): string {
  return role === 'admin' ? t('shared.cloud.role.admin') : t('shared.cloud.role.member');
}

/** What a role may do, one line under it. */
export function teamRoleNote(role: CloudTeamRole): string {
  return role === 'admin' ? t('shared.cloud.role.adminNote') : t('shared.cloud.role.memberNote');
}

/** "Seats go down to 3 on 3 Dec" (fewer seats wait for the renewal). */
export function scheduledSeatsText(seats: number, at: number, now = Date.now()): string {
  return t('shared.cloud.seatsDown', { count: seats, date: shortDate(at, now) });
}

/**
 * How a team's computer signs agents in (a team admin's setting, `CloudTeam.logins` / `CloudInfo.logins`): each
 * person's own, or one shared set. The options as the apps show them, in this order.
 */
export const TEAM_LOGINS_OPTIONS: readonly { id: CloudTeamLogins; title: string; description: string }[] = [
  { id: 'own', title: 'Each person uses their own', description: 'Everyone signs in to Claude Code, Codex and the rest as themselves. Their bots use their logins, keys, Vault and connected apps, and nobody sees anyone else’s.' },
  { id: 'shared', title: 'Shared for the whole team', description: 'An admin signs in once. Everyone’s bots use those logins; members can use them but never see or export the secrets.' },
] as const;
/** `TEAM_LOGINS_OPTIONS` in the interface's language */
export const teamLoginsOptions = (): { id: CloudTeamLogins; title: string; description: string }[] =>
  TEAM_LOGINS_OPTIONS.map((o) => ({ id: o.id, title: t(`shared.cloud.logins.${o.id}.title`), description: t(`shared.cloud.logins.${o.id}.description`) }));
/** "Each person uses their own" / "Shared for the whole team" */
export function teamLoginsText(logins: CloudTeamLogins): string {
  return t(`shared.cloud.logins.${logins === 'shared' ? 'shared' : 'own'}.title`);
}
/**
 * Whose logins a bot uses, one line for the bot's editor and row on a team's computer: "Uses ada@acme.com’s logins",
 * "Uses the team’s logins", "Uses no one’s logins yet" (a bot nobody owns on "each person uses their own").
 */
export function botLoginsText(logins: CloudTeamLogins, owner?: { email: string }): string {
  if (logins === 'shared') return t('shared.cloud.botLogins.team');
  return owner ? t('shared.cloud.botLogins.owner', { email: owner.email }) : t('shared.cloud.botLogins.none');
}

/**
 * A team's tile colour, from its name (the tile wears AppuBot's mark on it, `APP_MARK`): the same team, the same colour
 * on the desktop and the phone. No orange, red or amber: those would read as the app's own orange.
 */
export const TEAM_TINTS = ['#3a6ff7', '#14a37f', '#8f5cf6', '#2b9bd8', '#c2417a', '#5856d6', '#5f6f84'] as const;
export function teamTint(name: string): string {
  // keyed on the bare name, so "Acme" and its label "Acme Cloud Computer" (or the older "Acme’s Computer", "Acme Cloud")
  // get the same colour
  const bare = name.trim().toLowerCase();
  const key = bare.replace(/(\s+cloud\s+computer|\s*cloud|[’']s?\s+computer)$/, '') || bare;
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TEAM_TINTS[h % TEAM_TINTS.length]!;
}

/** "Sarthak’s", "Bots’": a name's possessive, as the apps write device names ("Sarthak’s iPhone"). */
export function possessive(name: string): string {
  const n = name.trim();
  return /s$/i.test(n) ? `${n}’` : `${n}’s`;
}

/** The first word of a person's name ("Sarthak" from "Sarthak Gupta"), or '' when there is none. */
export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0]?.slice(0, 40) ?? '';
}

/**
 * What every app calls an AppuBot computer in short UI (the owner's call, 2026-11-06, replacing "Sarthak’s Computer"):
 * the person's own is "Sarthak’s Cloud Computer" from their account's name ("My Cloud Computer" without one), a team's
 * is "Acme Cloud Computer" (the team's name as it is, no possessive; "Team Cloud Computer" without a name). Both wear a
 * cloud icon (a team's tinted with `teamTint`), beside the Macs and PCs, which go by their own names ("Sarthak’s
 * MacBook Pro", `macDisplayName`). Display only: stored names stay as they are (a team's is "Acme" and its rename field
 * edits just that). Used by the switchers, plan cards, the Team page's title, pickers, notifications, the screen viewer
 * and the backend's default name for a new computer; sentences that read badly with a long name keep plain words
 * ("your cloud computer", "this Mac"), and sentences about the team as a group keep the bare name ("Remove from Acme").
 */
export function computerDisplayName(of: { team: string | null | undefined } | { person: string | null | undefined }): string {
  if ('team' in of) {
    const n = of.team?.trim() ?? '';
    // a team already named "Acme Cloud" isn't doubled
    return n ? `${n.replace(/\s+cloud$/i, '') || n} Cloud Computer` : 'Team Cloud Computer';
  }
  const first = firstName(of.person);
  return first ? `${possessive(first)} Cloud Computer` : 'My Cloud Computer';
}

/**
 * A Mac's or PC's name as Finder and AirDrop show it (macOS's ComputerName, "Sarthak’s MacBook Pro"), from what the
 * computer reports; a bare network host name ("Sarthaks-MacBook-Pro.local") is made readable ("Sarthaks MacBook Pro"),
 * and nothing at all is `fallback` ("This Mac").
 */
export function macDisplayName(name: string | null | undefined, fallback: string): string {
  let n = (name ?? '').trim().replace(/\.(local|lan|home|localdomain)\.?$/i, '');
  // a host name has no spaces: its hyphens stood for them
  if (n && !/\s/.test(n) && /-/.test(n)) n = n.replace(/-+/g, ' ').trim();
  return n.slice(0, 80) || fallback;
}

/** words a Mac's or PC's own name ends in once its owner's name is left off ("MacBook Pro", "Mac mini", "ThinkPad") */
const DEVICE_WORD = /^(mac|macbook|imac|pc|laptop|desktop|computer|thinkpad|surface|xps|dell|hp|lenovo|asus|acer|framework|ubuntu|linux|windows|workstation)\b/i;

/**
 * A computer's name and its shorter forms, longest first, for a label that has only so much room (the switchers' pill
 * at the top; their menus always show it in full). "Sarthak’s Cloud Computer" → "Sarthak’s Cloud" → "Cloud", "Acme
 * Cloud Computer" → "Acme Cloud" → "Cloud"; a Mac or PC named for its owner ("Sarthak’s MacBook Pro", or "Sarthaks MacBook Pro" from a
 * host name) → "MacBook Pro" → "MacBook" → "Mac". A label shows the first that fits and truncates the last.
 */
export function computerNameSteps(name: string): string[] {
  const full = name.trim();
  const steps = [full];
  const cloud = full.match(/^(.+\sCloud)\s+Computer$/i);
  // where even that is too long, the one word that says what it is (never the name cut off with "…")
  if (cloud) steps.push(cloud[1]!, 'Cloud');
  else {
    // "Sarthak’s MacBook Pro", "James’ PC"; "Sarthaks MacBook Pro" (a host name's possessive lost its apostrophe) only
    // before a device's name of two words or more, so "Atlas MacBook" stays itself
    const own = full.match(/^\S+?(?:[’']s|s[’']|s)\s+(.+)$/);
    const marked = /[’']/.test(full.split(/\s/)[0]!);
    if (own && (marked || (DEVICE_WORD.test(own[1]!) && /\s/.test(own[1]!)))) steps.push(own[1]!);
    // and where even the device's name is too long, down to the one word that says what it is: "MacBook Air" →
    // "MacBook" → "Mac" (never the name cut off with "…")
    const device = steps[steps.length - 1]!;
    if (DEVICE_WORD.test(device)) {
      const first = device.split(/\s+/)[0]!;
      steps.push(first);
      if (/^(macbook|imac)$/i.test(first)) steps.push('Mac');
    }
  }
  return steps.filter((s, i) => s && steps.indexOf(s) === i);
}

/** The switcher's row for someone without a computer of their own (it opens the plans). */
export const ADD_COMPUTER_LABEL = 'Add a cloud computer';

/** "Invited · expires 18 Nov" for an open invite's row. */
export function inviteStatusText(expiresAt: number, now = Date.now()): string {
  return expiresAt < now ? t('shared.cloud.inviteExpired') : t('shared.cloud.invited', { date: shortDate(expiresAt, now) });
}

/** The removal confirm's question (desktop, web, phone). */
export const DROP_SEAT_QUESTION = 'Also drop their seat?';

/** What dropping the seat of someone leaving (or an invite taken back) would do, or why it can't. */
export interface SeatDropOffer {
  /** the question is asked (default on) */
  offer: boolean;
  /** seats at the renewal before and after */
  from: number; to: number;
  /** when it applies: the next billing date (or the date of the change already waiting) */
  at?: number;
  /** the team's price from then on, when the catalog's prices are known (never on the phone) */
  price?: CloudPrice;
  /** "5 → 4 seats: $89 a month from 13 Nov"; without a price "5 → 4 seats from 13 Nov" */
  text: string;
  /** why it isn't offered */
  reason?: string;
}

/**
 * Dropping one seat when someone is removed or an invite is taken back (owner decision 2026-11-04): a seat decrease
 * at the next billing date, on top of a change already waiting (its plan and interval kept, one seat fewer). Not
 * offered below the team's least seats, below the people and open invites left after this one goes, or while the
 * plan can't change (a payment due, or set to end). `work` is the catalog's Work plans, for the price (the phone
 * passes none: it shows no prices). The backend applies the same rule.
 */
export function seatDropOffer(
  team: Pick<CloudTeam, 'seats' | 'scheduledSeats' | 'used' | 'minMembers' | 'subscription'>,
  work?: readonly Pick<CloudWorkCatalogPlan, 'id' | 'base' | 'perMember'>[] | null,
  now = Date.now(),
): SeatDropOffer {
  const sub = team.subscription;
  const from = team.scheduledSeats ?? sub?.scheduledChange?.seats ?? team.seats ?? sub?.seats ?? 0;
  const to = from - 1;
  const no = (reason: string): SeatDropOffer => ({ offer: false, from, to, text: '', reason });
  if (!sub) return no(t('shared.cloud.seatDrop.noPlan'));
  if (sub.status !== 'active') return no(t('shared.cloud.seatDrop.unpaid'));
  if (sub.cancelAtPeriodEnd) return no(t('shared.cloud.seatDrop.ending'));
  if (to < team.minMembers) return no(tn('shared.cloud.seatDrop.min', team.minMembers));
  const left = Math.max(0, team.used - 1);
  if (to < left) return no(tn('shared.cloud.seatDrop.inUse', left));
  const at = sub.scheduledChange?.at ?? sub.periodEnd;
  const planId = sub.scheduledChange?.plan ?? sub.plan;
  const interval = sub.scheduledChange?.interval ?? sub.interval;
  const plan = work?.find((p) => p.id === planId);
  const price = plan ? workPrice(plan, to, interval) : undefined;
  const date = shortDate(at, now);
  return { offer: true, from, to, at, ...(price ? { price } : {}), text: price ? t('shared.cloud.seatDrop.textPrice', { from, to, price: priceText(price), date }) : t('shared.cloud.seatDrop.text', { from, to, date }) };
}

// ---------------------------------------------------------------------------------------------------------------
// Included Claude credit: "AppuBot AI (included Claude credit)", a limited-time launch
// bonus of a quarter of the plan's price every month in whole dollars, spent by bots on the AppuBot AI agent through
// the backend. The same words on the desktop (Settings › Cloud, the chat's notice once it can't be spent) and the phone
// (the account screen: usage, never a price to buy). Money in whole dollars only: no cents anywhere.

/** the AppuBot AI agent (a Claude Code profile the included credit runs) */
export const isAppubotAi = (providerId: string | undefined): boolean => providerId === APPUBOT_AI_PROVIDER_ID;

type CreditLike = Pick<CloudCredit | CloudCreditStatus, 'budgetCents' | 'usedCents' | 'currency' | 'resetsAt' | 'exhausted' | 'ended'>;

/** whole dollars: the budget to the nearest one (it is whole already), what is used rounded down (so "$12 of $12" means it is really spent) */
function creditMoney(c: Pick<CreditLike, 'budgetCents' | 'usedCents' | 'currency'>): { used: string; budget: string } {
  const budget = Math.round(c.budgetCents / 100) * 100;
  const used = Math.floor(Math.min(c.usedCents, c.budgetCents) / 100) * 100;
  return { used: moneyText(used, c.currency), budget: moneyText(budget, c.currency) };
}

/** "$7 of $12 used" (Settings › Cloud beside the bar; "$12 used up" when it is, "Ended" once the bonus has) */
export function creditAmount(c: CreditLike): string {
  if (c.ended) return t('shared.cloud.credit.ended');
  const m = creditMoney(c);
  return c.exhausted ? t('shared.cloud.credit.usedUp', { budget: m.budget }) : t('shared.cloud.credit.used', { used: m.used, budget: m.budget });
}

/** "Claude included: $7 of $12 used, resets on Dec 5" (the phone's account screen, Settings › Cloud) */
export function creditLine(c: CreditLike, now = Date.now(), locale?: string): string {
  if (c.ended) return t('shared.cloud.credit.lineEnded', { name: cloudText('creditName') });
  return t('shared.cloud.credit.line', { name: cloudText('creditName'), amount: creditAmount(c), date: shortDate(c.resetsAt, now, locale) });
}

/** how far along the month's credit is, 0..1 (for a bar) */
export function creditFraction(c: Pick<CreditLike, 'budgetCents' | 'usedCents' | 'ended'>): number {
  if (c.ended) return 1;
  return c.budgetCents > 0 ? Math.min(1, Math.max(0, c.usedCents / c.budgetCents)) : 1;
}

/** the chat's notice while the chat's agent is AppuBot AI and the credit can't be spent: the month's is used up, or the bonus has ended */
export function creditNotice(c: CreditLike, now = Date.now(), locale?: string): { title: string; detail: string } {
  if (c.ended) return { title: t('shared.cloud.credit.endedTitle'), detail: t('shared.cloud.credit.endedDetail') };
  return { title: t('shared.cloud.credit.usedUpTitle'), detail: t('shared.cloud.credit.usedUpDetail', { date: shortDate(c.resetsAt, now, locale) }) };
}

/** what `agentSetupNotice` needs of `CloudInfo.agentSetup` */
export interface AgentSetupLike { providerId: string; state: 'installing' | 'retrying' | 'failed'; attempt: number; retryAt?: number; error?: string }

/** whether a chat on `providerId` runs Claude Code's own CLI (Claude Code, its profiles, AppuBot AI): what the setup is for */
export function runsOnClaudeCode(providerId: string | undefined): boolean {
  return !!providerId && (providerId === 'claude-code' || providerId.startsWith('claude-code@'));
}

/**
 * The chat's notice while an AppuBot Cloud computer sets Claude Code up by itself (its first start: the launch bonus's
 * AppuBot AI runs on it) and the chat runs on Claude; null otherwise. `retry`: the apps offer Try again (it gave up).
 */
export function agentSetupNotice(setup: AgentSetupLike | undefined, providerId: string | undefined, now = Date.now()): { title: string; detail: string; tone: 'info' | 'attention'; busy: boolean; retry: boolean } | null {
  if (!setup || !runsOnClaudeCode(providerId)) return null;
  if (setup.state === 'failed') {
    return { title: t('shared.cloud.setup.failedTitle'), detail: t('shared.cloud.setup.failedDetail'), tone: 'attention', busy: false, retry: true };
  }
  if (setup.state === 'retrying') {
    const secs = setup.retryAt ? Math.max(0, Math.ceil((setup.retryAt - now) / 1000)) : 0;
    return { title: t('shared.cloud.setup.title'), detail: secs > 0 ? t('shared.cloud.setup.retryIn', { count: secs }) : t('shared.cloud.setup.retryNow'), tone: 'info', busy: true, retry: false };
  }
  return { title: t('shared.cloud.setup.title'), detail: t('shared.cloud.setup.installing'), tone: 'info', busy: true, retry: false };
}
