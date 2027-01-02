/**
 * A cloud plan in Settings › Agents › Add (planStore.ts): connected (the account and tier, Disconnect), needing a new
 * sign-in (Reconnect), or to sign in, in numbered steps that are there as soon as it is pressed (SignInSteps.tsx). One the account's plan doesn't have (`locked`) shows its Sign in locked; connected
 * before, it can still be disconnected.
 */
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PlanId, PlanOption, PlanSignIn } from '@appubot/protocol';
import { Badge, Button, SETTINGS_CARD, Spinner, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { LockedButton, LockedMark } from '../billing/Locked';
import { SignInSteps } from './SignInSteps';
import { PLAN_NAMES, cancelPlanSignIn, disconnectPlan, loadPlans, sendPlanCode, signInPlan, usePlans } from './planStore';

interface Actions { at: HTMLElement | null; formId: string; onCancel: () => void }

function Footer({ actions, children }: { actions: Actions; children?: ReactNode }) {
  const tr = useT();
  if (!actions.at) return null;
  return createPortal(<><Button variant="ghost" onClick={actions.onCancel}>{tr('common.cancel')}</Button>{children}</>, actions.at);
}

export function PlanPane({ plan, actions }: { plan: PlanId; actions: Actions }) {
  const tr = useT();
  const option = usePlans((s) => s.view?.plans.find((p) => p.plan === plan));
  const loaded = usePlans((s) => !!s.view);
  const loadError = usePlans((s) => s.error);
  const signIn = usePlans((s) => (s.signIn?.plan === plan ? s.signIn : null));
  const busy = usePlans((s) => !!s.busy[plan]);
  const failed = usePlans((s) => s.failed[plan]);
  const starting = usePlans((s) => s.starting === plan);
  useEffect(() => { void loadPlans(); }, []);

  if (!loaded) {
    return loadError
      ? <><p className="selectable text-ui text-danger">{loadError}</p><Footer actions={actions}><Button variant="outline" onClick={() => void loadPlans()}>{tr('cloud.tryAgain')}</Button></Footer></>
      : <><div className="flex justify-center py-6"><Spinner size={18} /></div><Footer actions={actions} /></>;
  }
  if (!option || (!option.available && !option.connection)) {
    return <><p className="text-ui text-muted">{tr('brain.plan.unavailable')}</p><Footer actions={actions} /></>;
  }
  const c = option.connection;
  const following = starting || !!signIn && (signIn.state === 'starting' || signIn.state === 'waiting');
  const ended = signIn && (signIn.state === 'failed' || signIn.state === 'expired');
  if (following) return <SignIn plan={plan} signIn={starting ? null : signIn} actions={actions} busy={busy} failed={failed} />;
  if (option.locked && !c) return <Footer actions={actions}><LockedButton variant="primary">{tr('brain.plan.signIn')}</LockedButton></Footer>;
  if (c) return <Connected option={option} actions={actions} busy={busy} onReconnect={() => void signInPlan(plan)} />;
  return (
    <div className="flex flex-col gap-3">
      {ended ? <p className="selectable text-ui text-danger">{signIn?.message ?? (signIn?.state === 'expired' ? tr('brain.plan.expired') : tr('brain.plan.failed'))}</p> : null}
      {failed ? <p className="selectable text-ui text-danger">{failed}</p> : null}
      {!ended && !failed ? <p className="text-ui text-muted">{tr('brain.plan.kept', { name: PLAN_NAMES[plan] })}</p> : null}
      <Footer actions={actions}>
        <Button variant="primary" loading={busy} disabled={!option.available} onClick={() => void signInPlan(plan)}>{ended || failed ? tr('cloud.tryAgain') : tr('brain.plan.signIn')}</Button>
      </Footer>
    </div>
  );
}

function Connected({ option, actions, busy, onReconnect }: { option: PlanOption; actions: Actions; busy: boolean; onReconnect: () => void }) {
  const tr = useT();
  const c = option.connection!;
  const reconnect = c.state === 'reconnect';
  return (
    <div className="flex flex-col gap-3">
      <div className={cn(SETTINGS_CARD, 'flex items-center gap-3 px-4 py-3')}>
        <div className={cn('flex min-w-0 flex-1 flex-col gap-0.5', option.locked && 'opacity-60')}>
          <span className="selectable truncate text-copy font-medium text-fg">{c.account ?? PLAN_NAMES[option.plan]}</span>
          {c.tier ? <span className="truncate text-note text-muted">{c.tier}</span> : null}
        </div>
        {option.locked ? <LockedMark size={15} /> : reconnect ? <Badge tone="warning" className="shrink-0">{tr('brain.plan.signInAgain')}</Badge> : <Badge tone="success" className="shrink-0">{tr('agents.registry.added')}</Badge>}
      </div>
      <Footer actions={actions}>
        <Button variant="outline" loading={busy && !reconnect} onClick={() => void disconnectPlan(option.plan)}>{tr('brain.plan.disconnect')}</Button>
        {option.locked ? <LockedButton variant="primary">{tr('brain.plan.reconnect')}</LockedButton> : reconnect && option.available ? <Button variant="primary" loading={busy} onClick={onReconnect}>{tr('brain.plan.reconnect')}</Button> : null}
      </Footer>
    </div>
  );
}

/** the sign-in in its steps; cancelled, the dialog is closed at once and the rest is done behind it */
function SignIn({ plan, signIn, actions, busy, failed }: { plan: PlanId; signIn: PlanSignIn | null; actions: Actions; busy: boolean; failed: string | undefined }) {
  return (
    <SignInSteps
      shown={{ plan, url: signIn?.url, code: signIn?.code, codeBack: !!signIn?.codeBack, refused: failed ?? signIn?.message, sending: busy && !!signIn?.url }}
      onSend={(code) => (signIn ? sendPlanCode(signIn, code) : Promise.resolve(false))}
      bottom={(send) => <Footer actions={{ ...actions, onCancel: () => { cancelPlanSignIn(); actions.onCancel(); } }}>{send}</Footer>}
    />
  );
}
