/**
 * The side panel's Configuration page: everything a bot is set up with, changed here (there is no editor dialog; the
 * avatar, name and job are in the panel's top, features/bots/BotHero.tsx). One
 * card of one-line rows, the name at the left and its value or control at the end: the model with its effort, the
 * permission mode, computer use (and the way to allow it on a Mac that hasn't), chief, whose logins it uses on a team's
 * computer, the voice it reads replies in, its apps, its backup models (a page of their own: BackupModels.tsx), how full
 * the chat's context is, and its instructions (a page too: their editor, which saves by itself). A model or mode picked here is the chat's at once and becomes the bot's
 * own, so its next threads start on it.
 */
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { CLOUD_VOICE_NAMES, DEFAULT_VOICE_TTS_MODEL, LEVEL_MODE_ID, findVoiceModel, offersFastMode, withModelOption, type BackupModel, type Bot, type BotFollow, type CloudReader, type ReadWith } from '@appubot/protocol';
import { asksFirst, botLoginsText, canShare, type BotVisibility } from '@appubot/chat-core';
import { AlertCircle, Check, ChevronDown, ChevronRight } from '../../components/ui/icons';
import { EmptyState, Icon, MarkdownEditor, Menu, ROW_DIVIDERS, Select, SettingsSegmented, Switch, cn, type MenuItem } from '../../components/ui';
import { PanelPage } from '../../components/layout/PanelPage';
import { PageFoot, PanelCard, PanelScroll } from '../../components/layout/PanelRows';
import { updateBot } from '../../lib/actions';
import { useAutoSave } from '../../lib/hooks';
import { COMPUTER_USE } from '../../lib/platform';
import { getState, selectSelectedBot, selectSelectedThread, ui, useStore } from '../../lib/store';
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
import { connectionRole } from '../../lib/gateway';
import { useCloudVoices } from '../voice/cloudVoices';
import { VoiceWithMark } from '../voice/voiceServiceLogos';
import { usePasswordManagers } from '../vault/PasswordManagers';
import { PasswordManagerMark } from '../settings/brandLogos';
import { openMarketApps } from '../marketplace/marketplaceStore';

/** no default backups (a stable empty list for the store's selector) */
const NO_BACKUPS: readonly BackupModel[] = [];
const ROW = 'flex min-h-12 items-center gap-3 ps-4 pe-3.5 py-1.5';
const ROW_LABEL = 'shrink-0 text-copy text-fg';
/** a picker at a row's end: its value in the row's own type, its chevron on the row's right edge, a long name cut short */
export const ROW_PICKER = '-me-2 [&>button]:text-ui [&_.truncate]:min-w-0 [&_.truncate]:shrink';

/** One line of a list: what it is at the left, its value or control at the end. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={ROW}>
      <span className={ROW_LABEL}>{label}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">{children}</span>
    </div>
  );
}

/**
 * The Model and Permissions pickers' last item, "Default": Settings › Global's model and level, checked while the bot
 * follows them (`Bot.follows`), and picking it makes the bot follow Global's again. None on a computer from before
 * Global. A hook, so it runs before the panel's early return.
 */
