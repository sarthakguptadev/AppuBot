import { useEffect, useState } from 'react';
import { Download, Globe, KeyRound, LogIn, LogOut, MoreHorizontal, RefreshCw, Terminal } from '../../components/ui/icons';
import type { AuthMethod, Provider } from '@appubot/protocol';
import { deviceSignIn, providerLogin, signsInHere } from '@appubot/chat-core';
import { Badge, Button, Menu, cn, type MenuItem } from '../../components/ui';
import { call, confirm } from '../../lib/actions';
import { terminalLabel } from '../../lib/platform';
import { machineParams, t, useT } from '../../lib/i18n';
import { LockedButton } from '../billing/Locked';
import { useThisComputer } from '../cloud/thisComputer';
import { pushToast, setState, ui } from '../../lib/store';
import { pushDone } from '../../lib/done';

import { KeysDialog } from './KeysDialog';
import { refreshCatalog } from './useChoices';
import { CloudLoginButton, CloudSignInDialog, SignInDialog } from '../cloud/CloudAgentLogin';
import { useCloudLink } from '../cloud/cloudClient';
import { pressedHere } from '../../lib/said';

export { ProviderLogo, ProviderMark } from './providerLogos';

/**
 * Re-check install, version and login (all agents, or `ids`); the list comes back whole. `signIn` also starts those of
 * `ids` that can't be asked whether they are signed in, to see.
 */
export async function refreshProviders(ids?: string[], signIn = false): Promise<void> {
  const list = await call('providers.refresh', ids ? { ids, ...(signIn ? { signIn } : {}) } : {}, { errorTitle: t('agents.refreshFailed') });
  if (list) setState({ providers: list });
}

/**
 * The status on the name line: "Logged in · s***@example.com · Max" (green), "Not logged in" (amber), "Not installed",
 * "Installed" when the login can't be told, "Error".
 */
export function ProviderStatusBadge({ provider, className }: { provider: Provider; className?: string }) {
  const v = providerLogin(provider);
  const text = (v.kind === 'logged_in' || v.kind === 'logged_out') && v.detail ? `${v.label} · ${v.detail}` : v.label;
  return (
    <Badge tone={v.tone} className={cn('min-w-0', className)}>
      <span className="truncate" title={v.detail ? `${v.label} · ${v.detail}` : undefined}>{text}</span>
    </Badge>
  );
}

/**
 * The row's actions (its status is ProviderStatusBadge): Install when missing; Log in when logged out (quieter when
 * the login can't be told), a menu of its logins when it has several; a login that is a key opens `KeysDialog`. Then, in
 * the same place in every row, a ⋯ menu: when logged in, Log in again, Log out if the agent can be signed out from here
 * and Remove saved key; in all, Check again, which also starts an agent that can't be asked whether it is signed in, to
 * see, and the row's own (`more`). `compact` (onboarding's agent cards) keeps only Install / Log in. An agent the account's plan doesn't have (`locked`) keeps
 * its sign-out, and its Log in opens the plans.
 */
