import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PROVIDER_PRESETS, type ProviderPreset } from '@appubot/connections';
import { FREE_AGENT_ID, type Provider } from '@appubot/protocol';
import { providerLogin } from '@appubot/chat-core';
import { ChevronDown, RefreshCw } from '../../components/ui/icons';
import { Icon, Menu, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { machineParams, t, tn, useT } from '../../lib/i18n';
import { byId, getState, setState, upsertBy, useStore } from '../../lib/store';
import { ProviderActions, ProviderMark, refreshProviders } from '../providers/ProviderRow';
import { KeyDialog } from '../providers/AddDialog';
import { useEndpoints } from '../providers/endpoints';
import { HERE_AGENTS } from '../providers/offeredHere';
import { AddMark } from '../providers/providerLogos';
import { StepShell } from './StepShell';
import { TaskCheck } from '../../components/rare/TaskCheck';

/** what each agent runs on, in a few words */
const HINTS: Record<string, () => string> = {
  'claude-code': () => t('onboarding.agents.hintClaude'),
  codex: () => t('onboarding.agents.hintCodex'),
  cursor: () => t('onboarding.agents.hintCursor'),
  grok: () => t('onboarding.agents.hintGrok'),
  copilot: () => t('onboarding.agents.hintCopilot'),
  opencode: () => t('onboarding.agents.hintOpencode'),
};
/**
 * always shown; the others once they are on this computer (or behind "More agents"). OpenCode leads: it needs no
 * account, AppuBot installs it by itself (core `freeAgent.ts`) and a new setup starts on it
 */
const MAIN = ['opencode', 'claude-code', 'codex'];

/** it can run a bot now: signed in, or installed with a login AppuBot can't check */
const usable = (p: Provider): boolean => {
  const k = providerLogin(p).kind;
  return k === 'logged_in' || k === 'unknown';
};

/** More providers: each takes the person's own key, the most asked for first */
const KEYS_FIRST = ['anthropic', 'openai', 'google', 'openrouter', 'xai'];
const KEY_PRESETS: readonly ProviderPreset[] = [...KEYS_FIRST.flatMap((id) => PROVIDER_PRESETS.find((p) => p.id === id) ?? []), ...PROVIDER_PRESETS.filter((p) => !KEYS_FIRST.includes(p.id))];

const order = (p: Provider): number => (MAIN.includes(p.id) ? MAIN.indexOf(p.id) : p.builtin ? 10 : 20);

/**
 * The agent bots run on (`settings.defaultProviderId`): pick one that's signed in, or install / sign in to one here.
 * Continue makes the pick the default and moves the first bot (the one setup made) onto it, switching the agent on if
 * it was off (Cursor, Grok, Copilot and OpenCode start off).
 */
export function AgentsStep({ onNext, onSkip = onNext, onBack, body, bare }: {
  onNext: () => void; onSkip?: () => void; onBack: () => void;
  /** the line under the headline, in place of its own */
  body?: string;
  /** a step on its own: no stage dots, and the cloud's agents, all at once (`HERE_AGENTS`) */
  bare?: boolean;
}) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const defaultId = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const [picked, setPicked] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  // a provider with the person's own key: its models run in OpenCode
  const [key, setKey] = useState<ProviderPreset | null>(null);
  const saved = useEndpoints();
  const endpoints = bare ? saved : [];
  const known = useRef<string[] | null>(null);
  const ids = endpoints.map((e) => e.id).join('\n');
  useEffect(() => {
    const now = ids ? ids.split('\n') : [];
    const added = known.current && now.find((id) => !known.current!.includes(id));
    known.current = now;
    // the one just added is the pick
    if (added) { setPicked(added); setKey(null); }
  }, [ids]);

  const list = bare
    ? HERE_AGENTS.flatMap((id) => providers.find((p) => p.id === id) ?? [])
    : providers.filter((p) => !p.profile).sort((a, b) => order(a) - order(b));
  const shown = bare ? list : list.filter((p) => MAIN.includes(p.id) || providerLogin(p).kind !== 'not_installed' || more);
  const hidden = list.length - shown.length;
  // what Continue will use: the one picked, else the default when it can run, else the first that can
  const ready = list.filter(usable);
  const first = ready.find((p) => p.id === defaultId) ?? ready[0];
  const endpoint = endpoints.find((e) => e.id === picked) ?? (first ? undefined : endpoints[0]);
  const selected = endpoint ? undefined : ready.find((p) => p.id === picked) ?? first;
  // the first run recommends the one it starts on
  const suggested = first?.id ?? list[0]?.id;

  // back from signing in (Terminal, the browser): look again, at most every few seconds
  const lastCheck = useRef(0);
  useEffect(() => {
    const f = () => {
      if (Date.now() - lastCheck.current < 4000) return;
      lastCheck.current = Date.now();
      void refreshProviders();
    };
    window.addEventListener('focus', f);
    return () => window.removeEventListener('focus', f);
  }, []);

  const withKey = async () => {
    const modelId = `${endpoint!.providerKey}/${endpoint!.models[0]}`;
    const s = await call('settings.update', { defaultProviderId: FREE_AGENT_ID, defaultModelId: modelId }, { errorTitle: t('onboarding.agents.saveFailed') });
    if (!s) return;
    setState({ settings: s });
    const first = getState().bots[0];
    if (first && !(await call('bots.update', { id: first.id, patch: { providerId: FREE_AGENT_ID, modelId } }, { errorTitle: t('onboarding.agents.moveFailed', { name: first.name }) }))) return;
    onNext();
  };
  const proceed = async () => {
    if (endpoint) { setSaving(true); try { await withKey(); } finally { setSaving(false); } return; }
    if (!selected) return onNext();
    setSaving(true);
    try {
      if (!selected.enabled) {
        const res = await call('providers.upsert', {
          id: selected.id, name: selected.name, description: selected.description, command: selected.command, args: selected.args,
          env: selected.env, icon: selected.icon, enabled: true, installHint: selected.installHint,
        }, { errorTitle: t('onboarding.agents.turnOnFailed', { name: selected.name }) });
        if (!res) return;
        setState((s) => ({ providers: upsertBy(s.providers, res, byId) }));
      }
      if (selected.id !== defaultId) {
        const s = await call('settings.update', { defaultProviderId: selected.id, defaultModelId: '' }, { errorTitle: t('onboarding.agents.saveFailed') });
        if (!s) return;
        setState({ settings: s });
      }
      // the bot setup made rides along (it hasn't talked yet, so nothing is lost)
      const first = getState().bots[0];
      // the step stays until it has (its error says so), rather than going on with the bot on another agent
      if (first && first.providerId !== selected.id && !(await call('bots.update', { id: first.id, patch: { providerId: selected.id } }, { errorTitle: t('onboarding.agents.moveFailed', { name: first.name }) }))) return;
      onNext();
    } finally {
      setSaving(false);
    }
  };

  return (
    <StepShell
      title={t('onboarding.agents.title')}
      body={body ?? t('onboarding.agents.body')}
      bare={bare}
      onBack={onBack}
      primary={{ title: t('onboarding.continue'), loading: saving, disabled: !selected && !endpoint, onClick: () => void proceed() }}
      secondary={!selected && !endpoint ? { title: t('onboarding.skipForNow'), onClick: onSkip } : undefined}
    >
      <div className={bare ? 'mx-auto grid w-full max-w-[480px] grid-cols-1 gap-2.5' : 'grid grid-cols-1 gap-2.5 min-[760px]:grid-cols-2'}>
        {shown.map((p) => (
          <AgentCard key={p.id} provider={p} selected={selected?.id === p.id} recommended={p.id === (bare ? suggested : 'claude-code')} onPick={() => setPicked(p.id)} />
        ))}
        {endpoints.map((e) => (
          <Card key={e.id} ok selected={endpoint?.id === e.id} onPick={() => setPicked(e.id)} mark={<AddMark mark={e.preset ? { connection: e.preset } : { icon: 'server' }} name={e.name} size={38} />} name={e.name} dot="bg-success" status={`${t('onboarding.agents.ready')} · ${tn('prefs.providers.models', e.models.length)}`} />
        ))}
      </div>
      {!list.length ? <div className="py-8 text-center text-copy text-muted">{t('onboarding.agents.looking', { thisMachine: machineParams().thisMachine })}</div> : null}
      {bare ? (
        <div className="mt-4 flex justify-center">
          <Menu
            align="center" label={t('onboarding.agents.moreProviders')} className="min-w-[240px]"
            items={KEY_PRESETS.map((p) => ({ label: p.name, leading: <AddMark mark={{ connection: p.id }} name={p.name} size={22} />, onSelect: () => setKey(p) }))}
            trigger={(a) => (
              <button type="button" {...a} className="ab-press flex h-8 items-center gap-1 rounded-full px-3 text-ui text-fg-2 outline-none hover:bg-surface-2 hover:text-fg focus-visible:bg-surface-2 aria-expanded:bg-surface-2 aria-expanded:text-fg">
                {t('onboarding.agents.moreProviders')} <Icon icon={ChevronDown} size={13} className="text-muted" />
              </button>
            )}
          />
        </div>
      ) : <div className="mt-4 flex items-center justify-center gap-1 text-ui text-muted">
        {hidden > 0 ? (
          <button type="button" onClick={() => setMore(true)} className="ab-pill squircle flex items-center gap-1 rounded-control-sm px-2 py-1 hover:text-fg">
            {tn('onboarding.agents.more', hidden)} <Icon icon={ChevronDown} size={13} />
          </button>
        ) : null}
        {hidden > 0 ? <span aria-hidden>·</span> : null}
        <button
          type="button" disabled={checking}
          onClick={async () => { setChecking(true); await refreshProviders(); setChecking(false); }}
          className="ab-pill squircle flex items-center gap-1 rounded-control-sm px-2 py-1 hover:text-fg disabled:opacity-60"
        >
          <Icon icon={RefreshCw} size={12} className={cn(checking && 'animate-spin')} />
          {checking ? t('onboarding.agents.checking') : t('onboarding.agents.checkAgain')}
        </button>
      </div>}
      {key ? <KeyDialog preset={key} onClose={() => setKey(null)} /> : null}
    </StepShell>
  );
}

