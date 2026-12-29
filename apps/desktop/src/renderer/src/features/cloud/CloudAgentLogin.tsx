import { useEffect, useRef, useState } from 'react';
import { providerBase, type AuthMethod, type DeviceLogin, type Provider } from '@appubot/protocol';
import { deviceSignIn, providerLogin, signsInHere } from '@appubot/chat-core';
import { Check, Copy, ExternalLink, KeyRound, LogIn, Monitor, Terminal } from '../../components/ui/icons';
import { Button, Dialog, FIELD_HINT, Field, Input, Menu, Spinner, type ButtonVariant, type MenuItem } from '../../components/ui';
import { errorMessage, gateway, rpc } from '../../lib/gateway';
import { native } from '../../lib/native';
import { getLocale } from '@appubot/chat-core';
import { machineParams, t, useT } from '../../lib/i18n';
import { IS_MAC, IS_WEB } from '../../lib/platform';
import { pushToast, setState, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { ProviderMark } from '../providers/providerLogos';
import { useBrainComputer } from '../brain/brainSandbox';
import { cloudClientIfAny, useCloudLink } from './cloudClient';
import { openBotComputer } from '../brain/SandboxList';
import { cloudWords } from './cloudWords';
import { pressedHere } from '../../lib/said';

/*
 * Signing agents in on the cloud computer (plan §5.9: the user's own accounts, as on the Mac), with nothing to do on
 * its screen. Settings › Agents on the cloud offers, beside the agent's own logins:
 *
 * - "Sign in in your browser" (every agent chat-core `deviceSignIn` allows; Codex: "Sign in with a code"): the agent's
 *   own login runs on the cloud (`providers.deviceLogin.*`) and its page opens in this Mac's browser, where the person
 *   is already signed in. A sign-in that comes back to the cloud computer (`DeviceLogin.relay`: Claude Code's `auth
 *   login`, Google's) is caught on the same port here (main's electron/authRelay.ts) and handed back with
 *   `providers.deviceLogin.finish`; Codex shows a link and a code to approve; failing those, Claude's code or the last
 *   page's address is pasted;
 * - Claude Code: "Paste a sign-in token": `claude setup-token` runs in Terminal on this Mac, the token is pasted here
 *   and saved on the cloud computer only (`providers.setKeys`, owner only, over the end-to-end channel);
 * - any agent: "Sign in on its desktop": its login runs on the cloud (a terminal or the cloud's browser) and Open
 *   desktop shows it; the last resort.
 */

/** a login with no link or code by then is one that only asks on the computer's own screen */
const SILENT_LOGIN_MS = 20_000;
/** the same where a computer has to start for it first */
const SILENT_LOGIN_STARTING_MS = 60_000;
/** Undefined: an account login of a built-in agent there. Its link, its code or its failure always comes. */
const silentAfter = (starts: boolean, p: Provider): number | undefined => (!starts ? SILENT_LOGIN_MS : signsInHere(p) ? undefined : SILENT_LOGIN_STARTING_MS);

/** the variable Claude Code reads a `setup-token` token from */
export const CLAUDE_TOKEN_VAR = 'CLAUDE_CODE_OAUTH_TOKEN';
/** the key login agent-runtime gives Claude Code for it (`builtinKeyLogins`) */
const CLAUDE_TOKEN_METHOD = 'claude-token';

/** macOS's Terminal app by its name, elsewhere the terminal in words */
const terminal = (): string => (IS_MAC ? 'Terminal' : t('cloud.agents.theTerminal'));

/** "Paste a sign-in token" for Claude Code on the cloud. */
function ClaudeTokenDialog({ provider: p, onClose }: { provider: Provider; onClose: () => void }) {
  const t = useT();
  const { thisMachine } = machineParams();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const method = p.authMethods.find((m) => m.vars?.some((v) => v.name === CLAUDE_TOKEN_VAR));
  const submit = async () => {
    const value = token.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await rpc('providers.setKeys', { id: p.id, methodId: method?.id ?? CLAUDE_TOKEN_METHOD, values: { [CLAUDE_TOKEN_VAR]: value } });
      if (!r.ok) { setError(r.message ?? t('cloud.agents.badToken', { name: p.name })); return; }
      pushDone({ title: cloudWords('cloud.agents.signedInCloud', { name: p.name }), body: r.message, level: 'success' });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={<span className="flex items-center gap-3"><ProviderMark provider={p} size={32} />{t('cloud.agents.claudeTitle')}</span>}
      description={cloudWords('cloud.agents.claudeDesc', { thisMachine, name: p.name })}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!token.trim()} onClick={() => void submit()}>{t('cloud.agents.saveSignIn')}</Button>
        </>
      )}
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="flex flex-col gap-1.5">
          <span className="text-copy font-medium text-fg">{t('cloud.agents.makeToken', { thisMachine })}</span>
          <div className="flex items-center gap-2">
            <code className="selectable ab-pill min-w-0 flex-1 truncate rounded-control bg-surface-2 px-3 py-1.5 font-mono text-ui text-fg">claude setup-token</code>
            {IS_WEB
              ? <Button size="sm" variant="outline" icon={copied ? Check : Copy} onClick={() => { void navigator.clipboard.writeText('claude setup-token'); setCopied(true); }}>{copied ? t('cloud.agents.copied') : t('ctx.copyCommand')}</Button>
              : <Button size="sm" variant="outline" icon={Terminal} onClick={() => void native().openTerminal('claude setup-token')}>{t('cloud.agents.runIn', { terminal: terminal() })}</Button>}
          </div>
          <span className={FIELD_HINT}>{t('cloud.agents.tokenHint')}</span>
        </div>
        <Field label={t('cloud.agents.pasteHere')}>
          <Input
            autoFocus type="password" autoComplete="off" spellCheck={false} className="font-mono"
            placeholder={p.keysSaved.includes(CLAUDE_TOKEN_VAR) ? t('cloud.agents.tokenSaved') : 'sk-ant-…'}
            value={token} onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        {error ? <p className="selectable text-ui text-danger">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/**
 * A sign-in the cloud computer runs for this Mac (`providers.deviceLogin.*`), followed by `provider.login` events:
 * - one that comes back to the cloud computer (`DeviceLogin.relay`: Claude Code's `auth login`, Google's and most
 *   browser sign-ins): this Mac listens on the same port (main's electron/authRelay.ts), opens the page in this Mac's
 *   browser, where you're already signed in, and sends where it came back to (`providers.deviceLogin.finish`), which
 *   the cloud computer hands to the agent; nothing to copy. Where that can't run (the port is busy here, an older main)
 *   the page's last address is pasted instead, or Claude's code;
 * - Codex's (and Copilot's) link and one-time code to approve on any device;
 * - a link and a code pasted back (Claude Code's other way).
 * Closing cancels a login still waiting.
 *
 * `here`: the same dialog for this computer's own agents (Settings › Agents, `SignInDialog`), with no terminal: the
 * agent opens its page in this computer's browser itself and takes the return there, while the dialog shows its link,
 * its code to enter or a field for the code to paste back.
 */
function DeviceLoginDialog({ provider: p, method, onClose, others = [], here = false }: {
  provider: Provider; method: AuthMethod | undefined; onClose: () => void;
  /** the agent's other ways in (Claude's token, an API key), as quiet links under the sign-in */
  others?: readonly { label: string; onSelect: () => void }[];
  here?: boolean;
}) {
  const t = useT();
  const { thisMachine } = machineParams();
  const [login, setLogin] = useState<DeviceLogin | null>(null);
  const [error, setError] = useState<string>();
  const [pasted, setPasted] = useState('');
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  /** the browser on this Mac is out on the sign-in (`relay`), or couldn't be (its words) */
  const [relay, setRelay] = useState<{ state: 'open' | 'finishing' | 'failed'; message?: string } | null>(null);
  /** the person asked for the code or address route instead of the browser */
  const [manual, setManual] = useState(false);
  const started = useRef(false);
  /** the dialog was closed: a sign-in that starts after that is called off at once */
  const closed = useRef(false);
  const relayed = useRef<number | null>(null);
  /** Try again after a failure starts a new sign-in */
  const [retry, setRetry] = useState(0);
  /** the login runs but has shown no link, code or prompt for a while (a terminal login that only asks in a menu) */
  const [silent, setSilent] = useState(false);
  // its progress comes as `provider.login` events from the computer running it (subscribed while the dialog is open)
  useEffect(() => (here ? gateway() : cloudClientIfAny())?.onAny((event, payload) => {
    if (event !== 'provider.login') return;
    const l = payload as DeviceLogin;
    if (l.id !== p.id) return;
    setLogin(l);
    if (l.state === 'done') pushDone({ title: here ? t('cloud.agents.signedInHere', { name: p.name }) : cloudWords('cloud.agents.signedInCloud', { name: p.name }), level: 'success' });
  }), [p.id]);
  // started once (a second mount in development must not start a second login)
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    rpc('providers.deviceLogin.start', { id: p.id, ...(method ? { methodId: method.id } : {}), ...(here ? { here: true } : {}) })
      .then((l) => {
        if (closed.current) { void rpc('providers.deviceLogin.cancel', { id: p.id }).catch(() => undefined); return; }
        setLogin((cur) => (cur && cur.startedAt >= l.startedAt && cur.state !== 'starting' ? cur : l));
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [retry]);
  // a cloud whose computers start when they are needed: this login's does too
  const starts = useBrainComputer(useCloudLink((s) => s.team)) && !here;
  const wait = silentAfter(starts, p);
  const shown = !!(login?.url || login?.code || login?.prompt || login?.relay);
  useEffect(() => {
    setSilent(false);
    if (wait === undefined || shown || error || login?.state === 'done' || login?.state === 'failed') return;
    const timer = setTimeout(() => setSilent(true), wait);
    return () => clearTimeout(timer);
  }, [shown, error, login?.state, retry, wait]);
  // a sign-in that comes back to the cloud computer: out in this Mac's browser at once, its return caught here
  const way = login?.state === 'waiting' ? login.relay : undefined;
  const canRelay = !!native().authRelay;
  useEffect(() => {
    const catchIt = native().authRelay;
    if (!way || !catchIt || relayed.current === way.port) return;
    relayed.current = way.port;
    setRelay({ state: 'open' });
    catchIt(way)
      .then(async (url) => {
        setRelay({ state: 'finishing' });
        setLogin(await rpc('providers.deviceLogin.finish', { id: p.id, url }));
      })
      .catch((e: unknown) => {
        const message = errorMessage(e);
        if (message !== 'Cancelled.') setRelay({ state: 'failed', message });
      });
  }, [way?.port]);
  const close = () => {
    closed.current = true;
    if (relayed.current !== null) void native().authRelayCancel?.(relayed.current).catch(() => undefined);
    // what it started is called off, its first answer still on the way or not (one that ended needs nothing)
    if ((login || !error) && login?.state !== 'done' && login?.state !== 'failed') void rpc('providers.deviceLogin.cancel', { id: p.id }).catch(() => undefined);
    onClose();
  };
  /** the code Claude's page shows, or the address a sign-in page ended on */
  const send = async () => {
    const text = pasted.trim();
    if (!text || sending) return;
    setSending(true);
    setError(undefined);
    try {
      const address = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])[:/]/i.test(text);
      setLogin(await rpc(address ? 'providers.deviceLogin.finish' : 'providers.deviceLogin.code', address ? { id: p.id, url: text } : { id: p.id, code: text }));
      setPasted('');
    } catch (e) { setError(errorMessage(e)); }
    finally { setSending(false); }
  };
  const failed = login?.state === 'failed' || (!!error && !login);
  // the browser route, while it runs (or until it can't)
  const browser = !!way && canRelay && !manual && relay?.state !== 'failed';
  // otherwise: the link and its code, Claude's code pasted back, or the address the page ended on
  const pasteWhat = login?.prompt ? 'code' : way ? 'address' : null;
  return (
    <Dialog
      open
      onClose={close}
      size="sm"
      title={<span className="flex items-center gap-3"><ProviderMark provider={p} size={32} />{t('cloud.agents.signInTo', { name: p.name })}</span>}
      description={browser
        ? cloudWords('cloud.agents.desc.browser', { thisMachine })
        : here && pasteWhat === 'code' ? t('cloud.agents.desc.hereCode', { name: p.name })
        : pasteWhat === 'code' ? t('cloud.agents.desc.code')
          : pasteWhat === 'address' ? t('cloud.agents.desc.address')
            : t('cloud.agents.desc.device')}
      footer={<Button variant={login?.state === 'done' ? 'primary' : 'ghost'} onClick={close}>{login?.state === 'done' ? t('cloud.agents.done') : t('common.cancel')}</Button>}
    >
      {login?.state === 'done' ? (
        <p className="flex items-center gap-2 text-copy text-success"><Check size={16} /> {here ? t('cloud.agents.doneHere', { name: p.name }) : cloudWords('cloud.agents.doneCloud', { name: p.name })}</p>
      ) : failed ? (
        <div className="flex flex-col gap-3">
          <p className="selectable text-copy text-danger">{error ?? login?.message ?? t('cloud.agents.didntStart', { name: p.name })}</p>
          <Button size="sm" variant="outline" className="self-start" onClick={() => { setError(undefined); setLogin(null); setRelay(null); setManual(false); relayed.current = null; started.current = false; setRetry((n) => n + 1); }}>{t('cloud.tryAgain')}</Button>
        </div>
      ) : browser ? (
        <div className="flex flex-col items-center gap-3 py-2">
          <p className="flex items-center gap-2 text-copy text-muted"><Spinner size={14} /> {relay?.state === 'finishing' || login?.message ? cloudWords('cloud.agents.finishing') : t('cloud.agents.waitingBrowser')}</p>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" icon={ExternalLink} onClick={() => void native().openExternal(way.url)}>{t('cloud.agents.openAgain')}</Button>
            <Button size="sm" variant="ghost" onClick={() => { if (relayed.current !== null) void native().authRelayCancel?.(relayed.current).catch(() => undefined); setManual(true); }}>{login?.prompt ? t('cloud.agents.useCode') : t('cloud.agents.pasteAddress')}</Button>
          </div>
          {error ? <p className="selectable text-center text-ui text-danger">{error}</p> : null}
        </div>
      ) : login?.url || way ? (
        <div className="flex flex-col items-center gap-3 py-1">
          {relay?.state === 'failed' && relay.message ? <p className="selectable text-center text-ui text-muted">{relay.message}</p> : null}
          {login?.code ? <div className="selectable ab-pill rounded-control-lg bg-surface-2 px-5 py-3 font-mono text-heading tracking-[0.12em] text-fg">{login.code}</div> : null}
          <div className="flex items-center gap-2">
            {login?.code ? <Button size="sm" variant="outline" icon={copied ? Check : Copy} onClick={() => { void navigator.clipboard.writeText(login.code!); setCopied(true); }}>{copied ? t('cloud.agents.copied') : t('cloud.agents.copyCode')}</Button> : null}
            <Button size="sm" variant="primary" icon={ExternalLink} onClick={() => void native().openExternal((pasteWhat === 'code' ? login?.url : undefined) ?? way?.url ?? login!.url!)}>{t('cloud.agents.openLink')}</Button>
          </div>
          <p className="selectable line-clamp-2 text-center text-note break-all text-muted">{(pasteWhat === 'code' ? login?.url : undefined) ?? way?.url ?? login?.url}</p>
          {pasteWhat ? (
            <form className="flex w-full items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
              <Field label={pasteWhat === 'code' ? t('cloud.agents.codeField') : t('cloud.agents.addressField')} className="flex-1">
                <Input autoFocus autoComplete="off" spellCheck={false} className="font-mono" placeholder={pasteWhat === 'address' ? 'http://localhost:…' : undefined} value={pasted} onChange={(e) => setPasted(e.target.value)} />
              </Field>
              <Button type="submit" variant="primary" loading={sending} disabled={!pasted.trim()}>{t('cloud.signIn.button')}</Button>
            </form>
          ) : (
            <p className="flex items-center gap-2 text-note text-muted"><Spinner size={12} /> {t('cloud.agents.waitingApprove')}</p>
          )}
          {error ? <p className="selectable text-center text-ui text-danger">{error}</p> : null}
        </div>
      ) : silent ? (
        <div className="flex flex-col gap-3">
          <p className="text-copy text-muted">{here ? t('cloud.agents.silentHere', { name: p.name, terminal: terminal() }) : t('cloud.agents.silentCloud', { name: p.name })}</p>
          <div className="flex items-center gap-2">
            {here
              ? <Button size="sm" variant="outline" icon={Terminal} onClick={() => { close(); void signInInTerminal(p, method); }}>{t('cloud.agents.useTerminal', { terminal: terminal() })}</Button>
              : <Button size="sm" variant="outline" onClick={() => { close(); void signInOnDesktop(p, p.authMethods.find((m) => !m.vars?.length)); }}>{t('cloud.agents.onItsScreen')}</Button>}
            <Button size="sm" variant="ghost" onClick={() => setSilent(false)}>{t('cloud.agents.keepWaiting')}</Button>
          </div>
        </div>
      ) : (
        <p className="flex items-center gap-2 py-4 text-copy text-muted"><Spinner size={14} /> {t('cloud.agents.asking', { name: p.name })}</p>
      )}
      {others.length && login?.state !== 'done' ? (
        <p className="mt-4 text-center text-note text-muted">
          {t('cloud.agents.or')}{' '}
          {others.map((o, i) => (
            <span key={o.label}>
              {i ? ' · ' : null}
              <button type="button" className="text-fg-2 underline-offset-2 hover:text-fg hover:underline" onClick={() => { close(); o.onSelect(); }}>{o.label.charAt(0).toLocaleLowerCase(getLocale()) + o.label.slice(1)}</button>
            </span>
          ))}
        </p>
      ) : null}
    </Dialog>
  );
}

