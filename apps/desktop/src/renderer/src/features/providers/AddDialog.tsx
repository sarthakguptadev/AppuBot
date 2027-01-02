import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CUSTOM_PRESET_ID, presetApis, presetBaseUrl, type PresetNote, type ProviderPreset } from '@appubot/connections';
import { ENDPOINT_PRESETS, USAGE_COMMAND_MAX, type EndpointApi, type EndpointKind, type ModelEndpoint, type PlanId } from '@appubot/protocol';
import { Check, ChevronRight, ExternalLink, Plus, Search } from '../../components/ui/icons';
import { Badge, Button, Dialog, FIELD_LABEL, Field, Icon, Input, SETTINGS_CARD, SETTINGS_ROW_DESCRIPTION, SettingsSegmented, Switch, Textarea, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { native } from '../../lib/native';
import { useBrainCloud } from '../brain/BrainChatNotice';
import { useThisComputer } from '../cloud/thisComputer';
import { byId, pushToast, setState, ui, upsertBy, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { ProviderActions, ProviderStatusBadge, refreshProviders } from './ProviderRow';
import { reloadEndpoints, useEndpoints } from './endpoints';
import { AddMark } from './providerLogos';
import { buildAddCatalog, isAdded, isLocked, isUnavailable, isWayLocked, planItem, searchAdd, type AddItem, type AgentWay, type Way } from './addCatalog';
import { LockedMark, useOwnAiLocked } from '../billing/Locked';
import { HERE_AGENTS, useFewAgents } from './offeredHere';
import { PlanPane } from '../brain/PlanPane';
import { loadPlans, usePlans, usePlansHere } from '../brain/planStore';
import type { Registry } from './RegistryCatalog';
import { machineParams, t, tn, useT } from '../../lib/i18n';

/*
 * Settings › Agents › Add: one searchable list of every agent and model provider (`addCatalog.ts`), each row a brand
 * with its mark. Opening one shows its way in, or a choice of ways for a brand with several: an agent to turn on or
 * install and sign in to, a key for a provider's models (handed to OpenCode, `endpoints.*`), a model server on this
 * computer, a server of the person's own, or an agent command of their own (`providers.upsert`).
 */

type Step = { kind: 'list' } | { kind: 'item'; item: AddItem; way?: number } | { kind: 'edit'; endpoint: ModelEndpoint };

/** Where a form puts its buttons: the dialog's footer (`at`), submitting the form by its id like every dialog's. */
interface Actions { at: HTMLElement | null; formId: string; onCancel: () => void }

/** A form's buttons in the dialog's footer, Cancel before them. */
function FooterActions({ actions, children }: { actions: Actions; children: ReactNode }) {
  const tr = useT();
  if (!actions.at) return null;
  return createPortal(<><Button variant="ghost" onClick={actions.onCancel}>{tr('common.cancel')}</Button>{children}</>, actions.at);
}

/** The words a row shows for its own and for the way it is (its label in the way picker). */
export function itemName(i: AddItem): string {
  return i.key === 'server' ? t('agents.add.ownServer') : i.key === 'command' ? t('agents.add.ownAgent') : i.name;
}
function wayLabel(w: Way): string {
  if (w.kind === 'agent') return t('agents.add.agent');
  if (w.kind === 'key') return w.preset.kind === 'plan' ? t('agents.add.plan') : t('agents.add.key');
  if (w.kind === 'local') return t('agents.add.local');
  if (w.kind === 'plan') return t('brain.plan.way');
  return '';
}
const NOTE_KEY: Record<PresetNote, Parameters<typeof t>[0]> = {
  interactive: 'agents.add.note.interactive', trial: 'agents.add.note.trial', us: 'agents.add.note.us',
  'supported-tools': 'agents.add.note.supportedTools', personal: 'agents.add.note.personal',
};
const FIELD_KEY: Record<string, Parameters<typeof t>[0]> = {
  region: 'agents.add.field.region', account: 'agents.add.field.account', gateway: 'agents.add.field.gateway', host: 'agents.add.field.host',
};

/** What a row of the new cloud needs ("Plan · API key"): an agent built in there runs on either, so it isn't one of them. */
function cloudNeeds(i: AddItem): string[] {
  const ways = i.ways.filter((w) => !(w.kind === 'agent' && w.provider?.builtin));
  const plan = ways.some((w) => w.kind === 'plan') ? [t('agents.add.plan')] : [];
  return [...plan, ...ways.filter((w) => w.kind !== 'plan').map(wayLabel)];
}

/** One line per row: its mark, its name, and what it is (Agent · Key) or that it's here already. */
function ListRow({ item, added, locked, cloud, onOpen }: { item: AddItem; added: boolean; locked: boolean; cloud: boolean; onOpen: () => void }) {
  const tr = useT();
  const off = isUnavailable(item);
  const kinds = [...new Set((cloud ? cloudNeeds(item) : item.ways.map(wayLabel)).filter(Boolean))].join(' · ');
  return (
    <button
      type="button" onClick={onOpen} aria-disabled={locked || undefined}
      className={cn('flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] focus-visible:outline-none', (off || locked) && 'opacity-55')}
    >
      <AddMark mark={item.mark} name={itemName(item)} size={28} />
      <span className="min-w-0 flex-1 truncate text-copy font-medium text-fg">{itemName(item)}</span>
      {added ? <Badge tone="success" className="shrink-0">{tr('agents.registry.added')}</Badge>
        : kinds ? <span className="shrink-0 text-note text-muted">{kinds}</span> : null}
      {locked ? <LockedMark size={14} /> : <Icon icon={ChevronRight} size={14} className="shrink-0 text-muted" />}
    </button>
  );
}

function List({ items, onOpen }: { items: AddItem[]; onOpen: (i: AddItem) => void }) {
  const tr = useT();
  const [query, setQuery] = useState('');
  const plans = usePlans((s) => s.view?.plans);
  const own = useOwnAiLocked();
  const cloud = useBrainCloud();
  const endpoints = useEndpoints();
  const here = useMemo(() => new Set(endpoints.map((e) => e.preset ?? (e.kind === 'openai' ? CUSTOM_PRESET_ID : e.kind))), [endpoints]);
  const shown = searchAdd(items, query, itemName);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="relative shrink-0">
        <Icon icon={Search} size={14} className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 text-muted" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('agents.add.search')} aria-label={tr('agents.add.search')} className="w-full ps-8" spellCheck={false} autoFocus />
      </div>
      {shown.length ? (
        <div className={cn(SETTINGS_CARD, 'min-h-0 overflow-y-auto py-1')}>
          {shown.map((i) => { const locked = isLocked(i, plans, own); return <ListRow key={i.key} item={i} added={!locked && isAdded(i, here, cloud)} locked={locked} cloud={cloud} onOpen={() => (locked ? ui.openPlans() : onOpen(i))} />; })}
        </div>
      ) : <p className="px-1 py-6 text-center text-ui text-muted">{tr('agents.add.noMatch', { query: query.trim() })}</p>}
    </div>
  );
}

/** An agent: turn a built-in on, install one from the registry, then sign in; or why it can't run here. */
function AgentPane({ way, registry, actions }: { way: AgentWay; registry: Registry; actions: Actions }) {
  const tr = useT();
  const id = way.provider?.id ?? way.registry?.providerId;
  // a registry agent added while this is open is found by where it came from
  const provider = useStore((s) => s.providers.find((p) => (id && p.id === id) || (!!way.registry && p.registry?.id === way.registry.id)));
  const site = way.registry?.website || way.registry?.repository || way.unavailable?.website || way.unavailable?.repository;
  const adding = !!way.registry && registry.adding.has(way.registry.id);
  const setOn = async (on: boolean) => {
    if (!provider) return;
    const res = await call('providers.upsert', { id: provider.id, name: provider.name, description: provider.description, command: provider.command, args: provider.args, env: provider.env, icon: provider.icon, enabled: on, installHint: provider.installHint });
    if (res) setState((s) => ({ providers: upsertBy(s.providers, res, byId) }));
  };
  const why = way.unavailable
    ? way.unavailable.reason === 'alias' ? tr('agents.add.alias', { name: way.unavailable.aliasOf ?? '' }) : tr('agents.add.noBuild', machineParams())
    : undefined;
  return (
    <div className="flex flex-col gap-3">
      {way.description ? <p className={SETTINGS_ROW_DESCRIPTION}>{way.description}</p> : null}
      {why ? <p className="text-ui text-warning">{why}</p> : null}
      {provider ? (
        <div className={cn(SETTINGS_CARD, 'flex items-center gap-3 px-4 py-3')}>
          <div className="min-w-0 flex-1"><ProviderStatusBadge provider={provider} /></div>
          {provider.enabled ? <ProviderActions provider={provider} /> : null}
          <Switch label={tr('prefs.providers.enable', { name: provider.name })} checked={provider.enabled && !provider.locked} onChange={(v) => (provider.locked ? ui.openPlans() : void setOn(v))} />
        </div>
      ) : null}
      {site ? (
        <button type="button" className="inline-flex w-fit items-center gap-1 text-ui text-fg-2 hover:text-fg" onClick={() => void native().openExternal(site)}>
          <Icon icon={ExternalLink} size={13} />{tr('agents.registry.website', { name: way.name })}
        </button>
      ) : null}
      <FooterActions actions={actions}>
        {way.registry && !provider && !why ? (
          <Button variant="primary" icon={Plus} loading={adding} onClick={() => void registry.add(way.registry!.id)}>{tr('agents.add')}</Button>
        ) : way.registry && provider?.registry && provider.registry.version !== way.registry.version ? (
          <Button variant="outline" loading={adding} onClick={() => void registry.add(way.registry!.id)}>{tr('prefs.providers.update')}</Button>
        ) : null}
      </FooterActions>
    </div>
  );
}

/** OpenCode runs the models: switched on when it's installed, else a line saying how to get it. */
async function makeOpenCodeReady(): Promise<string | undefined> {
  const oc = useStore.getState().providers.find((p) => p.id === 'opencode');
  if (!oc || !oc.installed) return t('agents.custom.needOpenCode');
  if (oc.enabled) return undefined;
  const res = await call('providers.upsert', {
    id: oc.id, name: oc.name, description: oc.description, command: oc.command, args: oc.args, env: oc.env, icon: oc.icon, enabled: true, installHint: oc.installHint,
  });
  if (res) setState((s) => ({ providers: upsertBy(s.providers, res, byId) }));
  return undefined;
}

const API_LABEL: Record<EndpointApi, string> = { chat: 'OpenAI', responses: 'OpenAI Responses', anthropic: 'Anthropic' };

/**
 * A model connection: a provider's key (`preset`), a server on this computer (`ollama`, `lmstudio`) or one of the
 * person's own (`openai`, any of the three request shapes). Its models are read with the key, then picked.
 */
function EndpointForm({ type, preset, edit, onDone, actions }: { type: EndpointKind; preset?: ProviderPreset; edit?: ModelEndpoint; onDone: () => void; actions: Actions }) {
  const tr = useT();
  const local = !preset && type !== 'openai';
  const own = !preset && type === 'openai';
  const start = ENDPOINT_PRESETS[type];
  const [name, setName] = useState(edit?.name ?? preset?.name ?? start.name);
  const [api, setApi] = useState<EndpointApi>(edit?.api ?? preset?.defaultApi ?? 'chat');
  const [fields, setFields] = useState<Record<string, string>>(() => ({ ...Object.fromEntries((preset?.fields ?? []).map((f) => [f.id, f.default ?? ''])), ...edit?.fields }));
  const [baseUrl, setBaseUrl] = useState(edit?.baseUrl ?? start.baseUrl);
  const [apiKey, setApiKey] = useState('');
  const [found, setFound] = useState<string[] | null>(edit ? edit.models : preset?.models === 'none' ? [...(preset.suggested ?? [])] : null);
  const [picked, setPicked] = useState<Set<string>>(new Set(edit?.models ?? []));
  const [checked, setChecked] = useState(false);
  const [filter, setFilter] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string>();
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const computer = useThisComputer();
  // where a server is an agent of its own, OpenCode isn't used for it
  const cloud = useBrainCloud();
  const noList = preset?.models === 'none';

  const address = (): string => {
    if (!preset) return baseUrl.trim();
    const r = presetBaseUrl(preset, api, fields);
    return r.ok ? r.baseUrl : '';
  };

  const probe = async (quiet = false) => {
    if (!preset && !baseUrl.trim()) return setError(tr('agents.custom.needAddress'));
    setProbing(true);
    setError(undefined);
    const model = noList ? [...picked][0] ?? typed.trim() : undefined;
    const r = await call('endpoints.probe', {
      id: edit?.id, baseUrl: address() || 'https://example.invalid', ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(preset ? { preset: preset.id, api, fields } : own ? { api } : {}), ...(model ? { model } : {}),
    }, { errorTitle: tr('agents.custom.reachFailed') });
    setProbing(false);
    if (!r) return;
    if (!r.ok) { if (!quiet || r.error) setError(r.error ?? tr('agents.custom.noModels')); return; }
    setChecked(true);
    if (!preset) setBaseUrl(r.baseUrl);
    // what was picked before stays picked, plus what was typed in by hand
    const keep = new Set([...picked, ...(model ? [model] : [])]);
    if (model === typed.trim()) setTyped('');
    const extra = [...keep].filter((m) => !r.models.includes(m));
    setFound([...r.models, ...extra]);
    // a local server's handful of models all go in; a big hosted list waits for a pick
    setPicked(!keep.size && r.models.length <= (local ? 20 : 3) ? new Set(r.models) : keep);
  };

  // a pasted key is checked straight away
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!preset || noList || apiKey.trim().length < 12) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void probe(true), 500);
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey]);

  const addTyped = () => {
    const m = typed.trim();
    if (!m) return;
    setFound((f) => (f?.includes(m) ? f : [...(f ?? []), m]));
    setPicked((s) => new Set(s).add(m));
    setTyped('');
  };

  const toggle = (m: string) => setPicked((s) => {
    const next = new Set(s);
    if (next.has(m)) next.delete(m); else next.add(m);
    return next;
  });

  const save = async () => {
    if (!name.trim()) return setError(tr('agents.custom.needName'));
    if (!picked.size) return setError(tr('agents.custom.needModel'));
    setSaving(true);
    setError(undefined);
    const res = await call('endpoints.save', {
      id: edit?.id, kind: preset ? 'openai' : type, name: name.trim(), baseUrl: address() || baseUrl.trim() || 'https://example.invalid', models: [...picked],
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(preset ? { preset: preset.id, api, fields } : own ? { api } : {}),
    }, { errorTitle: tr('agents.custom.saveFailed', { name: name.trim() }) });
    if (!res) return setSaving(false);
    const hint = cloud ? undefined : await makeOpenCodeReady();
    await Promise.all([reloadEndpoints(), refreshProviders()]);
    setSaving(false);
    (hint ? pushToast : pushDone)({
      title: edit ? tr('agents.custom.saved', { name: res.name }) : tr('agents.custom.added', { name: res.name }),
      ...(cloud ? {} : { body: hint ?? tn('agents.custom.inList', res.models.length) }),
      level: hint ? 'warning' : 'success',
    });
    onDone();
  };

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (found ?? []).filter((m) => !q || m.toLowerCase().includes(q));
  }, [found, filter]);
  const apis = preset ? presetApis(preset) : own ? (['chat', 'responses', 'anthropic'] as EndpointApi[]) : [];

  return (
    <form id={actions.formId} className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); void (found && (!noList || checked || edit) ? save() : probe()); }}>
      {preset?.note ? <p className="text-ui text-warning">{tr(NOTE_KEY[preset.note])}</p> : null}
      {own ? (
        <Field label={tr('agents.custom.name')} hint={tr('agents.custom.nameHint')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('agents.custom.namePlaceholder')} maxLength={40} autoFocus />
        </Field>
      ) : null}
      {own ? (
        <SettingsSegmented fill label={tr('agents.add.api')} value={api} onChange={(v) => { setApi(v); setFound(edit ? found : null); }} options={apis.map((a) => ({ value: a, label: API_LABEL[a] }))} />
      ) : null}
      {preset ? (preset.fields ?? []).map((f) => (
        <Field key={f.id} label={FIELD_KEY[f.id] ? tr(FIELD_KEY[f.id]!) : f.label}>
          <Input value={fields[f.id] ?? ''} onChange={(e) => setFields((v) => ({ ...v, [f.id]: e.target.value }))} placeholder={f.placeholder ?? f.default ?? ''} spellCheck={false} className="font-mono text-copy" />
        </Field>
      )) : (
        <Field label={tr('agents.custom.address')} hint={local ? tr('agents.custom.addressHintLocal', { name: start.name, computer: computer.name }) : undefined}>
          <Input
            value={baseUrl} onChange={(e) => { setBaseUrl(e.target.value); setFound(edit ? found : null); }}
            placeholder="https://example.com/v1" spellCheck={false} className="font-mono text-copy" autoFocus={local}
          />
        </Field>
      )}
      <Field
        label={(
          <span className="flex items-center justify-between gap-2">
            <span>{local ? tr('agents.custom.keyOptional') : tr('agents.custom.key')}</span>
            {preset?.keyUrl ? (
              <button type="button" className="inline-flex items-center gap-1 font-normal text-fg-2 hover:text-fg" onClick={() => void native().openExternal(preset.keyUrl!)}>
                {tr('agents.add.getKey')}<Icon icon={ExternalLink} size={12} />
              </button>
            ) : null}
          </span>
        )}
        hint={tr('agents.custom.keyHint', { computer: computer.name })}
      >
        <div className="relative">
          <Input
            type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={(e) => { setApiKey(e.target.value); setChecked(false); }}
            placeholder={edit?.keySaved ? tr('agents.keys.savedPlaceholder') : local ? tr('agents.custom.keyPlaceholderLocal') : 'sk-…'}
            className="w-full pe-9 font-mono text-copy" autoFocus={!!preset && !preset.fields?.length}
          />
          {checked ? <Icon icon={Check} size={15} strokeWidth={2.4} className="pointer-events-none absolute top-1/2 end-3 -translate-y-1/2 text-success" aria-label={tr('agents.add.keyWorks')} /> : null}
        </div>
      </Field>

      {found ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className={FIELD_LABEL}>{tr('agents.custom.models')}{found.length ? <span className="font-normal text-muted"> · {tr('agents.custom.picked', { picked: picked.size, total: found.length })}</span> : null}</span>
            {found.length > 1 ? (
              <div className="flex items-center gap-1">
                <Button size="xs" variant="ghost" onClick={() => setPicked(new Set(shown.length ? [...picked, ...shown] : picked))}>{tr('agents.custom.pickAll')}</Button>
                <Button size="xs" variant="ghost" onClick={() => setPicked(new Set([...picked].filter((m) => !shown.includes(m))))}>{tr('agents.custom.pickNone')}</Button>
              </div>
            ) : null}
          </div>
          {found.length > 8 ? (
            <div className="relative">
              <Icon icon={Search} size={14} className="pointer-events-none absolute top-1/2 start-3.5 -translate-y-1/2 text-muted" />
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tr('agents.custom.searchModels')} className="ps-9" />
            </div>
          ) : null}
          {found.length ? (
            <div className={cn(SETTINGS_CARD, 'max-h-56 overflow-y-auto')}>
              {shown.length ? shown.map((m) => (
                <button
                  key={m} type="button" onClick={() => toggle(m)}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-copy hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]"
                >
                  <span className={cn('ab-pill flex size-4 shrink-0 items-center justify-center rounded-[5px] border', picked.has(m) ? 'border-accent bg-accent text-white' : 'border-border')}>
                    {picked.has(m) ? <Icon icon={Check} size={11} strokeWidth={2.6} /> : null}
                  </span>
                  <span className="min-w-0 truncate font-mono text-ui text-fg">{m}</span>
                </button>
              )) : <p className="px-3 py-3 text-ui text-muted">{tr('agents.custom.noMatch')}</p>}
            </div>
          ) : null}
          <div className="flex gap-2">
            <Input
              value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={tr('agents.custom.addByName')} spellCheck={false}
              className="flex-1 font-mono"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } }}
            />
            <Button variant="outline" icon={Plus} disabled={!typed.trim()} onClick={addTyped}>{tr('agents.add')}</Button>
          </div>
        </div>
      ) : null}

      {error ? <p className="selectable text-ui text-danger">{error}</p> : null}
      <FooterActions actions={actions}>
        {found && !noList ? <Button variant="ghost" className="order-first me-auto" loading={probing} onClick={() => void probe()}>{tr('agents.custom.findAgain')}</Button> : null}
        {noList && !checked && !edit
          ? <Button type="submit" form={actions.formId} variant="primary" loading={probing} disabled={!picked.size && !typed.trim()}>{tr('agents.add.check')}</Button>
          : found
            ? <Button type="submit" form={actions.formId} variant="primary" loading={saving} disabled={!picked.size}>{edit ? tr('agents.custom.save') : tn('agents.custom.addModels', picked.size)}</Button>
            : <Button type="submit" form={actions.formId} variant="primary" loading={probing}>{tr('agents.custom.find')}</Button>}
      </FooterActions>
    </form>
  );
}

