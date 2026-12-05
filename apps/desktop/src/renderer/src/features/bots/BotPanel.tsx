/**
 * The side panel's Details tab: everything a bot is set up with, changed here (there is no editor dialog; the avatar,
 * name and job are in the panel's top, features/bots/BotHero.tsx, and its threads are the tab before this one). One
 * card of one-line rows, the name at the left and its value or control at the end: the model with its effort, the
 * permission mode, computer use (and the way to allow it on a Mac that hasn't), chief, whose logins it uses on a team's
 * computer, the voice it reads replies in, its apps, its instructions (a row with a right arrow: it opens their editor in the tab, which saves by
 * itself), its backup models (the same, onto their list: BackupModels.tsx) and how full the chat's context is. A model or mode picked here is the chat's at once and becomes the bot's
 * own, so its next threads start on it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CLOUD_VOICE_NAMES, DEFAULT_VOICE_TTS_MODEL, SIDE_THREAD_DEFAULTS, SIDE_THREAD_MAX, findVoiceModel, offersFastMode, withModelOption, type Bot, type BotFollow, type BotThreads, type CloudReader, type ReadWith } from '@appubot/protocol';
import { botLoginsText } from '@appubot/chat-core';
import { AlertCircle, Check, ChevronDown, ChevronLeft, ChevronRight, RotateCcw } from '../../components/ui/icons';
import { Button, EmptyState, Icon, MarkdownEditor, Menu, Select, SettingsCard, SettingsSegmented, Switch, cn, type MenuItem } from '../../components/ui';
import { updateBot } from '../../lib/actions';
import { useAutoSave } from '../../lib/hooks';
import { COMPUTER_USE } from '../../lib/platform';
import { selectSelectedBot, selectSelectedThread, ui, useStore } from '../../lib/store';
import { ModePicker, ThreadModelPicker } from '../chat/ComposerBar';
import { ContextRing } from '../chat/ContextRing';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { useComputerAccessMissing } from '../computer/PermissionRows';
import { CHROME_TRIGGER, ModelPicker, type ModelPick } from '../providers/ModelPicker';
import { PermissionPicker, genericMode } from '../providers/PermissionPicker';
import { PERMISSIONS_TITLE, settingAnchorId } from '../settings/nav';
import { thisMachineName, useT } from '../../lib/i18n';
import { BackupModels } from './BackupModels';
import { useCloudVoices } from '../voice/cloudVoices';
import { VoiceWithMark } from '../voice/voiceServiceLogos';
import { usePasswordManagers } from '../vault/PasswordManagers';
import { PasswordManagerMark } from '../settings/brandLogos';

const ROW = 'flex min-h-11 items-center gap-3 px-3.5 py-1.5';
const ROW_LABEL = 'shrink-0 text-copy text-fg';
/** a picker at a row's end: its value in the row's own type, its chevron on the row's right edge, a long name cut short */
const ROW_PICKER = '-me-2 [&>button]:text-ui [&_.truncate]:min-w-0 [&_.truncate]:shrink';

/** One line of a list: what it is at the left, its value or control at the end. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={ROW}>
      <span className={ROW_LABEL}>{label}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">{children}</span>
    </div>
  );
}

/** Before a value the bot has of its own instead of Settings › Global's: a circle that puts Global's back. */
function ResetToGlobal({ onReset }: { onReset: () => void }) {
  const t = useT();
  return <Button size="icon-xs" variant="ghost" icon={RotateCcw} aria-label={t('global.reset')} title={t('global.reset')} className="shrink-0 rounded-full text-muted" onClick={onReset} />;
}

/**
 * What the bot on screen has of its own where Settings › Global has a value too (`Bot.follows`; on a computer from
 * before Global, nothing), and a way to follow Global's again. A hook, so it runs before the panel's early return.
 */
function useOwnValues(bot: Bot | undefined): { model: boolean; mode: boolean; follow: (key: BotFollow) => void } | undefined {
  const global = useStore((s) => !!s.system?.globalDefaults);
  const t = useT();
  if (!bot) return undefined;
  const follows = global ? bot.follows : undefined;
  return {
    model: !!follows && !follows.includes('model'),
    mode: !!follows && !follows.includes('mode'),
    follow: (key) => void updateBot(bot, { follows: [...(follows ?? []), key] }, { errorTitle: t('bots.saveFailed') }),
  };
}

