import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowUp, ChevronRight, Download, MoreHorizontal, Pencil, Plus, RefreshCw, Trash2 } from '../../../components/ui/icons';
import type { ModelEndpoint, PlanId, Provider, RegistryAgent } from '@appubot/protocol';
import { CLOUD_AI_ID, intlLocale, offeredInCloud, providerLogin } from '@appubot/chat-core';
import { Badge, Button, Icon, Input, Menu, SaidHere, Switch, cn, useSpot } from '../../../components/ui';
import { call, confirm, toastCallError } from '../../../lib/actions';
import { updateAgent, updateFailureText, type AgentUpdateResult } from '../../providers/agentUpdates';
import { optimisticCall } from '../../../lib/optimistic';
import { machineParams, t, tn, useT } from '../../../lib/i18n';
import { Trans } from '../../../lib/Trans';
import { native } from '../../../lib/native';
import { agentRowId, byId, pushToast, setState, toastIsUp, ui, upsertBy, useStore } from '../../../lib/store';
import { pushDone } from '../../../lib/done';
import { ProviderActions, ProviderMark, ProviderStatusBadge, refreshProviders } from '../../providers/ProviderRow';
import { AddMark } from '../../providers/providerLogos';
import { AddDialog } from '../../providers/AddDialog';
import { useBrainCloud } from '../../brain/BrainChatNotice';
import { usePlans } from '../../brain/planStore';
import { LockedMark, useOwnAiLocked } from '../../billing/Locked';
import { DeleteButton } from '../../../components/rare/DeleteButton';
import { reloadEndpoints, useEndpoints } from '../../providers/endpoints';
import { useRegistry, type Registry } from '../../providers/RegistryCatalog';
import { AccountPools } from '../../providers/AccountPools';
import { AddProfileRow, FoundProfileRow, PROFILE_ROW, shortPath, useFoundProfiles } from '../../providers/ProfilesGroup';
import { takesProfiles } from '../../providers/profiles';
import { useOfferedHere } from '../../providers/offeredHere';
import { TailscaleSettingRow } from '../TailscaleSettingRow';
import { MORE_AGENTS_TITLE, settingAnchorId } from '../nav';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsCard, SettingsEmptyState, SettingsGroup } from './shared';
import { pressedHere } from '../../../lib/said';

/** where an agent that only installs with npm sends someone without Node.js */
const NODE_DOWNLOAD = 'https://nodejs.org/en/download';

function upsertParams(p: Provider, patch: Partial<Provider> = {}) {
  const next = { ...p, ...patch };
  return {
    id: next.id, name: next.name, description: next.description, command: next.command, args: next.args,
    env: next.env, icon: next.icon, enabled: next.enabled, installHint: next.installHint,
    ...(next.usageCommand ? { usageCommand: next.usageCommand } : {}),
  };
}

async function setEnabled(p: Provider, enabled: boolean): Promise<void> {
  await optimisticCall('providers.upsert', upsertParams(p, { enabled }), [{ kind: 'patch', coll: 'providers', id: p.id, fields: { enabled } }], {
    errorTitle: t('prefs.providers.updateFailed', { name: p.name }), answered: (x) => ({ coll: 'providers', entity: x }),
  });
}

function removeProvider(p: Provider, baseName?: string): void {
  confirm({
    title: t('prefs.providers.remove.title', { name: p.name }),
    body: p.profile
      ? (baseName ? t('prefs.providers.remove.profile', { agent: baseName, ...machineParams() }) : t('prefs.providers.remove.profileAgent', machineParams()))
      : t('prefs.providers.remove.body'),
    confirmLabel: t('prefs.providers.remove'),
    danger: true,
    onConfirm: async () => {
      const res = await call('providers.delete', { id: p.id }, { errorTitle: t('prefs.providers.removeFailed', { name: p.name }), success: t('prefs.providers.removed', { name: p.name }) });
      if (res) setState((s) => ({ providers: s.providers.filter((x) => x.id !== p.id) }));
    },
  });
}