function parseEnv(text: string): { env: Record<string, string>; error?: string } {
  const env: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i <= 0) return { env, error: t('agents.custom.envError', { line }) };
    env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { env };
}

function AgentForm({ onDone, actions }: { onDone: () => void; actions: Actions }) {
  const tr = useT();
  const providers = useStore((s) => s.providers);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [envText, setEnvText] = useState('');
  const [usage, setUsage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) return setError(tr('agents.custom.needAgentName'));
    if (!command.trim()) return setError(tr('agents.custom.needCommand'));
    // its id comes from the name, kept clear of the agents already here
    const base = name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 32) || 'agent';
    let id = base;
    for (let n = 2; providers.some((p) => p.id === id); n++) id = `${base}-${n}`;
    const { env, error: envError } = parseEnv(envText);
    if (envError) return setError(envError);
    setError(null);
    setBusy(true);
    const res = await call(
      'providers.upsert',
      { id, name: name.trim(), command: command.trim(), args: args.trim() ? args.trim().split(/\s+/) : [], env, enabled: true, ...(usage.trim() ? { usageCommand: usage.trim() } : {}) },
      { errorTitle: tr('agents.custom.addAgentFailed'), success: tr('agents.custom.added', { name: name.trim() }) },
    );
    setBusy(false);
    if (!res) return;
    setState((s) => ({ providers: upsertBy(s.providers, res, byId) }));
    onDone();
    void refreshProviders();
  };

  return (
    <form id={actions.formId} className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label={tr('agents.custom.name')}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Qwen Code" maxLength={40} autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={tr('agents.custom.command')} hint={tr('agents.custom.commandHint')}>
          <Input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="qwen" spellCheck={false} className="font-mono text-copy" />
        </Field>
        <Field label={tr('agents.custom.args')} hint={tr('agents.custom.argsHint')}>
          <Input value={args} onChange={(e) => setArgs(e.target.value)} placeholder="--acp" spellCheck={false} className="font-mono text-copy" />
        </Field>
      </div>
      <Field label={tr('agents.custom.env')} hint={tr('agents.custom.envHint')}>
        <Textarea value={envText} onChange={(e) => setEnvText(e.target.value)} minRows={3} placeholder={'API_KEY=...\nLOG_LEVEL=info'} spellCheck={false} className="font-mono text-copy" />
      </Field>
      <Field label={tr('agents.custom.usageCommand')} hint={tr('agents.custom.usageCommandHint')}>
        <Input value={usage} onChange={(e) => setUsage(e.target.value)} placeholder="/usage" maxLength={USAGE_COMMAND_MAX} spellCheck={false} className="font-mono text-copy" />
      </Field>
      {error ? <p className="selectable text-ui text-danger">{error}</p> : null}
      <FooterActions actions={actions}>
        <Button type="submit" form={actions.formId} variant="primary" icon={Plus} loading={busy}>{tr('agents.custom.addAgent')}</Button>
      </FooterActions>
    </form>
  );
}