/** This computer's agent's login in a terminal window: the way left when its CLI shows nothing the window can use. */
async function signInInTerminal(p: Provider, m: AuthMethod | undefined): Promise<void> {
  try {
    const r = await rpc('providers.authenticate', { id: p.id, methodId: m?.id });
    pushToast({ title: r.ok ? t('cloud.agents.logInTo', { name: p.name }) : t('cloud.agents.finishLogin'), body: r.message, level: 'info' });
  } catch (e) {
    pushToast({ title: t('cloud.agents.couldntSignIn', { name: p.name }), body: errorMessage(e), level: 'error' });
  }
}

/**
 * Signing one of this computer's own agents in to its account from Settings › Agents, in the app (`DeviceLoginDialog`
 * with `here`), on macOS, Windows and Linux: Claude Code's subscription (`claude auth login`: its page opens in the
 * browser and returns to it, or its code is pasted here), Codex's ChatGPT plan and Copilot's GitHub account (a link
 * and a one-time code), Cursor's and Grok's account (their page). chat-core's `signsInHere` says which logins go this way.
 */
export function SignInDialog({ provider, method, onClose }: { provider: Provider; method: AuthMethod | undefined; onClose: () => void }) {
  return <DeviceLoginDialog provider={provider} method={method} onClose={onClose} here />;
}

