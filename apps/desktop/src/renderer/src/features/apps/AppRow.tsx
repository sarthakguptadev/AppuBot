import { useState, type CSSProperties } from 'react';
import { isDirectApp, type AppConnection, type AppToolkit } from '@appubot/protocol';
import { Check, ChevronDown, Plus, Trash2 } from '../../components/ui/icons';
import { Icon, Menu, Spinner, Tooltip, cn } from '../../components/ui';
import { useStore } from '../../lib/store';
import { keptLogo } from './appLogos';
import { disconnect, startConnect, useAppsUi } from './appsData';
import { useT } from '../../lib/i18n';

/** A logo tile (40px in a row, 56 in its sheet): brand marks sit on white (they're drawn for light backgrounds); no logo, or one still on its way, the initial. `square` keeps its rounded corners in the Round look. */
export function AppLogo({ toolkit, size = 40, square = false }: { toolkit: Pick<AppToolkit, 'name' | 'logo'>; size?: number; square?: boolean }) {
  const src = toolkit.logo ? keptLogo(toolkit.logo) : null;
  // what came of this picture, by its address: a tile may get another app's
  const [came, setCame] = useState<{ src: string; ok: boolean } | null>(null);
  const at = came?.src === src ? came : null;
  const logo = src && at?.ok !== false ? src : null;
  const shown = !!logo && (at?.ok === true || !logo.startsWith('http'));
  return (
    <span
      style={{ width: size, height: size, '--tile-r': `${size / 4}px`, '--tile-k': Math.max(1, size / 40) } as CSSProperties}
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-(--tile-r) border border-[var(--ab-hairline)]',
        square ? 'squircle' : 'ab-pill',
        shown ? 'bg-white' : 'bg-surface-2 text-[length:calc(var(--text-lead)*var(--tile-k))] font-medium text-fg-2',
      )}
    >
      {shown ? null : toolkit.name.trim().charAt(0).toUpperCase() || '?'}
      {logo ? (
        <img
          src={logo} alt="" loading="lazy" decoding="async" draggable={false}
          onLoad={() => setCame({ src: logo, ok: true })} onError={() => setCame({ src: logo, ok: false })}
          className={cn('size-[66%] object-contain', !shown && 'absolute opacity-0')}
        />
      ) : null}
    </span>
  );
}

/** A few apps' logos as a row of small tiles, each lying over the one before it; `ring` is the colour they sit on. */
export function AppLogoStack({ toolkits, ring, max = 4 }: { toolkits: Pick<AppToolkit, 'slug' | 'name' | 'logo'>[]; ring: string; max?: number }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center -space-x-1.5">
      {toolkits.slice(0, max).map((t) => (
        <span key={t.slug} className="ab-pill flex rounded-[5px]" style={{ boxShadow: `0 0 0 2px ${ring}` }}><AppLogo toolkit={t} size={20} /></span>
      ))}
    </span>
  );
}

const PILL =
  'ab-press ab-pill squircle no-drag inline-flex h-control shrink-0 items-center justify-center gap-1.5 rounded-[9px] bg-surface-2 px-3.5 text-ui font-medium tracking-ui text-fg ' +
  'hover:bg-surface-3 focus-visible:outline-none';

/** The button at the end of a Marketplace row: as wide as its place, which every row has the same */
export const ROW_BUTTON =
  'mk-btn ab-press ab-pill squircle no-drag relative inline-flex h-control-sm w-full shrink-0 items-center justify-center gap-1 rounded-control-sm bg-surface-2 px-pad-sm text-ui font-medium tracking-ui whitespace-nowrap ' +
  'hover:bg-surface-3 aria-expanded:bg-surface-3 focus-visible:bg-surface-3 focus-visible:outline-none';
/** what it is once the item is there */
export const ROW_ADDED = `${ROW_BUTTON} text-muted hover:text-fg`;

/**
 * The row's right side: Add / Connect, a spinner while signing in, or "Added" (with Add another account and Disconnect
 * in its menu). In the list of connected apps (`listed`) a working one says "Connected", in green; `pill` is a
 * Marketplace row's button.
 */