function AgentCard({ provider: p, selected, recommended, onPick }: { provider: Provider; selected: boolean; recommended: boolean; onPick: () => void }) {
  const t = useT();
  const v = providerLogin(p);
  const ok = usable(p);
  const status = v.kind === 'logged_in' ? [t('onboarding.agents.ready'), p.auth?.plan].filter(Boolean).join(' · ')
    : v.kind === 'unknown' ? t('onboarding.agents.installed')
      : v.kind === 'logged_out' ? t('onboarding.agents.signedOut')
        : v.kind === 'error' ? t('onboarding.agents.cantStart')
          : t('onboarding.agents.notInstalled');
  return (
    <Card
      ok={ok} selected={selected} onPick={onPick} mark={<ProviderMark provider={p} size={38} />} name={p.name}
      tag={recommended ? t('onboarding.agents.recommended') : undefined}
      dot={ok ? 'bg-success' : v.kind === 'logged_out' ? 'bg-attention' : 'bg-surface-3'} status={status} title={p.lastError ?? HINTS[p.id]?.() ?? p.description}
      action={<ProviderActions provider={p} compact />}
    />
  );
}

/** A choice: its mark, its name, how it stands, and the check, or what it needs first (`action`). */
function Card({ ok, selected, onPick, mark, name, tag, dot, status, title, action }: { ok: boolean; selected: boolean; onPick: () => void; mark: ReactNode; name: string; tag?: string | undefined; dot: string; status: string; title?: string | undefined; action?: ReactNode }) {
  return (
    <div
      role={ok ? 'radio' : undefined}
      aria-checked={ok ? selected : undefined}
      tabIndex={ok ? 0 : undefined}
      onClick={ok ? onPick : undefined}
      onKeyDown={ok ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } } : undefined}
      className={cn(
        'glass-raised squircle flex min-h-[72px] items-center gap-3.5 rounded-[16px] px-4 py-3 text-start transition-[background-color,box-shadow] duration-150',
        ok && 'cursor-pointer hover:bg-surface-2',
        selected && '!border-transparent !bg-[color-mix(in_srgb,var(--ab-accent)_7%,var(--ab-surface))] shadow-[0_0_0_1.5px_var(--ab-accent)]',
        'focus-visible:outline-none',
      )}
    >
      {mark}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate text-copy font-medium text-fg">{name}</span>
          {tag ? <span className="ab-pill min-w-0 shrink-[999] truncate rounded-[5px] bg-surface-2 px-2 py-px text-tiny font-medium text-fg-2">{tag}</span> : null}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-note">
          <span className={cn('size-1.5 shrink-0 rounded-full', dot)} />
          <span className={cn('truncate', ok ? 'text-fg-2' : 'text-muted')} title={title}>{status}</span>
        </div>
      </div>
      {ok ? (
        <TaskCheck checked={selected} />
      ) : (
        // its own buttons don't pick the card
        <div onClick={(e) => e.stopPropagation()}>{action}</div>
      )}
    </div>
  );
}