/**
 * The voice the bot reads its replies in: Settings › Voice's (Default), one of this computer's voice model's, or one
 * of a speech service's whose key the Vault holds.
 */
function BotVoiceRow({ bot, onSave }: { bot: Bot; onSave: (patch: Parameters<typeof updateBot>[1]) => void }) {
  const t = useT();
  const ttsModel = useStore((s) => s.settings?.voice.ttsModel ?? DEFAULT_VOICE_TTS_MODEL);
  const services: Record<CloudReader, ReturnType<typeof useCloudVoices>['voices']> = {
    elevenlabs: useCloudVoices('elevenlabs').voices, cartesia: useCloudVoices('cartesia').voices, deepgram: useCloudVoices('deepgram').voices,
  };
  const own = bot.voice || undefined;
  const groups: { with: ReadWith; label: string; voices: readonly { id: string; name: string }[] }[] = [
    { with: 'device' as const, label: thisMachineName(), voices: findVoiceModel(ttsModel)?.voices ?? [] },
    ...(Object.keys(services) as CloudReader[]).map((p) => ({ with: p, label: CLOUD_VOICE_NAMES[p], voices: services[p] ?? [] })),
  ].filter((g) => g.voices.length);
  const listed = !own || groups.some((g) => g.with === own.with && g.voices.some((x) => x.id === own.voice));
  const pick = (picked: string) => {
    const at = picked.indexOf(':');
    onSave({ voice: at < 0 ? '' : { with: picked.slice(0, at) as ReadWith, voice: picked.slice(at + 1) } });
  };
  const check = (on: boolean) => <Icon icon={Check} size={14} className={cn('shrink-0 text-fg', !on && 'invisible')} />;
  const shown = own && groups.find((g) => g.with === own.with)?.voices.find((x) => x.id === own.voice)?.name;
  const label = t('bots.panel.voice');
  const items: (MenuItem | 'separator')[] = [
    { label: t('bots.panel.voice.default'), current: !own, hint: check(!own), onSelect: () => { if (own) pick(''); } },
    ...(listed ? [] : [{ label: own!.voice, leading: <VoiceWithMark with={own!.with} />, current: true, hint: check(true), onSelect: () => {} }]),
    ...(groups.length ? ['separator' as const] : []),
    ...groups.map((g): MenuItem => ({
      label: g.label,
      leading: <VoiceWithMark with={g.with} />,
      onSelect: () => {},
      items: g.voices.map((x) => {
        const on = own?.with === g.with && own.voice === x.id;
        return { label: x.name, current: on, hint: check(on), onSelect: () => { if (!on) pick(`${g.with}:${x.id}`); } };
      }),
    })),
  ];
  return (
    <Row label={label}>
      {own ? <ResetToGlobal onReset={() => pick('')} /> : null}
      <Menu
        align="end"
        anchorClassName={ROW_PICKER}
        items={items}
        trigger={(p) => (
          <button {...p} type="button" aria-label={label} className={CHROME_TRIGGER}>
            {own ? <VoiceWithMark with={own.with} size={14} /> : null}
            <span className="min-w-0 truncate">{own ? (shown ?? own.voice) : t('bots.panel.voice.default')}</span>
            <Icon icon={ChevronDown} size={12} className="shrink-0 text-muted opacity-70" />
          </button>
        )}
      />
    </Row>
  );
}

/**
 * The bot's own agent, model and effort, for a bot with no chat on screen (its chats' picker is `ThreadModelPicker`).
 * Another agent has other models: the one picked there, else its own default (the default agent's default model), and
 * the same permission choice, which the bot keeps as that agent's own.
 */