/** The way picker for a brand with several (Agent · Key), then that way's pane. */
function ItemPane({ item, registry, onDone, actions, way: first = 0 }: { item: AddItem; registry: Registry; onDone: () => void; actions: Actions; way?: number }) {
  const plans = usePlans((s) => s.view?.plans);
  const own = useOwnAiLocked();
  const [at, setAt] = useState(() => (isWayLocked(item.ways[first] ?? item.ways[0]!, plans, own) ? Math.max(0, item.ways.findIndex((w) => !isWayLocked(w, plans, own))) : first));
  const way = item.ways[at] ?? item.ways[0]!;
  const pick = (i: number) => (isWayLocked(item.ways[i]!, plans, own) ? ui.openPlans() : setAt(i));
  return (
    <div className="flex flex-col gap-4">
      {item.ways.length > 1 ? (
        <SettingsSegmented fill label={itemName(item)} value={String(at)} onChange={(v) => pick(Number(v))} options={item.ways.map((w, i) => ({ value: String(i), label: wayLabel(w) }))} />
      ) : null}
      <WayPane key={at} way={way} registry={registry} onDone={onDone} actions={actions} />
    </div>
  );
}

function WayPane({ way, registry, onDone, actions }: { way: Way; registry: Registry; onDone: () => void; actions: Actions }) {
  if (way.kind === 'agent') return <AgentPane way={way} registry={registry} actions={actions} />;
  if (way.kind === 'key') return <EndpointForm type="openai" preset={way.preset} onDone={onDone} actions={actions} />;
  if (way.kind === 'local') return <EndpointForm type={way.type} onDone={onDone} actions={actions} />;
  if (way.kind === 'plan') return <PlanPane plan={way.plan} actions={actions} />;
  if (way.kind === 'server') return <EndpointForm type="openai" onDone={onDone} actions={actions} />;
  return <AgentForm onDone={onDone} actions={actions} />;
}