/** Look for newer versions of every agent (npm, Homebrew, the ACP registry); says what it found. */
async function checkUpdates(): Promise<void> {
  const from = pressedHere();
  const list = await call('providers.checkUpdates', {}, { errorTitle: t('prefs.providers.checkFailed') });
  if (!list) return;
  setState({ providers: list });
  const out = list.filter((p) => p.updateAvailable);
  const failed = list.find((p) => p.update?.error);
  pushToast({ from, ...(out.length
    ? { title: out.length === 1 ? t('prefs.providers.updateOne', { name: out[0]!.name }) : tn('prefs.providers.updates', out.length), level: 'info' }
    : failed
      ? { title: t('prefs.providers.checkSome'), body: `${failed.name}: ${failed.update!.error}`, level: 'warning' }
      : { title: t('prefs.providers.upToDate'), level: 'success' }) });
}

/** Update an agent to its newest version (`providers.update` waits for the install, which can take minutes). */
async function updateProvider(p: Provider): Promise<void> {
  const from = pressedHere();
  let r: AgentUpdateResult;
  try { r = await updateAgent(p); } catch (e) { toastCallError(e, t('prefs.providers.updateFailed', { name: p.name }), undefined, from); return; }
  // the agent's own update notice, when it's up, already tells the outcome
  if (toastIsUp(`agent-update:${p.id}`)) return;
  (r.ok ? pushDone : pushToast)(r.ok
    ? { title: t('prefs.providers.updated', { name: p.name }), body: r.message, level: 'success' }
    : { title: t('prefs.providers.updateFailed', { name: p.name }), body: updateFailureText(r), level: r.message && !r.output ? 'warning' : 'error', from });
}

/**
 * The newer version to offer, if any: the gateway's check (`updateAvailable`), else, for an agent from the ACP
 * registry, the catalog's newer entry (seen before the first check runs).
 */
function newerVersion(p: Provider, registry: Registry): { from?: string; to: string } | undefined {
  if (p.updateAvailable && p.latestVersion) return { from: p.update?.current, to: p.latestVersion };
  const entry: RegistryAgent | undefined = p.registry ? registry.byProvider.get(p.id) : undefined;
  return entry && entry.version !== p.registry?.version ? { from: p.registry?.version, to: entry.version } : undefined;
}

/** "Update available v2.0.14 → v2.0.20" under the description, with how it updates (or why it can't from here). */
function UpdateLine({ provider: p, newer }: { provider: Provider; newer: { from?: string; to: string } }) {
  const t = useT();
  const running = !!p.update?.running;
  const manual = !p.registry && !p.update?.via;
  return (
    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <Badge tone="accent" dot className="shrink-0">{running ? t('prefs.providers.updating') : t('prefs.providers.updateAvailable')}</Badge>
      <span className="shrink-0 font-mono text-note text-fg-2">{newer.from ? `v${newer.from} → ` : ''}v{newer.to}</span>
      <span className="max-w-full min-w-0 truncate text-note text-muted" title={p.update?.via}>
        {manual ? t('prefs.providers.updateManual') : p.registry ? t('prefs.providers.fromRegistry') : <Trans k="prefs.providers.updateVia" params={{ via: <span className="font-mono text-note">{p.update?.via}</span> }} />}
      </span>
    </div>
  );
}