/** The agent's login run on the cloud, shown through Open desktop (a terminal there, or the cloud's browser). */
async function signInOnDesktop(p: Provider, m: AuthMethod | undefined): Promise<void> {
  // in control at once: the agent's terminal or browser on the screen is waiting for the person's keys
  if (!(await openBotComputer(null, { signIn: p.name }))) return;
  try {
    const r = await rpc('providers.authenticate', { id: p.id, methodId: m?.id }, { timeoutMs: 15 * 60_000 });
    (r.ok ? pushDone : pushToast)({ title: r.ok ? cloudWords('cloud.agents.signedInCloud', { name: p.name }) : t('cloud.agents.finishDesktop'), body: r.message, level: r.ok ? 'success' : 'info' });
  } catch (e) {
    pushToast({ title: t('cloud.agents.couldntSignIn', { name: p.name }), body: errorMessage(e), level: 'error' });
  }
}

/**
 * The Log in button on the cloud computer, signed in without its screen: one press starts the agent's own sign-in there for this Mac (in this Mac's
 * browser, or Codex's code), with Claude Code's token and any key login as quiet other ways under it. Only an agent
 * with none of those (its login can only run on the cloud's screen) gets the menu with "Sign in on its desktop".
 */
export function CloudLoginButton({ provider: p, variant, onKeys }: { provider: Provider; variant: ButtonVariant; onKeys: (m: AuthMethod) => void }) {
  const t = useT();
  const [dialog, setDialog] = useState<'claude' | 'device' | null>(null);
  const base = providerBase(p.id);
  const keyLogins = p.authMethods.filter((m) => m.vars?.length && !m.vars.some((v) => v.name === CLAUDE_TOKEN_VAR));
  const device = base === 'codex' ? p.authMethods.find((m) => /device/i.test(`${m.id} ${m.name}`)) : undefined;
  const others = [
    ...(base === 'claude-code' ? [{ label: t('cloud.agents.pasteToken'), onSelect: () => setDialog('claude') }] : []),
    ...keyLogins.map((m) => ({ label: t('cloud.agents.use', { name: m.name }), onSelect: () => onKeys(m) })),
  ];
  const dialogs = (
    <>
      {dialog === 'claude' ? <ClaudeTokenDialog provider={p} onClose={() => setDialog(null)} /> : null}
      {dialog === 'device' ? <DeviceLoginDialog provider={p} method={device} others={others} onClose={() => setDialog(null)} /> : null}
    </>
  );
  if (deviceSignIn(p)) {
    return (
      <>
        <Button size="sm" variant={variant} icon={LogIn} onClick={() => setDialog('device')}>{t('cloud.agents.logIn')}</Button>
        {dialogs}
      </>
    );
  }
  const items: MenuItem[] = [
    ...keyLogins.map((m): MenuItem => ({ label: m.name, icon: KeyRound, ...(m.description ? { hint: m.description } : {}), onSelect: () => onKeys(m) })),
    { label: t('cloud.agents.onDesktop'), icon: Monitor, hint: t('cloud.agents.onDesktopHint'), onSelect: () => void signInOnDesktop(p, p.authMethods.find((m) => !m.vars?.length)) },
  ];
  return (
    <>
      <Menu
        className="min-w-[260px]"
        items={items}
        trigger={(props) => <Button {...props} size="sm" variant={variant} icon={LogIn}>{t('cloud.agents.logIn')}</Button>}
      />
      {dialogs}
    </>
  );
}