/** One provider's key alone (the first run's More providers). */
export function KeyDialog({ preset, onClose }: { preset: ProviderPreset; onClose: () => void }) {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const actions: Actions = { at: footer, formId: useId(), onCancel: onClose };
  return (
    <Dialog
      open onClose={onClose} size="md"
      title={<span className="flex items-center gap-2"><AddMark mark={{ connection: preset.id }} name={preset.name} size={24} />{preset.name}</span>}
      footer={<div ref={setFooter} className="contents" />}
    >
      <EndpointForm type="openai" preset={preset} onDone={onClose} actions={actions} />
    </Dialog>
  );
}

/** `edit`: open straight at a saved model connection; `plan`: at a cloud plan's sign-in; else the list. */
export function AddDialog({ registry, edit, plan, onClose }: { registry: Registry; edit?: ModelEndpoint; plan?: PlanId; onClose: () => void }) {
  const tr = useT();
  const providers = useStore((s) => s.providers);
  const cloud = useBrainCloud();
  const plansHere = usePlansHere();
  const offered = usePlans((s) => s.view?.plans);
  const plans = useMemo(() => (plansHere && offered ? offered.map((p) => p.plan) : undefined), [plansHere, offered]);
  useEffect(() => { if (plansHere) void loadPlans(); }, [plansHere]);
  const few = useFewAgents();
  const items = useMemo(() => (few
    ? buildAddCatalog({ providers: providers.filter((p) => HERE_AGENTS.includes(p.id)), agents: [], unavailable: [], plans, cloud }).filter((i) => i.key !== 'command')
    : buildAddCatalog({ providers, agents: registry.agents, unavailable: registry.unavailable, plans, cloud })), [few, providers, registry.agents, registry.unavailable, plans, cloud]);
  const [step, setStep] = useState<Step>(() => {
    if (edit) return { kind: 'edit', endpoint: edit };
    const at = plan ? planItem(items, plan) : null;
    return at ? { kind: 'item', item: at.item, way: at.way } : { kind: 'list' };
  });
  // a plan asked for before the plans were read: opened once they are
  const waitingFor = useRef(step.kind === 'list' ? plan : undefined);
  useEffect(() => {
    if (!waitingFor.current) return;
    const at = planItem(items, waitingFor.current);
    if (!at) return;
    waitingFor.current = undefined;
    setStep({ kind: 'item', item: at.item, way: at.way });
  }, [items]);
  // the forms put their buttons in the footer, like every other dialog's
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const actions: Actions = { at: footer, formId: useId(), onCancel: onClose };
  const title = step.kind === 'list' ? tr('agents.add.title') : step.kind === 'edit' ? step.endpoint.name : itemName(step.item);
  const back = step.kind === 'item';
  const editPreset = step.kind === 'edit' ? items.flatMap((i) => i.ways).find((w): w is Extract<Way, { kind: 'key' }> => w.kind === 'key' && w.preset.id === step.endpoint.preset)?.preset : undefined;
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      step={step.kind}
      {...(step.kind === 'list' ? { className: 'h-[min(680px,calc(100vh-2*var(--sheet-gap)))]', bodyClassName: 'flex flex-col' } : {})}
      title={
        back ? (
          <span className="flex items-center gap-2">
            <AddMark mark={step.item.mark} name={title} size={24} />
            {title}
          </span>
        ) : title
      }
      onBack={back ? () => setStep({ kind: 'list' }) : undefined}
      footer={step.kind === 'list' ? undefined : <div ref={setFooter} className="contents" />}
    >
      {step.kind === 'list' ? <List items={items} onOpen={(item) => setStep({ kind: 'item', item })} />
        : step.kind === 'edit' ? <EndpointForm type={step.endpoint.kind} {...(editPreset ? { preset: editPreset } : {})} edit={step.endpoint} onDone={onClose} actions={actions} />
          : <ItemPane key={step.item.key} item={step.item} registry={registry} onDone={onClose} actions={actions} {...(step.way !== undefined ? { way: step.way } : {})} />}
    </Dialog>
  );
}
