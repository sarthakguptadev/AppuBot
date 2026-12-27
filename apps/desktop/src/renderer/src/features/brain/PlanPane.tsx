/**
 * A cloud plan in Settings › Agents › Add (planStore.ts): connected (the account and tier, Disconnect), needing a new
 * sign-in (Reconnect), or to sign in: a link, and a code to enter there (ChatGPT, Copilot, Grok) or to paste back here
 * (Claude); Cursor's link needs none. One the account's plan doesn't have (`locked`) shows its Sign in locked; connected
 * before, it can still be disconnected.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PlanId, PlanOption, PlanSignIn } from '@appubot/protocol';
import { Check, Copy, ExternalLink } from '../../components/ui/icons';
import { Badge, Button, Field, Input, SETTINGS_CARD, Spinner, cn } from '../../components/ui';
import { native } from '../../lib/native';
import { useT } from '../../lib/i18n';
import { LockedButton, LockedMark } from '../billing/Locked';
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
  const following = !!signIn && (signIn.state === 'starting' || signIn.state === 'waiting');
  const ended = signIn && (signIn.state === 'failed' || signIn.state === 'expired');
  if (following) return <SignIn signIn={signIn} actions={actions} busy={busy} failed={failed} />;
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

function SignIn({ signIn, actions, busy, failed }: { signIn: PlanSignIn; actions: Actions; busy: boolean; failed: string | undefined }) {
  const tr = useT();
  const { url, code, codeBack } = signIn;
  const [copied, setCopied] = useState(false);
  const [pasted, setPasted] = useState('');
  const send = async (): Promise<void> => { if (pasted.trim() && (await sendPlanCode(signIn, pasted.trim()))) setPasted(''); };
  const refused = failed ?? signIn.message;
  return (
    <div className="flex flex-col items-center gap-3 py-1">
      {code ? <div className="selectable ab-pill rounded-control-lg bg-surface-2 px-5 py-3 font-mono text-heading tracking-[0.12em] text-fg">{code}</div> : url ? null : <Spinner size={18} />}
      {url ? (
        <>
          <div className="flex items-center gap-2">
            {code ? <Button size="sm" variant="outline" icon={copied ? Check : Copy} onClick={() => { void navigator.clipboard.writeText(code); setCopied(true); }}>{copied ? tr('cloud.agents.copied') : tr('cloud.agents.copyCode')}</Button> : null}
            <Button size="sm" variant="primary" icon={ExternalLink} onClick={() => void native().openExternal(url)}>{tr('cloud.agents.openLink')}</Button>
          </div>
          <p className="selectable line-clamp-2 text-center text-note break-all text-muted">{url}</p>
        </>
      ) : null}
      {codeBack ? (
        <form className="flex w-full items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <Field label={tr('cloud.agents.codeField')} className="flex-1">
            <Input autoFocus autoComplete="off" spellCheck={false} className="font-mono" value={pasted} onChange={(e) => setPasted(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" loading={busy} disabled={!pasted.trim()}>{tr('cloud.signIn.button')}</Button>
        </form>
      ) : (
        <p className="flex items-center gap-2 text-note text-muted"><Spinner size={12} /> {code || !url || signIn.plan !== 'claude' ? tr('cloud.agents.waitingApprove') : null}</p>
      )}
      {refused ? <p className="selectable text-center text-ui text-danger">{refused}</p> : null}
      <Footer actions={{ ...actions, onCancel: () => { void cancelPlanSignIn(); actions.onCancel(); } }} />
    </div>
  );
}