export function AppAction({ toolkit: t, conns, listed = false, pill = false }: { toolkit: AppToolkit; conns: AppConnection[]; listed?: boolean; pill?: boolean }) {
  const tr = useT();
  const pending = useStore((s) => !!s.apps?.pending.includes(t.slug));
  const starting = useAppsUi((s) => !!s.starting[t.slug]);
  // Add was pressed while signed out of Composio: its sign-in is open in the browser, and this app follows it
  const forThis = useAppsUi((s) => s.afterSignIn?.slug === t.slug);
  const signingIn = useStore((s) => !!s.apps?.signingIn) && forThis;
  const active = conns.filter((c) => c.status === 'ACTIVE');

  if (pending || starting || signingIn) {
    return (
      <Tooltip label={pending || signingIn ? tr('apps.row.finishSignIn') : tr('apps.conn.connecting')}>
        <button type="button" aria-label={tr('apps.row.connecting', { name: t.name })} className={pill ? ROW_BUTTON : cn(PILL, 'min-w-[60px]')} onClick={() => { if (pending || signingIn) void startConnect(t); }}>
          <Spinner size={13} />
        </button>
      </Tooltip>
    );
  }
  if (active.length) {
    return (
      <Menu
        items={[
          // a second Gmail, a work calendar: Composio's page again, and the account in use stays the default
          ...(isDirectApp(t.slug) || t.authKind === 'none' ? [] : [{ label: tr('apps.row.addAccount'), icon: Plus, onSelect: () => void startConnect(t) }]),
          { label: tr('apps.disconnect'), icon: Trash2, danger: true, onSelect: () => disconnect(t, conns) },
        ]}
        className="min-w-[160px]"
        trigger={(p) => (
          <button
            {...p}
            type="button"
            className={pill ? ROW_ADDED : cn(
              'ab-pill squircle no-drag group/added inline-flex h-control shrink-0 items-center gap-1 rounded-[9px] px-2 text-ui hover:bg-surface-2 focus-visible:outline-none',
              // the word ends at the row's edge, like the pills above and below it
              listed ? '-me-2 font-medium text-success' : 'text-muted hover:text-fg',
            )}
          >
            {listed || pill ? null : <Icon icon={Check} size={14} />}
            {listed ? tr('apps.row.connected') : tr('apps.row.added')}
            {/* in the connected list its menu (Add another account, Disconnect) is the row's only control: the arrow always shows */}
            <Icon icon={ChevronDown} size={12} className={listed || pill ? 'opacity-80' : 'opacity-0 transition-opacity group-hover/added:opacity-100 group-aria-expanded/added:opacity-100'} />
          </button>
        )}
      />
    );
  }
  // Composio's no-sign-in apps are every bot's as they are; one on its own server is added first (it is the person's pick)
  if (t.authKind === 'none' && !isDirectApp(t.slug)) {
    return (
      <Tooltip label={tr('apps.row.noSignIn')}>
        <span className={cn('inline-flex h-7 shrink-0 items-center gap-1 px-2 text-ui text-muted', pill && 'w-full justify-center')}>{pill ? null : <Icon icon={Check} size={14} />}{tr('apps.row.ready')}</span>
      </Tooltip>
    );
  }
  // an expired or failed connection: sign in again
  const label = conns.length ? tr('apps.row.reconnect') : t.authKind === 'oauth' || isDirectApp(t.slug) ? tr('apps.row.add') : tr('apps.row.connect');
  return <button type="button" className={PILL} onClick={() => void startConnect(t)}>{label}</button>;
}

export function AppRow({ toolkit: t, conns }: { toolkit: AppToolkit; conns: AppConnection[] }) {
  return (
    <div className="flex min-w-0 items-center gap-3 py-2">
      <AppLogo toolkit={t} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-copy font-medium text-fg">{t.name}</div>
        <div className="truncate text-copy text-muted" title={t.description}>{t.description || t.slug}</div>
      </div>
      <AppAction toolkit={t} conns={conns} />
    </div>
  );
}

/** Placeholder rows while a section loads. */
export function AppRowSkeleton() {
  return (
    <div className="flex items-center gap-3 py-2" aria-hidden>
      <span className="ab-pill size-10 shrink-0 rounded-[10px] bg-surface-2" />
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="h-3 w-24 rounded-full bg-surface-2" />
        <span className="h-2.5 w-40 max-w-full rounded-full bg-surface-2 opacity-70" />
      </span>
      <span className="h-7 w-14 rounded-full bg-surface-2 opacity-70" />
    </div>
  );
}