function useDefaults(bot: Bot | undefined) {
  const global = useStore((s) => !!s.system?.globalDefaults);
  const settings = useStore((s) => s.settings);
  const t = useT();
  if (!bot || !global || !bot.follows || !settings) return undefined;
  const follows = bot.follows;
  const follow = (key: BotFollow) => void updateBot(bot, { follows: [...follows, key] }, { errorTitle: t('bots.saveFailed') });
  return {
    model: { on: follows.includes('model'), providerId: settings.defaultProviderId, modelId: settings.defaultModelId, effort: settings.defaultEffort, onPick: () => follow('model') },
    mode: { on: follows.includes('mode'), modeId: settings.defaultModeId, onPick: () => follow('mode') },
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
function BotModel({ bot, toDefault }: { bot: Bot; toDefault?: ComponentProps<typeof ModelPicker>['toDefault'] }) {
  const t = useT();
  const defaultProviderId = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const defaultModelId = useStore((s) => s.settings?.defaultModelId ?? '');
  const defaultModeId = useStore((s) => s.settings?.defaultModeId ?? LEVEL_MODE_ID.ask);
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
      toDefault={toDefault}
    />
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

/** A team's cloud computer: the bot's owner keeps it Personal or shares it with the team (it still uses the owner's logins). */
function VisibilityRow({ bot, onSave }: { bot: Bot; onSave: (patch: { shared: boolean }) => void }) {
  const t = useT();
  const mine = useStore((s) => canShare(bot, s.system, s.person, connectionRole()));
  if (!mine) return null;
  return (
    <Row label={t('shared.bots.visibility')}>
      <SettingsSegmented<BotVisibility>
        label={t('shared.bots.visibility')}
        value={bot.shared ? 'shared' : 'personal'}
        onChange={(v) => onSave({ shared: v === 'shared' })}
        options={[{ value: 'personal', label: t('shared.bots.visibility.personal') }, { value: 'shared', label: t('shared.bots.visibility.shared') }]}
      />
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
 * How the bot should work, in its own words: the page behind the Instructions row, the text alone in a card. Edits save
 * by themselves a moment after typing stops (`useAutoSave`; ⌘S and going back save now), so there is no Save button.
 */
function Instructions({ bot }: { bot: Bot }) {
  const t = useT();
  const saved = bot.instructions ?? '';
  const [draft, setDraft] = useState(saved);
  const { queue, flush, busy } = useAutoSave(900);
  // the bot changed them itself (update_bot), or another device did: take it unless an edit is on its way
  const editing = useRef(false);
  editing.current = busy || draft !== saved;
  const typed = useRef(draft);
  typed.current = draft;
  useEffect(() => { if (!editing.current) setDraft(saved); }, [saved]);
  const edit = (value: string) => {
    setDraft(value);
    // shown at once; a refusal is toasted and put back by updateBot itself, and the editor shows what is saved again
    // (unless more was typed meanwhile)
    queue(async () => {
      const done = await updateBot(bot, { instructions: value }, { errorTitle: t('bots.instructions.saveFailed') });
      if (!done && typed.current === value) setDraft(getState().bots.find((b) => b.id === bot.id)?.instructions ?? '');
    });
  };
  return (
    <div className="flex flex-col px-4 pt-1">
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
        className="panel-text panel-words min-h-0 flex-1"
      />
      <PageFoot>{busy ? <span role="status">{t('bots.instructions.saving')}</span> : null}</PageFoot>
    </div>
  );
}

export function BotPanel() {
  const t = useT();
  const bot = useStore(selectSelectedBot);
  const thread = useStore(selectSelectedThread);
  const accessMissing = useComputerAccessMissing();
  // Settings › Computer use › Allow: off, no bot uses the computer whatever its own switch says
  const computerAllowed = useStore((s) => s.settings?.computer?.enabled !== false);
  /** the bot whose instructions are open (the row's right arrow) */
  const [instructionsFor, setInstructionsFor] = useState<string | null>(null);
  /** the bot whose backup models are open */
  const [backupsFor, setBackupsFor] = useState<string | null>(null);
  const backupModels = useStore((s) => !!s.system?.backupModels);
  const defaultList = useStore((s) => s.settings?.defaultBackups ?? NO_BACKUPS);
  const defaultBackups = defaultList.length;
  const holds = useStore((s) => !!s.system?.heldMessages);
  const defaults = useDefaults(bot);
  if (!bot) return <EmptyState title={t('bots.panel.none')} body={t('bots.panel.none.body')} />;
  // the chat on screen, when it is this bot's
  const chat = thread?.botId === bot.id ? thread : undefined;
  const ctx = chat?.context;
  const pct = ctx ? Math.round(Math.min(1, ctx.used / ctx.size) * 100) : 0;
  const save = (patch: Parameters<typeof updateBot>[1]) => void updateBot(bot, patch, { errorTitle: t('bots.saveFailed') });

  const instructions = bot.instructions?.trim() ?? '';

  return (
    <PanelScroll>
      {/* a container: the model's row drops its effort and context size where the panel is narrow (ModelPicker) */}
      <PanelCard className={cn('@container', ROW_DIVIDERS)}>
        <Row label={t('bots.panel.model')}>
          {chat
            // the chat's at once, and the bot's own from then on
            ? <ThreadModelPicker thread={chat} side="bottom" align="end" className={ROW_PICKER} onModel={(modelId) => save({ modelId })} toDefault={defaults?.model} />
            : <BotModel bot={bot} toDefault={defaults?.model} />}
        </Row>
        {chat ? (
          chat.modes.length > 1 ? (
            <Row label={t('bots.panel.permissions')}>
              <ModePicker thread={chat} side="bottom" align="end" className={ROW_PICKER} onMode={(modeId) => save({ modeId })} toDefault={defaults?.mode} />
            </Row>
          ) : null
        ) : (
          <Row label={t('bots.panel.permissions')}>
            <PermissionPicker variant="chrome" side="bottom" align="end" className={ROW_PICKER} providerId={bot.providerId} value={bot.modeId ?? ''} onChange={(modeId) => save({ modeId })} toDefault={defaults?.mode} />
          </Row>
        )}
        {COMPUTER_USE ? (
          <Row label={t('bots.panel.computerUse')}>
            {computerAllowed ? (
              <Switch checked={bot.computerUse} onChange={(v) => save({ computerUse: v })} label={t('bots.panel.computerUse')} />
            ) : (
              // turned off for every bot in Settings: the bot's own switch would do nothing, so the row says where it is off
              <button
                type="button"
                onClick={() => ui.openSettings('computer')}
                className="ab-pill squircle -me-2 inline-flex h-control-sm shrink-0 items-center gap-1.5 rounded-control-sm px-2 text-ui text-muted outline-none hover:bg-fg/5"
              >
                {t('bots.panel.computerUse.off')}
                <Icon icon={ChevronRight} size={13} className="shrink-0 opacity-70" />
              </button>
            )}
          </Row>
        ) : null}
        {/* macOS hasn't let AppuBot see and control the screen yet: a row like the others, its value the way to allow it */}
        {COMPUTER_USE && computerAllowed && bot.computerUse && accessMissing ? (
          <Row label={t('bots.panel.macAccess')}>
            <button
              type="button"
              onClick={() => ui.openSettings('permissions', settingAnchorId(PERMISSIONS_TITLE))}
              aria-label={t('bots.panel.macAccess.aria')}
              className="ab-pill squircle -me-2 inline-flex h-control-sm shrink-0 items-center gap-1.5 rounded-control-sm px-2 text-ui text-warning outline-none hover:bg-fg/5"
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
        <VisibilityRow bot={bot} onSave={save} />
        <BotVoiceRow bot={bot} onSave={save} />
        <VaultsRow bot={bot} />
        <button
          type="button"
          onClick={() => openMarketApps({ view: 'connected' })}
          className={cn(ROW, 'w-full text-start outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04]')}
        >
          <span className={ROW_LABEL}>{t('bots.panel.apps')}</span>
          <span className="flex-1" />
          <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted" />
        </button>
        {/* a computer from before backup models keeps none */}
        {backupModels ? (
          <button
            type="button"
            onClick={(e) => { e.currentTarget.focus(); setBackupsFor(bot.id); }}
            className={cn(ROW, 'w-full text-start outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04]')}
          >
            <span className={ROW_LABEL}>{t('bots.panel.backups')}</span>
            <span className="min-w-0 flex-1 truncate text-end text-ui tabular-nums text-muted">
              {holds ? `${asksFirst(bot, bot.backups?.length ? bot.backups : defaultList) ? t('bots.backups.askFirst') : t('bots.backups.automatic')} · ` : ''}
              {bot.backups?.length ? bot.backups.length : defaultBackups ? t('bots.panel.backups.default', { count: defaultBackups }) : t('bots.panel.backups.none')}
            </span>
            <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted" />
          </button>
        ) : null}
        {ctx ? (
          <Row label={t('bots.panel.context')}>
            <span className="text-ui tabular-nums text-muted">{t('bots.panel.contextFull', { percent: pct })}</span>
            <span className="-me-1.5 inline-flex"><ContextRing thread={chat} bot={bot} /></span>
          </Row>
        ) : null}
        <button
          type="button"
          onClick={(e) => { e.currentTarget.focus(); setInstructionsFor(bot.id); }}
          className={cn(ROW, 'w-full text-start outline-none hover:bg-fg/[.04] focus-visible:bg-fg/[.04]')}
        >
          <span className={ROW_LABEL}>{t('bots.instructions')}</span>
          <span dir="auto" className="min-w-0 flex-1 truncate text-end text-ui text-muted">{instructions ? instructions.split('\n')[0] : t('bots.instructions.none')}</span>
          <Icon icon={ChevronRight} size={15} className="shrink-0 text-muted" />
        </button>
      </PanelCard>
      <PanelPage open={instructionsFor === bot.id} title={t('bots.instructions')} onBack={() => setInstructionsFor(null)}>
        <Instructions key={bot.id} bot={bot} />
      </PanelPage>
      {backupModels ? (
        <PanelPage open={backupsFor === bot.id} title={t('bots.panel.backups')} onBack={() => setBackupsFor(null)}>
          <BackupModels key={bot.id} bot={bot} />
        </PanelPage>
      ) : null}
    </PanelScroll>
  );
}