/** A profile's name, edited in place (Enter saves, Escape cancels). */
function RenameProfile({ provider: p, onDone }: { provider: Provider; onDone: () => void }) {
  const t = useT();
  const current = p.profile?.name ?? p.profileName ?? t('prefs.providers.mainProfile');
  const [name, setName] = useState(current);
  const save = async () => {
    const n = name.trim();
    if (n && n !== current) {
      const res = await call('providers.renameProfile', { id: p.id, name: n }, { errorTitle: t('prefs.providers.renameFailed') });
      if (res) setState((s) => ({ providers: upsertBy(s.providers, res, byId) }));
    }
    onDone();
  };
  return (
    <Input
      value={name} autoFocus maxLength={40} aria-label={t('prefs.providers.profileName')} beside="xs" className="w-48"
      onChange={(e) => setName(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') onDone(); }}
    />
  );
}

function ProviderItem({ provider: p, registry }: { provider: Provider; registry: Registry }) {
  const t = useT();
  const home = useStore((s) => s.system?.homeDir);
  const baseName = useStore((s) => (p.profile ? s.providers.find((x) => x.id === p.profile!.of)?.name : undefined));
  const [renaming, setRenaming] = useState(false);
  const newer = p.profile ? undefined : newerVersion(p, registry);
  // an agent with profiles names its own, default one too ("Claude Code · Default")
  const hasProfiles = takesProfiles(p);
  const [updating, setUpdating] = useState(false);
  const canUpdate = !!newer && (!!p.registry || !!p.update?.via);
  const [showCommand, setShowCommand] = useState(false);
  // the CLI's own version when the update check read it (a built-in's `version` is its bundled ACP adapter's)
  const shownVersion = p.update?.current ?? p.version;
  const versionTitle = p.update?.current && p.version && p.version !== p.update.current && !p.registry
    ? t('prefs.providers.versionTitle', { name: p.name, version: p.update.current, adapter: p.version }) : shownVersion ? `v${shownVersion}` : undefined;
  const missing = providerLogin(p).kind === 'not_installed';
  const command = [p.command, ...p.args].join(' ');
  const said = useSpot('row');
  return (
    <div id={agentRowId(p.id)} {...said.here} className={cn(p.profile ? PROFILE_ROW : SETTINGS_ROW, 'agent-row flex flex-wrap items-center gap-x-3')}>
      <ProviderMark provider={p} size={34} />
      {/* the same places from the end in every row: the switch, the menu, then what it needs (on a phone under its name, narrow.css) */}
      <div className="min-w-0 flex-1">
        {/* wraps rather than truncating: in a narrow window the version and badges go under the name */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {renaming ? <RenameProfile provider={p} onDone={() => setRenaming(false)} /> : <span className={cn('max-w-full min-w-0 truncate', SETTINGS_ROW_TITLE)} title={p.name}>
            {p.profile ? p.profile.name : p.name}
            {hasProfiles ? <span className="font-normal text-fg-2"> · {p.profileName ?? t('prefs.providers.mainProfile')}</span> : null}
          </span>}
          {shownVersion && !p.profile ? <span className="max-w-[9rem] shrink-0 truncate font-mono text-note text-muted" title={versionTitle}>v{shownVersion}</span> : null}
          {p.profile ? <Badge tone="neutral" className="shrink-0">{p.profile.source === 'synara' ? 'Synara' : t('prefs.providers.profile')}</Badge> : p.registry ? <Badge tone="neutral">{t('prefs.providers.registry')}</Badge> : !p.builtin ? <Badge tone="neutral">{t('prefs.providers.custom')}</Badge> : null}
          <ProviderStatusBadge provider={p} />
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-0.5">
          {p.profile ? (
            <p className={cn('selectable min-w-0 truncate font-mono text-note', SETTINGS_ROW_DESCRIPTION)} title={p.profile.home}>{shortPath(p.profile.home, home)}</p>
          ) : (
          <p className={cn('min-w-0 truncate', SETTINGS_ROW_DESCRIPTION)} title={p.description || undefined}>{p.description || command}</p>
          )}
          {p.profile ? null : <button
            type="button"
            onClick={() => setShowCommand((v) => !v)}
            aria-expanded={showCommand}
            aria-label={showCommand ? t('prefs.providers.hideCommand') : t('prefs.providers.showCommand')}
            title={showCommand ? t('prefs.providers.hideCommand') : t('prefs.providers.showCommand')}
            className="ab-pill inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none"
          >
            <Icon icon={ChevronRight} size={12} className={cn('transition-transform duration-150', showCommand && 'rotate-90')} />
          </button>}
        </div>
        {showCommand ? (
          <p className="selectable mt-1 truncate font-mono text-note text-muted" title={command}>{command}</p>
        ) : null}
        {missing && p.installHint ? (
          <p className="selectable ab-pill squircle mt-1.5 truncate rounded-control-sm bg-surface-2 px-2.5 py-1.5 font-mono text-note text-fg-2" title={p.installHint}>{p.installHint}</p>
        ) : null}
        {missing && p.installNeeds === 'node' ? (
          <p className="mt-1.5 text-ui text-warning">
            {t('prefs.providers.needsNode', machineParams())}{' '}
            <button type="button" className="text-fg-2 underline underline-offset-2 hover:text-fg" onClick={() => void native().openExternal(NODE_DOWNLOAD)}>{t('prefs.providers.getNode')}</button>
          </p>
        ) : null}
        {newer ? <UpdateLine provider={p} newer={newer} /> : null}
        {p.lastError ? <p className="selectable mt-1.5 line-clamp-2 text-ui text-danger">{p.lastError}</p> : null}
        {p.update?.error ? <p className="selectable mt-1.5 line-clamp-2 text-ui text-warning" title={p.update.error}>{p.update.error}</p> : null}
        <SaidHere spot={said} className="mt-1.5" />
      </div>
      {canUpdate ? (
        <span className="agent-primary flex shrink-0">
          <Button
            size="xs" variant="outline" icon={Download}
            loading={updating || !!p.update?.running || (!!p.registry && registry.adding.has(p.registry.id))}
            title={`${newer!.from ? `v${newer!.from} → ` : ''}v${newer!.to}`}
            onClick={async () => { setUpdating(true); await updateProvider(p); setUpdating(false); }}
          >
            {t('prefs.providers.update')}
          </Button>
        </span>
      ) : null}
      <ProviderActions
        provider={p} className="contents"
        more={[
          ...(p.profile || hasProfiles ? [{ label: t('common.rename'), icon: Pencil, onSelect: () => setRenaming(true) }] : []),
          ...(!p.builtin ? [{ label: t('prefs.providers.remove'), icon: Trash2, danger: true, onSelect: () => removeProvider(p, baseName) }] : []),
        ]}
      />
      <Switch label={t('prefs.providers.enable', { name: p.name })} checked={p.enabled && !p.locked} onChange={(v) => (p.locked ? ui.openPlans() : void setEnabled(p, v))} />
    </div>
  );
}

/** Asked in place by the row's own bin (Rare UI's delete button). Bots on one of its models go back to OpenCode's default. */
async function removeEndpoint(e: ModelEndpoint): Promise<void> {
  const res = await call('endpoints.delete', { id: e.id }, { errorTitle: t('prefs.providers.removeFailed', { name: e.name }), success: t('prefs.providers.removed', { name: e.name }) });
  if (res) await Promise.all([reloadEndpoints(), refreshProviders()]);
}

/** A custom model server: name, address and models, with Edit and Remove. One the plan doesn't have can still be removed. */
function EndpointItem({ endpoint: e, onEdit }: { endpoint: ModelEndpoint; onEdit: () => void }) {
  const t = useT();
  const locked = useOwnAiLocked();
  const models = e.models.length === 1 ? e.models[0]! : tn('prefs.providers.models', e.models.length);
  return (
    <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
      <span className={cn('flex shrink-0', locked && 'opacity-55')}><AddMark mark={e.preset || e.kind !== 'openai' ? { connection: e.preset ?? e.kind } : { icon: 'server' }} name={e.name} size={34} /></span>
      <div className={cn('min-w-0 flex-1', locked && 'opacity-55')}>
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('truncate', SETTINGS_ROW_TITLE)}>{e.name}</span>
          <Badge tone="neutral" className="shrink-0">OpenCode</Badge>
        </div>
        <p className={cn('mt-0.5 truncate', SETTINGS_ROW_DESCRIPTION)} title={e.models.join(', ')}>
          <span className="font-mono text-note">{e.baseUrl}</span> · {models}
        </p>
      </div>
      {locked ? <LockedMark size={14} /> : null}
      <Button size="icon-sm" variant="ghost" icon={Pencil} aria-disabled={locked || undefined} className={locked ? 'opacity-40' : undefined} aria-label={t('prefs.providers.editNamed', { name: e.name })} title={t('prefs.providers.edit')} onClick={locked ? () => ui.openPlans() : onEdit} />
      <DeleteButton label={t('prefs.providers.removeNamed', { name: e.name })} onConfirm={() => void removeEndpoint(e)} />
    </div>
  );
}

export function ProvidersSection() {
  const t = useT();
  const every = useStore((s) => s.providers);
  const brain = useBrainCloud();
  // on the new cloud AppuBot AI is built in and always on, so it has no row, and OpenCode has one once a key is saved for it (Add has it until then)
  const here = useOfferedHere();
  const providers = useMemo(() => every.filter((p) => (brain ? p.id !== CLOUD_AI_ID && offeredInCloud(p) : here(p))), [every, brain, here]);
  const [reading, setReading] = useState(false);
  const run = async (read: () => Promise<void>): Promise<void> => { setReading(true); await read(); setReading(false); };
  const [dialog, setDialog] = useState<{ edit?: ModelEndpoint; plan?: PlanId } | null>(null);
  // a cloud plan asked for elsewhere (a plan that needs a new sign-in): Add opens at it
  const planAsked = usePlans((s) => s.openAt);
  useEffect(() => {
    if (!planAsked) return;
    setDialog({ plan: planAsked });
    usePlans.setState({ openAt: null });
  }, [planAsked]);
  const endpoints = useEndpoints();
  const lastCheck = Math.max(0, ...providers.map((p) => p.update?.checkedAt ?? 0));
  const registry = useRegistry();
  const found = useFoundProfiles();
  // the cloud computer's agents: their own logins there, and no Tailscale of its own to set up (nor on the new cloud, which has no computer to reach)
  const onCloud = useStore((s) => !!s.system?.cloud);

  // built-ins in the app's order, each followed by its profiles (by name), then custom agents by name
  const others = providers.filter((p) => !p.profile);
  const tops = [...others].sort((a, b) => Number(b.builtin) - Number(a.builtin) || (a.builtin ? 0 : a.name.localeCompare(b.name)));
  const profilesOf = (id: string) => providers.filter((p) => p.profile?.of === id).sort((a, b) => a.name.localeCompare(b.name));
  // profiles whose agent isn't listed (kept, so they can still be removed)
  const orphans = providers.filter((p) => p.profile && !others.some((o) => o.id === p.profile!.of));
  const sorted = [...tops, ...orphans];

  return (
    <div className="space-y-6">
      <SettingsGroup
        bare
        title={t('settings.page.providers')}
        action={
          <>
            <Button id={settingAnchorId(MORE_AGENTS_TITLE)} size="xs" variant="outline" icon={Plus} className="scroll-mt-24" onClick={() => setDialog({})}>
              {t('prefs.providers.add')}
            </Button>
            <Menu
              items={[
                { label: t('prefs.providers.check'), icon: ArrowUp, ...(lastCheck ? { hint: t('prefs.providers.lastChecked', { time: new Date(lastCheck).toLocaleString(intlLocale()) }) } : {}), onSelect: () => void run(checkUpdates) },
                { label: t('prefs.providers.refreshAll'), icon: RefreshCw, onSelect: () => void run(refreshProviders) },
              ]}
              trigger={(p) => <Button {...p} size="icon-sm" variant="outline" icon={MoreHorizontal} aria-label={t('rail.more')} title={t('rail.more')} loading={reading} />}
            />
          </>
        }
      >
        {sorted.length ? (
          <SettingsCard>
            {[...tops, ...orphans].map((p) => (
              <Fragment key={p.id}>
                <ProviderItem provider={p} registry={registry} />
                {/* under an agent that has profiles: its profiles, the ones found on this Mac, then a new one */}
                {profilesOf(p.id).map((x) => <ProviderItem key={x.id} provider={x} registry={registry} />)}
                {takesProfiles(p) ? (
                  <>
                    {found.filter((f) => f.of === p.id).map((f) => <FoundProfileRow key={f.home} found={f} base={p} />)}
                    <AddProfileRow base={p} />
                  </>
                ) : null}
              </Fragment>
            ))}
          </SettingsCard>
        ) : (
          <SettingsEmptyState>{t('prefs.providers.empty')}</SettingsEmptyState>
        )}
      </SettingsGroup>

      <AccountPools />

      {endpoints.length ? (
        <SettingsGroup
          bare
          title={t('prefs.providers.modelConnections')}
        >
          <SettingsCard>
            {endpoints.map((e) => <EndpointItem key={e.id} endpoint={e} onEdit={() => setDialog({ edit: e })} />)}
          </SettingsCard>
        </SettingsGroup>
      ) : null}

      {onCloud || brain ? null : (
        <SettingsGroup title={t('prefs.providers.services')}>
          <TailscaleSettingRow />
        </SettingsGroup>
      )}

      {dialog ? <AddDialog registry={registry} {...(dialog.edit ? { edit: dialog.edit } : {})} {...(dialog.plan ? { plan: dialog.plan } : {})} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
