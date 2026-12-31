import { useEffect, useRef, useState } from 'react';
import type { Provider } from '@appubot/protocol';
import { providerLogin } from '@appubot/chat-core';
import { ChevronDown, RefreshCw } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { machineParams, t, tn, useT } from '../../lib/i18n';
import { byId, getState, setState, upsertBy, useStore } from '../../lib/store';
import { ProviderActions, ProviderMark, refreshProviders } from '../providers/ProviderRow';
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
  /** no stage dots: a step on its own */
  bare?: boolean;
}) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const defaultId = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const [picked, setPicked] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  const list = providers.filter((p) => !p.profile).sort((a, b) => order(a) - order(b));
  const shown = list.filter((p) => MAIN.includes(p.id) || providerLogin(p).kind !== 'not_installed' || more);
  const hidden = list.length - shown.length;
  // what Continue will use: the one picked, else the default when it can run, else the first that can
  const ready = list.filter(usable);
  const first = ready.find((p) => p.id === defaultId) ?? ready[0];
  const selected = ready.find((p) => p.id === picked) ?? first;
  // the first run recommends the one it starts on
  const suggested = first?.id ?? MAIN[0];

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

  const proceed = async () => {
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
      primary={{ title: t('onboarding.continue'), loading: saving, disabled: !selected, onClick: () => void proceed() }}
      secondary={!selected ? { title: t('onboarding.skipForNow'), onClick: onSkip } : undefined}
    >
      <div className="grid grid-cols-1 gap-2.5 min-[760px]:grid-cols-2">
        {shown.map((p) => (
          <AgentCard key={p.id} provider={p} selected={selected?.id === p.id} recommended={p.id === (bare ? suggested : 'claude-code')} onPick={() => setPicked(p.id)} />
        ))}
      </div>
      {!list.length ? <div className="py-8 text-center text-copy text-muted">{t('onboarding.agents.looking', { thisMachine: machineParams().thisMachine })}</div> : null}
      <div className="mt-4 flex items-center justify-center gap-1 text-ui text-muted">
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
      </div>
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
      <ProviderMark provider={p} size={38} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate text-copy font-medium text-fg">{p.name}</span>
          {recommended ? <span className="ab-pill min-w-0 shrink-[999] truncate rounded-[5px] bg-surface-2 px-2 py-px text-tiny font-medium text-fg-2">{t('onboarding.agents.recommended')}</span> : null}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-note">
          <span className={cn('size-1.5 shrink-0 rounded-full', ok ? 'bg-success' : v.kind === 'logged_out' ? 'bg-attention' : 'bg-surface-3')} />
          <span className={cn('truncate', ok ? 'text-fg-2' : 'text-muted')} title={p.lastError ?? HINTS[p.id]?.() ?? p.description}>{status}</span>
        </div>
      </div>
      {ok ? (
        <TaskCheck checked={selected} />
      ) : (
        // its own buttons don't pick the card
        <div onClick={(e) => e.stopPropagation()}><ProviderActions provider={p} compact /></div>
      )}
    </div>
  );
}
