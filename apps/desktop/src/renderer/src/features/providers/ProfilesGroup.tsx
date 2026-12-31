/**
 * Profile rows in Settings › Providers' agent list: more than one account of Claude Code, Codex or Google Antigravity.
 * Each profile is the same agent with a config folder of its own (its own login, settings and sessions). Under an agent that has them come its profiles (ProviderItem):
 * the folders found on this computer (Synara's, `~/.claude-*`, `~/.codex-*`…) are added on their own when this page
 * opens, as they are; one that couldn't be is offered with Add. Then "Add profile", which makes an empty folder and
 * opens its login (in Terminal, or Antigravity's own in the browser).
 */
import { useEffect, useState } from 'react';
import { Plus, X } from '../../components/ui/icons';
import type { FoundProfile, Provider } from '@appubot/protocol';
import { Badge, Button, Icon, Input, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { terminalLabel } from '../../lib/platform';
import { byId, pushToast, setState, upsertBy, useStore } from '../../lib/store';
import { ProviderMark } from './ProviderRow';
import { useCloudLink } from '../cloud/cloudClient';
import { CloudSignInDialog } from '../cloud/CloudAgentLogin';
import { deviceSignIn } from '@appubot/chat-core';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE } from '../settings/sections/shared';
import { t, useT } from '../../lib/i18n';

/** a profile row: indented under its agent */
export const PROFILE_ROW = cn(SETTINGS_ROW, 'ps-9');

/** `~` for the home folder in a path shown to the user. */
export function shortPath(path: string, home?: string): string {
  return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;
}

function added(p: Provider): void {
  setState((s) => ({ providers: upsertBy(s.providers, p, byId) }));
}

/** Profile folders on this computer: asking adds the new ones as agents and lists any left; asked again whenever a profile comes or goes. */
export function useFoundProfiles(): FoundProfile[] {
  const profileCount = useStore((s) => s.providers.filter((p) => p.profile).length);
  const [found, setFound] = useState<FoundProfile[]>([]);
  useEffect(() => {
    let live = true;
    void call('providers.profiles', {}, { errorTitle: t('agents.profile.lookFailed') }).then((r) => { if (live && r) setFound(r.found); });
    return () => { live = false; };
  }, [profileCount]);
  return found;
}

/** A profile folder found on this Mac: Add keeps it as it is (already signed in). */
export function FoundProfileRow({ found: f, base }: { found: FoundProfile; base: Provider }) {
  const tr = useT();
  const home = useStore((s) => s.system?.homeDir);
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn(PROFILE_ROW, 'flex items-center gap-3')}>
      <ProviderMark provider={{ id: f.of, name: f.name }} size={34} className="opacity-60" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('max-w-[55%] shrink-0 truncate text-fg-2', SETTINGS_ROW_TITLE)} title={f.name}>{f.name}</span>
          <Badge tone="neutral" className="shrink-0">{f.source === 'synara' ? 'Synara' : tr('agents.profile.folder')}</Badge>
          <span className="min-w-0 truncate text-note text-muted">{tr('agents.profile.notAdded')}</span>
        </div>
        <p className={cn('selectable mt-0.5 truncate font-mono text-note', SETTINGS_ROW_DESCRIPTION)} title={f.home}>{shortPath(f.home, home)}</p>
      </div>
      <Button
        size="xs" variant="outline" icon={Plus} loading={busy}
        onClick={async () => {
          setBusy(true);
          const p = await call('providers.addProfile', { of: f.of, name: f.name, home: f.home }, { errorTitle: tr('agents.profile.addFailed', { name: f.name }), success: tr('agents.profile.added', { agent: base.name, name: f.name }) });
          setBusy(false);
          if (p) added(p);
        }}
      >
        {tr('agents.add')}
      </Button>
    </div>
  );
}

/** "Add profile" under an agent: a name, then a new empty profile whose login opens (in Terminal, or the agent's own in the browser). */
export function AddProfileRow({ base }: { base: Provider }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  // on the cloud computer its login runs there for this Mac (CloudAgentLogin), never on the cloud's own screen
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  const [signIn, setSignIn] = useState<Provider | null>(null);
  const submit = async () => {
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    const p = await call('providers.addProfile', { of: base.id, name: n }, { errorTitle: tr('agents.profile.addProfileFailed') });
    if (p) {
      added(p);
      if (onCloud && deviceSignIn(p)) setSignIn(p);
      else {
        const r = await call('providers.authenticate', { id: p.id }, { errorTitle: tr('agents.login.failed', { name: p.name }) });
        if (r) pushToast({ title: r.ok ? tr('agents.login.title', { name: p.name }) : tr('agents.login.finish'), body: r.message, level: 'info' });
      }
      setName('');
      setOpen(false);
    }
    setBusy(false);
  };

  const dialog = signIn ? <CloudSignInDialog provider={signIn} onClose={() => setSignIn(null)} /> : null;
  if (!open) {
    return (
      <>
      {dialog}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(PROFILE_ROW, 'flex w-full items-center gap-3 text-start text-copy text-muted hover:bg-fg/2 hover:text-fg')}
      >
        <span className="ab-pill flex size-[34px] shrink-0 items-center justify-center rounded-[10px] border border-dashed border-[color-mix(in_srgb,var(--ab-fg)_22%,transparent)]">
          <Icon icon={Plus} size={14} />
        </span>
        <span className="shrink-0">{tr('agents.profile.addNamed', { name: base.name })}</span>
        <span className="min-w-0 truncate text-note text-muted/70">{tr('agents.profile.addHint')}</span>
      </button>
      </>
    );
  }
  return (
    <form className={cn(PROFILE_ROW, 'flex flex-wrap items-center justify-end gap-2')} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <ProviderMark provider={base} size={34} />
      <Input
        value={name} autoFocus maxLength={40} placeholder={tr('agents.profile.namePlaceholder')} aria-label={tr('agents.profile.name')} beside="xs" className="min-w-0 flex-1 basis-40"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setName(''); } }}
      />
      <Button type="submit" size="xs" variant="secondary" icon={Plus} disabled={!name.trim()} loading={busy} title={base.builtin ? tr('agents.profile.addTitleIn', { terminal: terminalLabel() }) : tr('agents.profile.addTitle')}>
        {tr('agents.profile.addAndLogin')}
      </Button>
      <Button size="icon-sm" variant="ghost" icon={X} aria-label={tr('common.cancel')} onClick={() => { setOpen(false); setName(''); }} />
    </form>
  );
}