function BotModel({ bot }: { bot: Bot }) {
  const t = useT();
  const defaultProviderId = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const defaultModelId = useStore((s) => s.settings?.defaultModelId ?? '');
  const defaultModeId = useStore((s) => s.settings?.defaultModeId ?? 'auto');
  const pick = (n: ModelPick) => {
    const patch: Parameters<typeof updateBot>[1] = {};
    if (n.providerId && n.providerId !== bot.providerId) {
      patch.providerId = n.providerId;
      patch.modelId = n.modelId ?? (n.providerId === defaultProviderId ? defaultModelId : '');
      patch.modeId = genericMode(bot.modeId ?? '') || defaultModeId;
    } else if (n.modelId !== undefined) patch.modelId = n.modelId;
    if (n.effort !== undefined) patch.effort = n.effort;
    if (n.fast !== undefined) patch.fast = n.fast;
    if (n.option) patch.modelOptions = withModelOption(bot.modelOptions, n.option.id, n.option.value);
    // a model comes with the options kept for it
    if (n.modelOptions) patch.modelOptions = n.modelOptions;
    if (Object.keys(patch).length) void updateBot(bot, patch, { errorTitle: t('bots.saveFailed') });
  };
  return (
    <ModelPicker
      context="bot"
      variant="chrome"
      side="bottom"
      align="end"
      className={ROW_PICKER}
      providerId={bot.providerId}
      modelId={bot.modelId ?? ''}
      effort={bot.effort}
      fast={bot.fast}
      fastAvailable={offersFastMode(bot.providerId)}
      modelOptions={bot.modelOptions ?? []}
      onChange={pick}
    />
  );
}

/** 1 to `max`, for a count picked from a list */
export const upTo = (max: number): number[] => Array.from({ length: max }, (_, i) => i + 1);

/** A count at a row's end, picked from 1 to `max` in the panel's own menu (the Voice row's trigger and checks). */
function CountPicker({ label, value, max, onPick }: { label: string; value: number; max: number; onPick: (n: number) => void }) {
  const check = (on: boolean) => <Icon icon={Check} size={14} className={cn('shrink-0 text-fg', !on && 'invisible')} />;
  return (
    <Menu
      align="end"
      anchorClassName={ROW_PICKER}
      items={upTo(max).map((n) => ({ label: String(n), current: n === value, hint: check(n === value), onSelect: () => { if (n !== value) onPick(n); } }))}
      trigger={(p) => (
        <button {...p} type="button" aria-label={label} className={CHROME_TRIGGER}>
          <span className="min-w-0 truncate tabular-nums">{value}</span>
          <Icon icon={ChevronDown} size={12} className="shrink-0 text-muted opacity-70" />
        </button>
      )}
    />
  );
}

/**
 * The bot's side threads (`Bot.threads`, a card of its own under the rest; only on a computer that has them): on or
 * off, which agents they may run on, the model they take when the bot names none (the bot's own while nothing is
 * picked), how many run at once and how deep they go. Absent: on, with the computer's caps.
 */
export function ThreadsCard({ bot }: { bot: Bot }) {
  const t = useT();
  const caps = useStore((s) => s.settings?.threads);
  const own = bot.threads;
  const on = own?.on ?? true;
  const save = (patch: Partial<BotThreads>) => void updateBot(bot, { threads: { on, agents: own?.agents ?? 'any', ...own, ...patch } }, { errorTitle: t('bots.saveFailed') });
  const model = own?.model;
  const providerId = model?.providerId ?? bot.providerId;
  const pick = (n: ModelPick) => {
    const agent = n.providerId ?? providerId;
    const moved = agent !== providerId;
    save({ model: { providerId: agent, modelId: n.modelId ?? (moved ? '' : model?.modelId ?? bot.modelId ?? ''), effort: n.effort ?? (moved ? '' : model?.effort ?? '') } });
  };
  const atOnceMax = Math.min(SIDE_THREAD_MAX.atOnce, caps?.atOnce ?? SIDE_THREAD_MAX.atOnce);
  const depthMax = Math.min(SIDE_THREAD_MAX.depth, caps?.depth ?? SIDE_THREAD_MAX.depth);
  const atOnce = Math.min(own?.atOnce ?? caps?.atOnce ?? SIDE_THREAD_DEFAULTS.atOnce, atOnceMax);
  const depth = Math.min(own?.depth ?? caps?.depth ?? SIDE_THREAD_DEFAULTS.depth, depthMax);
  return (
    <SettingsCard className="@container shrink-0">
      <Row label={t('bots.threads.on')}>
        <Switch checked={on} onChange={(v) => save({ on: v })} label={t('bots.threads.on')} />
      </Row>
      {on ? (
        <>
          <Row label={t('bots.threads.agents')}>
            <SettingsSegmented
              label={t('bots.threads.agents')}
              value={own?.agents ?? 'any'}
              onChange={(agents) => save({ agents })}
              options={[{ value: 'any', label: t('bots.threads.any') }, { value: 'own', label: t('bots.threads.own') }]}
            />
          </Row>
          <Row label={t('bots.panel.model')}>
            <ModelPicker
              context="bot"
              variant="chrome"
              side="bottom"
              align="end"
              className={ROW_PICKER}
              allowAgentSwitch={(own?.agents ?? 'any') === 'any'}
              providerId={providerId}
              modelId={model?.modelId ?? ''}
              effort={model?.effort ?? ''}
              unset={{ label: t('bots.threads.sameAsBot'), on: !model, onReset: () => save({ model: undefined }) }}
              onChange={pick}
            />
          </Row>
          <Row label={t('bots.threads.atOnce')}>
            <CountPicker label={t('bots.threads.atOnce')} value={atOnce} max={atOnceMax} onPick={(n) => save({ atOnce: n })} />
          </Row>
          <Row label={t('bots.threads.depth')}>
            <CountPicker label={t('bots.threads.depth')} value={depth} max={depthMax} onPick={(n) => save({ depth: n })} />
          </Row>
        </>
      ) : null}
    </SettingsCard>
  );
}

