// The apps already connected, for the Marketplace's Apps (AppsTab): each with the bots that may use it and, for an app
// with several accounts (two Gmails), each of them and the one the bots use by default; and what's said when the apps
// can't be reached or their sign-in ended. An app is connected once, for every bot; any bot can have it turned off.
import { useEffect, useMemo, useRef, useState } from 'react';
import { isDirectApp, type AppConnection, type AppToolkit } from '@appubot/protocol';
import { activeSlugs } from '@appubot/chat-core';
import { AlertCircle, Check, ChevronLeft, ChevronRight, ExternalLink, MoreHorizontal, Plus, Trash2 } from '../../components/ui/icons';
import { Badge, Button, Icon, Menu, Spinner, Tooltip } from '../../components/ui';
import { useStore } from '../../lib/store';
import { AppAction, AppLogo, AppLogoStack, AppRowSkeleton } from './AppRow';
import { BotAccess } from './BotAccess';
import { tn, useT } from '../../lib/i18n';
import { accountName, makeDefault, removeAccount, signIn, startConnect, useAppsUi, useConnectedApps } from './appsData';

/** connected apps listed before "Show all" */
const CONNECTED_SHOWN = 12;
/** one column, two from 560px */
const COLUMNS = 'grid grid-cols-1 gap-x-8 @min-[560px]:grid-cols-2';
/** the way back to every app, and the way to the connected ones: a quiet link-sized button */
const LINK =
  'no-drag ab-pill squircle inline-flex h-7 shrink-0 items-center gap-1 rounded-control-sm text-ui text-muted hover:bg-[var(--page-hover)] hover:text-fg ' +
  'focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_35%,transparent)]';

/** Connections grouped by toolkit slug (a toolkit can have an active and an expired one). */
export function useConnectionsBySlug(): Map<string, AppConnection[]> {
  const conns = useAppsUi((s) => s.connections);
  return useMemo(() => {
    const m = new Map<string, AppConnection[]>();
    for (const c of conns ?? []) m.set(c.slug, [...(m.get(c.slug) ?? []), c]);
    return m;
  }, [conns]);
}

const NO_CONNS: AppConnection[] = [];


export function Problem({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const tr = useT();
  return (
    <div className="flex items-start gap-2 py-2 text-copy leading-snug text-muted">
      <Icon icon={AlertCircle} size={15} className="mt-px shrink-0 text-danger" />
      <span className="selectable min-w-0 flex-1">{text}</span>
      {onRetry ? <button type="button" className="shrink-0 text-fg-2 hover:text-fg" onClick={onRetry}>{tr('apps.view.retry')}</button> : null}
    </div>
  );
}

/** Composio's sign-in in the browser; while it waits, the button opens the page again. */
export function SignInButton({ size = 'md', again = false }: { size?: 'sm' | 'md'; again?: boolean }) {
  const tr = useT();
  const waiting = useStore((s) => !!s.apps?.signingIn);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); await signIn(); setBusy(false); };
  return (
    <Button size={size} variant="primary" iconRight={ExternalLink} loading={busy} onClick={() => void go()}>
      {waiting ? tr('apps.view.openSignIn') : again ? tr('apps.view.signInAgain') : tr('apps.view.signIn')}
    </Button>
  );
}

/** Composio can't be reached, or its sign-in ended: said above the apps. */
export function Trouble() {
  const apps = useStore((s) => s.apps);
  if (!apps?.error) return null;
  return (
    <div className="flex flex-col gap-2 rounded-card border border-[color-mix(in_srgb,var(--ab-danger)_30%,transparent)] bg-danger-soft px-3.5 py-3">
      <p className="selectable text-copy leading-snug text-danger">{apps.error}</p>
      {apps.configured ? null : <div><SignInButton size="sm" again /></div>}
    </div>
  );
}

/**
 * An app's accounts, lined up under its name: who each is (the address it signed in with), and with several (two
 * Gmails) the one the bots use when they aren't told which and each one's own menu. Then the way to add another.
 */
