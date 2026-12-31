/** The Usage page's cards that come from neither the credits nor a plan's windows: the Claude included with a cloud plan, and what a custom agent answered to its usage command. */
import type { CloudAccountView, CloudCredit, Provider, ProviderLimits } from '@appubot/protocol';
import { computerDisplayName, type UsageCard } from '@appubot/chat-core';
import { t } from '../../lib/i18n';
import { cloudPhase, computerAsView, creditFact, extraComputers, teamAsView, type CloudPhase } from '../cloud/cloudView';

const over = (phase: CloudPhase): boolean => phase === 'export-only' || phase === 'suspended';

/**
 * The Claude included with each of the person's cloud computers and of the teams they manage, one card each: the
 * person's first by its name alone, the others with theirs. `shared`: a shared cloud is on screen, so only its own.
 */
export function bonusCards(view: CloudAccountView | null | undefined, shared: string | undefined, now = Date.now()): UsageCard[] {
  if (!view?.signedIn) return [];
  const card = (id: string, name: string | undefined, credit: CloudCredit | undefined): UsageCard[] => {
    if (!credit) return [];
    const { value, fraction, sub } = creditFact(credit, now);
    const out = credit.exhausted || !!credit.ended || fraction >= 1;
    return [{
      id: `bonus:${id}`, title: [name, t('shared.limit.launchBonus')].filter(Boolean).join(' · '), line: `${value} · ${sub}`,
      ...(credit.ended ? {} : { used: out ? 100 : Math.min(99, Math.round(fraction * 100)) }), tone: out ? 'out' : 'ok',
    }];
  };
  const teams = (view.teams ?? []).filter((x) => x.team.canManage && x.team.plan && !over(cloudPhase(teamAsView(view, x))) && (!shared || x.team.id === shared));
  return [
    ...(shared ? [] : [
      ...(view.account?.subscription && !over(cloudPhase(view)) ? card('own', undefined, view.computer?.credit) : []),
      ...extraComputers(view).flatMap((c) => (c.subscription && !over(cloudPhase(computerAsView(view, c))) ? card(c.id, c.name, c.computer?.credit) : [])),
    ]),
    ...teams.flatMap((x) => card(x.team.id, computerDisplayName({ team: x.team.name }), x.computer?.credit)),
  ];
}

/** What each custom agent that is on and signed in last answered to its usage command, in the agents' order. */
export function answerCards(limits: readonly ProviderLimits[], providers: readonly Provider[]): UsageCard[] {
  return providers.flatMap((p) => {
    if (!p.usageCommand || p.enabled === false || p.auth?.state === 'logged_out') return [];
    const text = limits.find((l) => l.providerId === p.id)?.text?.trim();
    return text ? [{ id: `answer:${p.id}`, title: p.name, line: text, tone: 'ok' as const }] : [];
  });
}