/**
 * A team's cloud computer (§6.11): whose logins the bot uses. On "each person uses their own" it is the person whose
 * device made it, and an admin can hand it to someone else; on "shared" every bot uses the team's.
 */
function LoginsRow({ bot }: { bot: Bot }) {
  const t = useT();
  const cloud = useStore((s) => s.system?.cloud);
  const teamId = useCloudLink((s) => (s.computer === 'cloud' ? s.team : undefined));
  const admin = useCloud((s) => !!s.view?.teams?.find((t) => t.team.id === teamId)?.team.canManage);
  if (!cloud?.logins) return null;
  const members = cloud.members ?? [];
  const value = bot.memberId ?? '';
  const owner = value ? { email: members.find((m) => m.id === value)?.email ?? value } : undefined;
  const canPick = admin && cloud.logins === 'own' && members.length > 0;
  return (
    <Row label={t('bots.panel.logins')}>
      {canPick ? (
        <Select fit value={value} onChange={(e) => void updateBot(bot, { memberId: e.target.value }, { errorTitle: t('bots.saveFailed') })} aria-label={t('bots.panel.whoseLogins')}>
          <option value="">{t('bots.panel.noOne')}</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.email}</option>)}
        </Select>
      ) : <span className="min-w-0 truncate text-ui text-muted">{botLoginsText(cloud.logins, owner)}</span>}
    </Row>
  );
}

/**
 * The password manager vaults this bot may use (Settings › Vault connects them): a menu of every connected one's
 * vaults, each picked or not with a click. Shown once one is connected.
 */
function VaultsRow({ bot }: { bot: Bot }) {
  const t = useT();
  const [managers] = usePasswordManagers();
  const vaults = (managers ?? []).filter((m) => m.connected).flatMap((m) => m.vaults.map((v) => ({ ...v, manager: m.id })));
  if (!vaults.length) return null;
  const picked = bot.passwordVaults ?? [];
  const names = vaults.filter((v) => picked.includes(v.ref)).map((v) => v.name);
  const toggle = (ref: string) => void updateBot(bot, { passwordVaults: picked.includes(ref) ? picked.filter((r) => r !== ref) : [...picked, ref] }, { errorTitle: t('bots.saveFailed') });
  return (
    <Row label={t('bots.panel.vaults')}>
      <Menu
        align="end"
        anchorClassName={cn(ROW_PICKER, 'min-w-0')}
        trigger={(p) => (
          // the same trigger as the Model and Permissions rows' pickers
          <button type="button" {...p} className={CHROME_TRIGGER}>
            <span className="min-w-0 truncate">{names.join(', ') || t('bots.panel.vaults.none')}</span>
            <Icon icon={ChevronDown} size={12} className="shrink-0 text-muted opacity-70" />
          </button>
        )}
        items={vaults.map((v) => ({
          label: v.name,
          leading: <PasswordManagerMark id={v.manager} size={16} tile={false} />,
          hint: picked.includes(v.ref) ? <Icon icon={Check} size={14} /> : null,
          current: picked.includes(v.ref),
          onSelect: () => toggle(v.ref),
        }))}
      />
    </Row>
  );
}