function Accounts({ toolkit: t, conns }: { toolkit: AppToolkit; conns: AppConnection[] }) {
  const tr = useT();
  const several = conns.length > 1;
  // one account Composio can't say who is: nothing to show but the way to add another
  const shown = several || conns.some((c) => c.label || c.alias) ? conns : [];
  const pending = useStore((s) => !!s.apps?.pending.includes(t.slug));
  const starting = useAppsUi((s) => !!s.starting[t.slug]);
  const busy = pending || starting;
  return (
    <ul aria-label={tr('apps.view.accounts', { name: t.name })} className="mt-0.5 ms-[52px] flex flex-col">
      {shown.map((c, i) => {
        const name = accountName(c, i);
        const working = c.status === 'ACTIVE';
        return (
          <li key={c.connectedAccountId} className="flex h-7 min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-copy text-fg-2" title={name}>{name}</span>
            {!several ? null : c.isDefault ? (
              <Tooltip label={tr('apps.view.defaultHint')}><span className="flex shrink-0"><Badge>{tr('apps.view.default')}</Badge></span></Tooltip>
            ) : working ? null : <span className="shrink-0 text-ui text-warning">{tr('apps.view.signedOut')}</span>}
            <span className="flex-1" />
            {/* the only account goes with Disconnect, in the app's own menu */}
            {several ? (
              <Menu
                className="min-w-[170px]"
                items={[
                  ...(working && !c.isDefault ? [{ label: tr('apps.view.makeDefault'), icon: Check, onSelect: () => void makeDefault(t, c) }] : []),
                  { label: tr('apps.removeAccount.confirm'), icon: Trash2, danger: true, onSelect: () => removeAccount(t, c, name) },
                ]}
                trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={MoreHorizontal} aria-label={tr('apps.view.moreFor', { name })} className="-me-1.5" />}
              />
            ) : null}
          </li>
        );
      })}
      <li className="flex h-7 items-center">
        <button
          type="button"
          aria-label={tr('apps.view.addAccountOf', { name: t.name })}
          disabled={busy}
          onClick={() => void startConnect(t)}
          className="no-drag -ms-1 inline-flex h-6 items-center gap-1.5 rounded-control-sm px-1 text-copy text-muted hover:text-fg disabled:opacity-60 focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_35%,transparent)]"
        >
          {busy ? <Spinner size={13} /> : <Icon icon={Plus} size={14} />}{tr('apps.row.addAccount')}
        </button>
      </li>
    </ul>
  );
}

/** A connected app: the bots that may use it under its name, and its connection (Connected / Reconnect) on the right. */
function ConnectedRow({ toolkit: t, conns }: { toolkit: AppToolkit; conns: AppConnection[] }) {
  const tr = useT();
  const active = conns.some((c) => c.status === 'ACTIVE');
  return (
    // a row with accounts is taller than its neighbour: each starts at the top of its cell
    <div className="min-w-0 self-start py-2">
      <div className="flex min-w-0 items-center gap-3">
        <AppLogo toolkit={t} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-copy leading-5 font-medium text-fg">{t.name}</div>
          {/* signed out, no bot has it: the switches come back with the connection */}
          {active ? <BotAccess toolkit={t} /> : <div className="truncate text-copy leading-[22px] text-warning">{tr('apps.view.signedOut')}</div>}
        </div>
        <AppAction toolkit={t} conns={conns} listed />
      </div>
      {/* an app on its own server, or one that needs no sign-in, has no accounts of its own */}
      {active && !isDirectApp(t.slug) && t.authKind !== 'none' ? <Accounts toolkit={t} conns={conns} /> : null}
    </div>
  );
}

/** The apps already connected. */
export function ConnectedApps() {
  const tr = useT();
  const bySlug = useConnectionsBySlug();
  const connected = useConnectedApps();
  const [all, setAll] = useState(false);
  const total = connected.slugs.length;
  const shown = all ? total : Math.min(total, CONNECTED_SHOWN);
  return (
    <section className="@container mx-auto w-full max-w-[1240px] pt-2">
      <p className="mb-2 text-ui leading-snug text-muted">{tr('apps.view.connectedHint')}</p>
      <div className={COLUMNS}>
        {connected.loading
          ? Array.from({ length: shown || 2 }, (_, i) => <AppRowSkeleton key={i} />)
          : connected.toolkits.slice(0, shown).map((t) => <ConnectedRow key={t.slug} toolkit={t} conns={bySlug.get(t.slug) ?? NO_CONNS} />)}
      </div>
      {shown < total ? <button type="button" onClick={() => setAll(true)} className="no-drag mt-2 text-copy text-muted hover:text-fg">{tn('apps.view.showAll', total)}</button> : null}
    </section>
  );
}

/** The way back from the connected apps to every app. */
export function AllAppsLink({ onClick }: { onClick: () => void }) {
  const tr = useT();
  const back = useRef<HTMLButtonElement>(null);
  // the link that led here is gone: the keyboard carries on from the way back
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  return (
    <button ref={back} type="button" onClick={onClick} className={`${LINK} -ms-1 pe-2.5 ps-1`}>
      <Icon icon={ChevronLeft} size={15} data-rtl-mirror />{tr('apps.view.allApps')}
    </button>
  );
}

/** The way to the connected apps: a few of their logos and how many there are (nothing while none is connected). */
export function ConnectedLink({ onClick }: { onClick: () => void }) {
  const tr = useT();
  const conns = useAppsUi((s) => s.connections);
  const { toolkits } = useConnectedApps();
  if (!conns?.length) return null;
  const working = activeSlugs(conns);
  return (
    <button type="button" onClick={onClick} className={`${LINK} gap-2 pe-1.5 ps-2`}>
      {/* the logos of the apps it counts: a signed-out one shows only when nothing else is connected */}
      <AppLogoStack toolkits={working.length ? toolkits.filter((t) => working.includes(t.slug)) : toolkits} ring="var(--page-canvas)" />
      <span className="tabular-nums">{working.length ? tn('apps.view.nConnected', working.length) : tr('apps.view.signedOut')}</span>
      <Icon icon={ChevronRight} size={14} data-rtl-mirror />
    </button>
  );
}