/** The cloud's sign-in for an agent that was just made (a new profile): the same one Log in starts. */
export function CloudSignInDialog({ provider, onClose }: { provider: Provider; onClose: () => void }) {
  const device = providerBase(provider.id) === 'codex' ? provider.authMethods.find((m) => /device/i.test(`${m.id} ${m.name}`)) : undefined;
  return <DeviceLoginDialog provider={provider} method={device} onClose={onClose} />;
}

/**
 * One press for an AI on the cloud computer: installs it first where it is missing (the
 * install runs there, a minute or two), then opens its sign-in in this Mac's browser or as a code; one already signed
 * in reads "✓ Signed in". The cloud's "You're all set" screen offers Claude and ChatGPT with it.
 */
export function CloudConnectButton({ providerId, label, size = 'sm' }: { providerId: string; label: string; size?: 'xs' | 'sm' }) {
  const t = useT();
  const p = useStore((s) => s.providers.find((x) => x.id === providerId));
  const [phase, setPhase] = useState<'idle' | 'installing'>('idle');
  const [signIn, setSignIn] = useState(false);
  if (!p) return null;
  const v = providerLogin(p);
  if (v.kind === 'logged_in') {
    return <span className="inline-flex items-center gap-1.5 text-ui text-muted"><Check size={14} className="text-success" />{label}</span>;
  }
  const press = async () => {
    if (v.kind === 'not_installed') {
      setPhase('installing');
      const from = pressedHere();
      try {
        const r = await rpc('providers.install', { id: p.id }, { timeoutMs: 15 * 60_000 });
        const list = await rpc('providers.refresh', { ids: [p.id] }).catch(() => null);
        if (list) setState({ providers: list });
        if (!r.ok) { pushToast({ title: t('cloud.agents.didntInstall', { name: p.name }), body: r.output.slice(-240), level: 'warning', from }); return; }
      } catch (e) {
        pushToast({ title: t('cloud.agents.couldntInstall', { name: p.name }), body: errorMessage(e), level: 'error', from });
        return;
      } finally {
        setPhase('idle');
      }
    }
    setSignIn(true);
  };
  return (
    <>
      <Button size={size} variant="secondary" icon={LogIn} loading={phase === 'installing'} onClick={() => void press()}>
        {phase === 'installing' ? t('cloud.agents.installing') : label}
      </Button>
      {signIn ? <CloudSignInDialog provider={p} onClose={() => setSignIn(false)} /> : null}
    </>
  );
}