/**
 * How the bot should work, in its own words: the view behind Details' Instructions row. The code view's card fills the
 * tab under a way back; edits save by themselves a moment after typing stops (`useAutoSave`; ⌘S and going back save
 * now), so there is no Save button.
 */
function Instructions({ bot, onBack }: { bot: Bot; onBack: () => void }) {
  const t = useT();
  const saved = bot.instructions ?? '';
  const [draft, setDraft] = useState(saved);
  const { queue, flush, busy } = useAutoSave(900);
  // the bot changed them itself (update_bot), or another device did: take it unless an edit is on its way
  const editing = useRef(false);
  editing.current = busy || draft !== saved;
  useEffect(() => { if (!editing.current) setDraft(saved); }, [saved]);
  const edit = (value: string) => {
    setDraft(value);
    // shown at once; a refusal is toasted and put back by updateBot itself
    queue(() => updateBot(bot, { instructions: value }, { errorTitle: t('bots.instructions.saveFailed') }));
  };
  return (
    <div className="flex h-full flex-col px-3.5 pt-1 pb-24">
      <div className="mb-2 flex h-8 shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => { flush(); onBack(); }}
          className="ab-pill squircle -ms-1.5 inline-flex h-8 items-center gap-1 rounded-control-sm pe-3 ps-1.5 text-copy text-fg outline-none hover:bg-fg/5 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
        >
          <Icon icon={ChevronLeft} size={15} className="shrink-0 text-muted" />
          {t('bots.instructions')}
        </button>
        <span className="flex-1" />
        {busy ? <span role="status" className="text-note text-muted">{t('bots.instructions.saving')}</span> : null}
      </div>
      <MarkdownEditor
        value={draft}
        onChange={edit}
        label={t('bots.instructions')}
        ariaLabel={t('bots.instructions.of', { name: bot.name })}
        accent={bot.color}
        lineNumbers={false}
        spellCheck
        placeholder={t('bots.instructions.placeholder')}
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) { e.preventDefault(); flush(); } }}
        className="min-h-0 flex-1"
      />
    </div>
  );
}