export function ProviderActions({ provider: p, className, compact, more = [] }: { provider: Provider; className?: string; compact?: boolean; more?: MenuItem[] }) {
  const tr = useT();
  const [busy, setBusy] = useState<'install' | 'auth' | 'refresh' | null>(null);
  /** on the cloud computer an install goes straight on into the sign-in (one press) */
  const [signIn, setSignIn] = useState(false);
  const [keysFor, setKeysFor] = useState<AuthMethod | null>(null);
  /** this computer's agent signing in to its account in the app (`SignInDialog`), with the login it runs */
  const [hereFor, setHereFor] = useState<{ method: AuthMethod | undefined } | null>(null);
  const v = providerLogin(p);
  const methods = p.authMethods;
  // on the cloud computer: Claude Code's token from this Mac, Codex's device code, or the cloud desktop
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  const computer = useThisComputer();

  const install = async () => {
    setBusy('install');
    const from = pressedHere();
    // on an AppuBot Cloud computer the install runs there and the call ends when it is done (a minute or two)
    const r = await call('providers.install', { id: p.id }, { errorTitle: tr('agents.install.failed', { name: p.name }), timeoutMs: 15 * 60_000 });
    if (r && onCloud && r.ok && deviceSignIn(p)) { await refreshProviders([p.id]); setSignIn(true); }
    else if (r && r.terminal) pushToast({ title: tr('agents.install.title', { name: p.name }), body: r.output.slice(-240) || tr('agents.install.followSteps', { terminal: terminalLabel() }), level: 'info', from });
    // installed by AppuBot itself (its own download or its maker's installer): the row reads "Not logged in" now
    else if (r) (r.ok ? pushDone : pushToast)({ title: r.ok ? tr('agents.install.done', { name: p.name }) : tr('agents.install.notDone', { name: p.name }), body: r.output.slice(-240), level: r.ok ? 'success' : 'warning', from });
    setBusy(null);
  };
  const login = async (m: AuthMethod | undefined = methods[0]) => {
    if (p.locked) return ui.openPlans();
    if (m?.vars?.length) return setKeysFor(m);
    if (signsInHere(p, m)) return setHereFor({ method: m });
    setBusy('auth');
    const from = pressedHere();
    const r = await call('providers.authenticate', { id: p.id, methodId: m?.id }, { errorTitle: tr('agents.login.failed', { name: p.name }) });
    if (r) pushToast({ title: r.ok ? tr('agents.login.title', { name: p.name }) : tr('agents.login.finish'), body: r.message ?? tr('agents.login.complete', { terminal: terminalLabel() }), level: 'info', from });
    setBusy(null);
  };
  // a failed turn's Sign in (`ui.signInToAgent`): the sign-in starts as this row shows (on the cloud computer the row
  // only lights up: its sign-in runs from there)
  useEffect(() => {
    if (!compact && ui.takeAgentSignIn(p.id) && !onCloud) void login();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const logout = () =>
    confirm({
      title: tr('agents.logout.title', { name: p.name }),
      body: onCloud ? tr('agents.logout.bodyCloud', { name: p.name, computer: computer.name }) : tr('agents.logout.body', { name: p.name, terminal: terminalLabel(), ...machineParams() }),
      confirmLabel: tr('agents.logout.action'),
      danger: true,
      onConfirm: async () => {
        const r = await call('providers.logout', { id: p.id }, { errorTitle: tr('agents.logout.failed', { name: p.name }) });
        if (r) (r.ok ? pushDone : pushToast)({ title: r.ok ? tr('agents.logout.done', { name: p.name }) : tr('agents.logout.failed', { name: p.name }), body: r.message, level: r.ok ? 'success' : 'warning' });
      },
    });
  const clearKeys = () =>
    confirm({
      title: tr('agents.keys.removeTitle', { name: p.name }),
      body: tr('agents.keys.removeBody', { name: p.name }),
      confirmLabel: tr('agents.keys.remove'),
      danger: true,
      onConfirm: async () => { await call('providers.clearKeys', { id: p.id }, { errorTitle: tr('agents.keys.removeFailed', { name: p.name }) }); },
    });
  /** each login, for the menu of an agent that has several */
  const loginItems: MenuItem[] = methods.map((m) => ({
    label: m.name,
    icon: m.vars?.length ? KeyRound : m.kind === 'terminal' && !signsInHere(p, m) ? Terminal : Globe,
    ...(m.description ? { hint: m.description } : {}),
    onSelect: () => void login(m),
  }));
  const loginButton = (variant: 'secondary' | 'ghost') => onCloud ? (
    <CloudLoginButton provider={p} variant={variant} onKeys={setKeysFor} />
  ) : methods.length > 1 ? (
    <Menu
      className="min-w-[220px]"
      items={loginItems}
      trigger={(t) => <Button {...t} size="sm" variant={variant} icon={LogIn} loading={busy === 'auth'}>{tr('agents.login.action')}</Button>}
    />
  ) : (
    <Button size="sm" variant={variant} icon={LogIn} loading={busy === 'auth'} onClick={() => void login()}>{tr('agents.login.action')}</Button>
  );

  // its models and their levels are read again with it
  const check = async () => { setBusy('refresh'); await refreshProviders([p.id], !p.auth && !p.builtin); void refreshCatalog('force', [p.id]); setBusy(null); };
  const loggedIn = v.kind === 'logged_in';
  const items: MenuItem[] = [
    ...(!loggedIn || onCloud ? [] : methods.length > 1 ? loginItems.map((it) => ({ ...it, label: tr('agents.login.with', { method: it.label }) })) : [{ label: tr('agents.login.again'), icon: LogIn, onSelect: () => void login() }]),
    { label: tr('agents.checkAgain'), icon: RefreshCw, onSelect: () => void check() },
    ...more.filter((m) => !m.danger),
    // some CLIs (Copilot, OpenCode) have no sign-out command we can run
    ...(loggedIn && p.canLogOut ? [{ label: tr('agents.logout.action'), icon: LogOut, danger: true, onSelect: logout }] : []),
    ...(loggedIn && p.keysSaved.length ? [{ label: tr('agents.keys.removeMenu'), icon: KeyRound, danger: true, onSelect: clearKeys }] : []),
    ...more.filter((m) => m.danger),
  ];
  const primary = p.locked ? (v.kind === 'logged_in' ? null : <LockedButton size="sm">{tr('agents.login.action')}</LockedButton>) : v.kind === 'not_installed' ? (
        <Button size="sm" variant="secondary" icon={Download} loading={busy === 'install' || !!p.installing} onClick={() => void install()}>{p.installing ? tr('agents.install.installing') : onCloud && deviceSignIn(p) ? tr('agents.install.andLogin') : tr('agents.install.action')}</Button>
      ) : v.login ? loginButton(v.login === 'primary' ? 'secondary' : 'ghost') : null;

  return (
    <div className={cn('flex min-w-0 items-center gap-1.5', className)}>
      {signIn ? <CloudSignInDialog provider={p} onClose={() => setSignIn(false)} /> : null}
      {primary ? <span className="agent-primary flex shrink-0">{primary}</span> : null}
      {!compact ? (
        <Menu
          className="min-w-[200px]"
          items={items}
          trigger={(t) => <Button {...t} size="icon-sm" variant="ghost" icon={MoreHorizontal} aria-label={tr('agents.account', { name: p.name })} title={tr('agents.accountTitle')} loading={busy === 'refresh' || (loggedIn && busy === 'auth')} />}
        />
      ) : null}
      {keysFor ? <KeysDialog provider={p} method={keysFor} onClose={() => setKeysFor(null)} /> : null}
      {hereFor ? <SignInDialog provider={p} method={hereFor.method} onClose={() => setHereFor(null)} /> : null}
    </div>
  );
}