export function BotPanel() {
  const t = useT();
  const bot = useStore(selectSelectedBot);
  const thread = useStore(selectSelectedThread);
  const accessMissing = useComputerAccessMissing();
  /** the bot whose instructions are open (the row's right arrow) */
  const [instructionsFor, setInstructionsFor] = useState<string | null>(null);
  /** the bot whose backup models are open */
  const [backupsFor, setBackupsFor] = useState<string | null>(null);
  const backupModels = useStore((s) => !!s.system?.backupModels);
  const sideThreads = useStore((s) => s.sideThreads);
  const defaultBackups = useStore((s) => s.settings?.defaultBackups?.length ?? 0);
  const own = useOwnValues(bot);
  if (!bot) return <EmptyState title={t('bots.panel.none')} body={t('bots.panel.none.body')} />;
  // the chat on screen, when it is this bot's
  const chat = thread?.botId === bot.id ? thread : undefined;
  const ctx = chat?.context;
  const pct = ctx ? Math.round(Math.min(1, ctx.used / ctx.size) * 100) : 0;
  const save = (patch: Parameters<typeof updateBot>[1]) => void updateBot(bot, patch, { errorTitle: t('bots.saveFailed') });
  // the Instructions row's own view (keyed by the bot, so another bot on screen starts on the list with its own text)
  if (instructionsFor === bot.id) return <Instructions key={bot.id} bot={bot} onBack={() => setInstructionsFor(null)} />;
  if (backupModels && backupsFor === bot.id) return <BackupModels key={bot.id} bot={bot} onBack={() => setBackupsFor(null)} />;

  return (
    // room under the last row for the support bubble in the window's corner
    <div className="flex h-full flex-col gap-3 overflow-y-auto px-3.5 pt-1 pb-24">
      {/* a container: the model's row drops its effort and context size where the panel is narrow (ModelPicker).
          shrink-0 on every card: a card clips its content, so in a short window it would shrink instead of the tab scrolling */}
      <SettingsCard className="@container shrink-0">
        <Row label={t('bots.panel.model')}>
          {own?.model ? <ResetToGlobal onReset={() => own.follow('model')} /> : null}
          {chat
            // the chat's at once, and the bot's own from then on
            ? <ThreadModelPicker thread={chat} side="bottom" align="end" className={ROW_PICKER} onModel={(modelId) => save({ modelId })} />
            : <BotModel bot={bot} />}
        </Row>
        {chat ? (
          chat.modes.length > 1 ? (
            <Row label={t('bots.panel.permissions')}>
              {own?.mode ? <ResetToGlobal onReset={() => own.follow('mode')} /> : null}
              <ModePicker thread={chat} side="bottom" align="end" className={ROW_PICKER} onMode={(modeId) => save({ modeId })} />
            </Row>
          ) : null
        ) : (
          <Row label={t('bots.panel.permissions')}>
            {own?.mode ? <ResetToGlobal onReset={() => own.follow('mode')} /> : null}
            <PermissionPicker variant="chrome" side="bottom" align="end" className={ROW_PICKER} providerId={bot.providerId} value={bot.modeId ?? ''} onChange={(modeId) => save({ modeId })} />
          </Row>
        )}
        {COMPUTER_USE ? (
          <Row label={t('bots.panel.computerUse')}>
            <Switch checked={bot.computerUse} onChange={(v) => save({ computerUse: v })} label={t('bots.panel.computerUse')} />
          </Row>
        ) : null}
        {/* macOS hasn't let AppuBot see and control the screen yet: a row like the others, its value the way to allow it */}
        {COMPUTER_USE && bot.computerUse && accessMissing ? (
          <Row label={t('bots.panel.macAccess')}>
            <button
              type="button"
              onClick={() => ui.openSettings('permissions', settingAnchorId(PERMISSIONS_TITLE))}
              aria-label={t('bots.panel.macAccess.aria')}
              className="ab-pill squircle -me-2 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control-sm px-2 text-ui text-warning outline-none hover:bg-fg/5 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
            >
              <Icon icon={AlertCircle} size={14} className="shrink-0" />
              {t('bots.panel.allow')}
              <Icon icon={ChevronRight} size={13} className="shrink-0 opacity-70" />
            </button>
          </Row>
        ) : null}
        {/* a chief may message every bot at once and leads the groups it is in */}
        <Row label={t('bots.panel.chief')}>
          <Switch checked={!!bot.chief} onChange={(v) => save({ chief: v })} label={t('bots.panel.chief.aria')} />
        </Row>
        <LoginsRow bot={bot} />
        <BotVoiceRow bot={bot} onSave={save} />
        <VaultsRow bot={bot} />
        <button
          type="button"
          onClick={() => ui.openApps('connected')}
          className={cn(ROW, 'w-full text-start outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04]')}
        >
          <span className={ROW_LABEL}>{t('bots.panel.apps')}</span>
          <span className="flex-1" />
          <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted" />
        </button>
        <button
          type="button"
          onClick={() => setInstructionsFor(bot.id)}
          className={cn(ROW, 'w-full text-start outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04]')}
        >
          <span className={ROW_LABEL}>{t('bots.instructions')}</span>
          <span className="min-w-0 flex-1 truncate text-end text-ui text-muted">{bot.instructions?.trim() ? '' : t('bots.instructions.none')}</span>
          <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted" />
        </button>
        {/* a computer from before backup models keeps none */}
        {backupModels ? (
          <button
            type="button"
            onClick={() => setBackupsFor(bot.id)}
            className={cn(ROW, 'w-full text-start outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04]')}
          >
            <span className={ROW_LABEL}>{t('bots.panel.backups')}</span>
            <span className="min-w-0 flex-1 truncate text-end text-ui tabular-nums text-muted">{bot.backups?.length ? bot.backups.length : defaultBackups ? t('bots.panel.backups.default', { count: defaultBackups }) : t('bots.panel.backups.none')}</span>
            <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted" />
          </button>
        ) : null}
        {ctx ? (
          <Row label={t('bots.panel.context')}>
            <span className="text-ui tabular-nums text-muted">{t('bots.panel.contextFull', { percent: pct })}</span>
            <span className="-me-1.5 inline-flex"><ContextRing thread={chat} bot={bot} /></span>
          </Row>
        ) : null}
      </SettingsCard>
      {/* a computer without side threads (or from before them) keeps none */}
      {sideThreads ? <ThreadsCard bot={bot} /> : null}
    </div>
  );
}
