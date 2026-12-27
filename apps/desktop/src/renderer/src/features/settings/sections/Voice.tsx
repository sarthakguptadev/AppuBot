// Settings › Voice, for people. One card holds what a person picks: the voice replies are read in (with a sample), how
// calls talk (Automatic, a live call through Codex, or on this device; a live call's voice where one can be had) and
// Telegram voice replies. A call's state shows only while it is in the way of what was picked: why a live call can't
// be had, or the download this device still needs. Under the card, folded, Advanced: who hears you and who reads
// replies (this computer or a speech service with your own key, typed in here, kept in the Vault), the model this
// computer uses for each (picked from "All speech models" / "All voice models", which downloads it; its credit under
// it) with the language it expects where it takes one, and what's downloaded, each file with its size and Remove.
import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  ASR_LEADERBOARD, CLOUD_HEARERS, CLOUD_READERS, CLOUD_VOICE_NAMES, callWithOf, findVoiceModel, isCloudHearer, isCloudReader, voiceFor,
  type CloudReader, type CloudVoiceProvider, type HearWith, type LiveCallStatus, type ReadWith, type Settings, type VoiceModelId, type VoiceModelStatus, type VoiceStatus,
} from '@appubot/protocol';
import { intlLocale, languageChoices, othersLabel, pickVoiceModel, pickedModel, shownLanguage, voiceModelFacts, voiceModelRows, voiceModelSize, type VoiceKind, type VoiceModelRow } from '@appubot/chat-core';
import { Badge, Button, Icon, Input, Menu, SETTINGS_ROW_BUTTON, Select, Spinner, Switch, cn, type MenuItem } from '../../../components/ui';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Download, Play, Square } from '../../../components/ui/icons';
import { call } from '../../../lib/actions';
import { errorMessage, rpc } from '../../../lib/gateway';
import { native } from '../../../lib/native';
import { machineParams, t, thisMachineName, useT } from '../../../lib/i18n';
import { Trans } from '../../../lib/Trans';
import { pushToast, selectSelectedBot, setState, useStore } from '../../../lib/store';
import { neededModels, percent, readiness } from '../../voice/models';
import { readingLanguage, speaker, useReading } from '../../voice/speech';
import { removeCloudKey, saveCloudKey, useCloudKeys, useCloudVoices } from '../../voice/cloudVoices';
import { VoiceWithMark } from '../../voice/voiceServiceLogos';
import { FIELD_TRIGGER } from '../../providers/ModelPicker';
import { ALL_SPEECH_MODELS_TITLE, ALL_VOICE_MODELS_TITLE, HEAR_WITH_TITLE, CALLS_TITLE, LIVE_CALL_TITLE, ON_DEVICE_TITLE, READ_WITH_TITLE, LIVE_VOICE_TITLE, SPEECH_MODEL_TITLE, SPEECH_VOICE_TITLE, TELEGRAM_VOICE_TITLE, VOICE_MODEL_TITLE, VOICE_STORAGE_TITLE, WHICH_LANGUAGE_TITLE, settingAnchorId } from '../nav';
import { callNeeds, storedLabel, storedModels } from '../voiceChoices';
import {
  SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SectionLoading, SettingRow, SettingsCard, SettingsEmptyState,
  SettingsGroup, SettingsSegmented, updateSettings, useSolo,
} from './shared';

type VoiceSettings = Settings['voice'];

const PREVIEW = 'preview';

function updateVoice(current: VoiceSettings, patch: Partial<VoiceSettings>): void {
  void updateSettings({ voice: { ...current, ...patch } });
}

/** a voice's name as Codex lists it, for people: `marin` → Marin */
const voiceName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

/** the person's own models voice mode needs here, and how far they are */
function onDeviceState(status: VoiceStatus, v: VoiceSettings) {
  const models = neededModels(status, { voice: v });
  const ready = readiness(status, { voice: v });
  return { models, ready, bytes: models.reduce((n, m) => n + m.bytes, 0), missing: models.filter((m) => m.phase === 'missing' || m.phase === 'error') };
}

type LiveCalls = LiveCallStatus | null | 'none';

/**
 * Whether live calls can be had here: asked as the page opens, and again by "Check again". `none`: this computer has
 * no live calls, or it is not one that hears (`on` false).
 */
function useLiveCalls(on: boolean): { live: LiveCalls; looking: boolean; check: () => void } {
  const [live, setLive] = useState<LiveCalls>(null);
  const [looking, setLooking] = useState(false);
  const look = (refresh: boolean) => {
    setLooking(true);
    void rpc('liveCall.status', { refresh }).then(setLive, () => setLive('none')).finally(() => setLooking(false));
  };
  useEffect(() => { if (on) look(false); }, [on]);
  return { live: on ? live : 'none', looking, check: () => look(true) };
}

/**
 * How voice mode talks: Automatic (a live call where one can be had, else this computer), Live call, or On this
 * device; and, where live calls can be had, their voice. A call's state shows only while it is in the way of the
 * choice (`callNeeds`): why a live call can't be had, with Check again, and what this computer still has to download.
 * Shown where the computer has live calls.
 */
function CallRows({ v, here, live, looking, onCheck }: {
  v: VoiceSettings; here: ReturnType<typeof onDeviceState>; live: LiveCalls; looking: boolean; onCheck: () => void;
}) {
  const t = useT();
  if (live === 'none') return null;
  const choice = callWithOf(v);
  const needs = callNeeds(choice, live, here.ready.state === 'ready');
  const downloading = here.ready.state === 'downloading' ? here.ready.progress : null;
  const failed = here.models.find((m) => m.phase === 'error');
  return (
    <>
      <SettingRow title={CALLS_TITLE}>
        <SettingsSegmented
          label={CALLS_TITLE}
          options={[
            { value: 'auto' as const, label: t('prefs.voice.call.auto') },
            { value: 'live' as const, label: LIVE_CALL_TITLE },
            { value: 'device' as const, label: ON_DEVICE_TITLE },
          ]}
          value={choice}
          onChange={(callWith) => updateVoice(v, { callWith, live: callWith !== 'device' })}
        />
      </SettingRow>
      {needs.live && live ? (
        <SettingRow title={LIVE_CALL_TITLE} description={live.reason ? <span className="text-warning">{live.reason}</span> : undefined}>
          <Button size="sm" variant="secondary" disabled={looking} onClick={onCheck}>{t('prefs.voice.live.checkAgain')}</Button>
        </SettingRow>
      ) : null}
      {choice !== 'device' && live?.available && live.voices.length ? (
        <SettingRow title={LIVE_VOICE_TITLE}>
          <Select aria-label={LIVE_VOICE_TITLE} fit value={v.liveVoice ?? ''} onChange={(e) => updateVoice(v, { liveVoice: e.target.value })}>
            <option value="">{t('prefs.voice.liveVoice.default')}</option>
            {live.voices.map((id) => <option key={id} value={id}>{voiceName(id)}</option>)}
          </Select>
        </SettingRow>
      ) : null}
      {needs.device ? (
        <SettingRow
          title={ON_DEVICE_TITLE}
          description={downloading !== null ? <DownloadProgress progress={downloading} models={here.models} />
            : failed ? <DownloadLine m={failed} />
              : t('prefs.voice.onDevice.about')}
        >
          {downloading !== null ? <span className="text-ui text-muted tabular-nums">{percent(downloading)}</span>
            : here.missing.length && !failed ? (
              <Button size="sm" variant="secondary" icon={Download} onClick={() => { for (const m of here.missing) void download(m.id); }}>
                {t('prefs.voice.onDevice.download', { size: voiceModelSize(here.missing.reduce((n, m) => n + m.bytes, 0)) })}
              </Button>
            ) : null}
        </SettingRow>
      ) : null}
    </>
  );
}

/** the on-device models' download together: one bar and Cancel */
function DownloadProgress({ progress, models }: { progress: number; models: VoiceModelStatus[] }) {
  const t = useT();
  const cancel = () => { for (const m of models) if (m.phase === 'downloading') void act('voice.models.cancel', m.id, t('prefs.voice.cancelFailed')); };
  return (
    <span className="mt-1.5 flex items-center gap-2 text-note">
      <span className="h-1 w-full max-w-40 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label={t('prefs.voice.downloadAria')} aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
        <span className="block h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: percent(progress) }} />
      </span>
      <button type="button" className="shrink-0 text-muted underline-offset-2 hover:text-fg hover:underline" onClick={cancel}>{t('common.cancel')}</button>
    </span>
  );
}

async function act(method: 'voice.models.download' | 'voice.models.cancel' | 'voice.models.remove', id: VoiceModelId, errorTitle: string): Promise<void> {
  const st = await call(method, { id }, { errorTitle });
  if (st) setState({ voice: st });
}

const download = (id: VoiceModelId) => act('voice.models.download', id, t('prefs.voice.downloadFailed'));

function languageName(code: string): string {
  try { return new Intl.DisplayNames([intlLocale() ?? (navigator.language || 'en')], { type: 'language' }).of(code) ?? code; } catch { return code; }
}

/** a model's download under its row: progress + Cancel, the error + Retry, or what it still needs */
function DownloadLine({ m }: { m: VoiceModelStatus | undefined }) {
  const t = useT();
  if (!m || m.phase === 'ready') return null;
  const line = 'mt-1.5 flex items-center gap-2 text-note';
  if (m.phase === 'downloading') {
    const p = m.progress ?? 0;
    return (
      <span className={line}>
        <span className="shrink-0 text-muted tabular-nums">{t('prefs.voice.downloading', { percent: percent(p) })}</span>
        <span className="h-1 w-full max-w-40 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label={t('prefs.voice.downloadAria')} aria-valuenow={Math.round(p * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className="block h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: percent(p) }} />
        </span>
        <button type="button" className="shrink-0 text-muted underline-offset-2 hover:text-fg hover:underline" onClick={() => void act('voice.models.cancel', m.id, t('prefs.voice.cancelFailed'))}>{t('common.cancel')}</button>
      </span>
    );
  }
  if (m.phase === 'error') {
    return (
      <span className={line}>
        <span className="min-w-0 text-danger">{m.message ?? t('prefs.voice.failed')}</span>
        <button type="button" className="shrink-0 font-medium text-fg underline-offset-2 hover:underline" onClick={() => void download(m.id)}>{t('prefs.voice.retry')}</button>
      </span>
    );
  }
  return null;
}

/** Plays a sample sentence in the chosen voice. */
function ListenButton({ botName }: { botName: string }) {
  const t = useT();
  const playing = useReading((r) => r.owner === PREVIEW);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const off = speaker.on({
      start: (o) => { if (o === PREVIEW) setLoading(false); },
      idle: (o) => { if (o === PREVIEW) setLoading(false); },
      error: (o, message) => { if (o === PREVIEW) pushToast({ title: t('prefs.voice.sampleFailed'), body: message, level: 'error' }); },
    });
    return () => { off(); speaker.stop(PREVIEW); };
  }, []);
  if (playing || loading) {
    return (
      <Button size="sm" variant="ghost" icon={playing ? Square : undefined} onClick={() => { speaker.stop(PREVIEW); setLoading(false); }}>
        {loading ? <Spinner size={12} /> : null}{t('composer.stop')}
      </Button>
    );
  }
  return (
    <Button
      size="sm" variant="ghost" icon={Play}
      onClick={() => {
        const line = `Hi, I'm ${botName}. This is how I sound.`;
        speaker.stop(PREVIEW);
        setLoading(true);
        speaker.enqueue(PREVIEW, line, readingLanguage(line));
      }}
    >
      {t('prefs.voice.listen')}
    </Button>
  );
}

const check = (on: boolean) => <Icon icon={Check} size={14} className={cn('shrink-0 text-fg', !on && 'invisible')} />;

/** Who hears you or reads replies: this computer's models, or a speech service with the person's own key (its row follows). */
function WithRow({ kind, v }: { kind: 'hear' | 'read'; v: VoiceSettings }) {
  const title = kind === 'hear' ? HEAR_WITH_TITLE : READ_WITH_TITLE;
  const value: HearWith = (kind === 'hear' ? v.hearWith : v.readWith) ?? 'device';
  const services: readonly CloudVoiceProvider[] = kind === 'hear' ? CLOUD_HEARERS : CLOUD_READERS;
  const pick = (w: HearWith) => updateVoice(v, kind === 'hear' ? { hearWith: w } : { readWith: w as ReadWith, cloudVoice: '' });
  const item = (w: HearWith, label: string): MenuItem => ({ label, leading: <VoiceWithMark with={w} />, current: w === value, hint: check(w === value), onSelect: () => { if (w !== value) pick(w); } });
  return (
    <>
      <SettingRow title={title}>
        <Menu
          align="end"
          items={[item('device', thisMachineName()), 'separator', ...services.map((p) => item(p, CLOUD_VOICE_NAMES[p]))]}
          trigger={(p) => (
            <button {...p} type="button" aria-label={title} className={cn(FIELD_TRIGGER, 'aria-expanded:bg-surface-3')}>
              <VoiceWithMark with={value} />
              <span className="min-w-0 truncate">{value === 'device' ? thisMachineName() : CLOUD_VOICE_NAMES[value]}</span>
              <Icon icon={ChevronDown} size={14} className="ms-auto shrink-0 text-muted" />
            </button>
          )}
        />
      </SettingRow>
      {value !== 'device' && !(kind === 'read' && v.hearWith === value) ? <KeyRow provider={value} /> : null}
    </>
  );
}

/** A service's API key: typed in and kept in this computer's Vault, or, once there, hidden with Remove. */
function KeyRow({ provider }: { provider: CloudVoiceProvider }) {
  const keys = useCloudKeys();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const label = t('prefs.voice.key', { name: CLOUD_VOICE_NAMES[provider] });
  if (!keys) return null;
  const saved = keys.includes(provider);
  const run = (work: Promise<void>, failed: string) => {
    setBusy(true);
    void work.then(() => setKey(''), (e) => pushToast({ title: failed, body: errorMessage(e), level: 'error' })).finally(() => setBusy(false));
  };
  const save = () => { if (key.trim() && !busy) run(saveCloudKey(provider, key), t('prefs.voice.key.saveFailed')); };
  return (
    <SettingRow title={label}>
      {saved ? (
        <>
          <span aria-hidden className="text-copy tracking-[0.2em] text-muted">••••••••</span>
          <Button size="sm" variant="ghost" className="text-muted" disabled={busy} onClick={() => run(removeCloudKey(provider), t('prefs.voice.removeFailed'))}>{t('prefs.voice.remove')}</Button>
        </>
      ) : (
        <>
          <Input
            type="password" autoComplete="off" spellCheck={false} value={key} aria-label={label} className="w-56"
            onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
          />
          <Button size="sm" variant="secondary" disabled={!key.trim() || busy} onClick={save}>{t('prefs.voice.key.save')}</Button>
        </>
      )}
    </SettingRow>
  );
}

/** The voice a speech service reads in, from the service's own list: a field-sized shimmer while it comes. */
function CloudVoiceRow({ v, provider, botName }: { v: VoiceSettings; provider: CloudReader; botName: string }) {
  const keys = useCloudKeys();
  const { voices, error } = useCloudVoices(provider);
  if (!keys?.includes(provider)) return null;
  return (
    <SettingRow title={SPEECH_VOICE_TITLE} description={error ? <span className="block truncate text-danger">{error}</span> : undefined}>
      {voices?.length ? (
        <>
          <ListenButton botName={botName} />
          <Select aria-label={SPEECH_VOICE_TITLE} fit value={v.cloudVoice || voices[0]!.id} onChange={(e) => updateVoice(v, { cloudVoice: e.target.value })}>
            {voices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
        </>
      ) : error ? null : <span role="status" aria-busy="true" aria-label={t('ui.loading')} className="ab-skeleton ab-pill squircle h-9 w-28 rounded-control bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)]" />}
    </SettingRow>
  );
}

/** the model's license or notice asks for its credit (CC BY, Caramel-2's NOTICE) */
const credited = (id: string) => { const c = findVoiceModel(id)?.credit; return !!c && (c.license.startsWith('CC BY') || !!c.shown); };

/** A row's line under its title: the model's download while it runs or failed, and its credit where the license asks for one. */
function modelNote(m: VoiceModelStatus | undefined, id: string): ReactNode {
  if (!credited(id) && m?.phase !== 'downloading' && m?.phase !== 'error') return undefined;
  return <><DownloadLine m={m} /><ModelCredit id={id as VoiceModelId} /></>;
}

/** Who read the last reading in place of the voice picked, and why (Caramel-2 in another language, say). */
function StandInNote({ standIn, id }: { standIn: VoiceStatus['standIn']; id: string }) {
  const t = useT();
  if (!standIn || standIn.id === id) return null;
  return <span className="block text-note text-muted">{t('prefs.voice.standIn', { name: findVoiceModel(standIn.id)?.name ?? standIn.id, reason: standIn.reason })}</span>;
}

/** Who made the model a row uses and its license, linked to its model card, where the license asks for it. */
function ModelCredit({ id }: { id: VoiceModelId }) {
  const m = findVoiceModel(id);
  if (!m?.credit.by || !credited(id)) return null;
  return (
    <span className="block text-note text-muted">
      <Trans
        k={m.credit.note ? 'prefs.voice.creditNote' : 'prefs.voice.credit'}
        params={{
          name: m.name, by: m.credit.by, note: m.credit.note ?? '',
          license: <button type="button" className="text-link hover:underline" onClick={() => void native().openExternal(m.credit.url)}>{m.credit.license}</button>,
        }}
      />
    </span>
  );
}

/** What picking a model does: saved at once, and downloaded when it isn't here yet. */
function pick(kind: VoiceKind, m: VoiceModelStatus, v: VoiceSettings): void {
  updateVoice(v, pickVoiceModel(kind, m.id, v));
  if (m.phase === 'missing' || m.phase === 'error') void download(m.id);
}

/** A row's right side: In use, its download (size), how far it is, or Use for one already here (the picked one too, while another stands in). */
function RowAction({ row, onPick }: { row: VoiceModelRow; onPick: () => void }) {
  const t = useT();
  const m = row.status;
  // its progress and Cancel are under its facts
  if (m.phase === 'downloading') return <span className="text-ui text-muted tabular-nums">{percent(m.progress ?? 0)}</span>;
  if (row.inUse) {
    return <span className="inline-flex items-center gap-1.5 text-ui font-medium text-accent-strong"><span className="size-1.5 rounded-full bg-current" />{t('prefs.voice.inUse')}</span>;
  }
  if (m.phase === 'ready') return <Button size="xs" variant="secondary" onClick={(e) => { e.stopPropagation(); onPick(); }}>{t('prefs.voice.use')}</Button>;
  return (
    <Button size="xs" variant="secondary" icon={Download} aria-label={t('prefs.voice.downloadModel', { name: row.info.name, size: voiceModelSize(m.bytes) })} onClick={(e) => { e.stopPropagation(); onPick(); }}>
      {voiceModelSize(m.bytes)}
    </Button>
  );
}

/** One model: name and tag, what it's for, its facts, and its download's progress or error under them. */
function ModelRowView({ row, onPick }: { row: VoiceModelRow; onPick: () => void }) {
  const { info, status: m } = row;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-current={row.picked ? 'true' : undefined}
      onClick={onPick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }}
      className={cn(SETTINGS_ROW, 'flex cursor-default items-start gap-4 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_3%,transparent)]')}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-h-5 flex-wrap items-center gap-2">
          <span className={SETTINGS_ROW_TITLE}>{info.name}</span>
          {info.tag ? <Badge tone={info.tag === 'Recommended' ? 'accent' : 'neutral'}>{info.tag}</Badge> : null}
        </div>
        {info.about ? <p className={SETTINGS_ROW_DESCRIPTION}>{info.about}</p> : null}
        <p className="text-note text-muted tabular-nums">{voiceModelFacts(info, m.bytes)}</p>
        {m.phase === 'downloading' || m.phase === 'error' ? <DownloadLine m={m} /> : null}
      </div>
      <div className="flex min-h-5 shrink-0 items-center">
        <RowAction row={row} onPick={onPick} />
      </div>
    </div>
  );
}

/** "All speech models" / "All voices": every model of a kind, the ones that don't speak English folded at the end. */
function ModelList({ kind, models, v, onBack }: { kind: VoiceKind; models: VoiceModelStatus[]; v: VoiceSettings; onBack: () => void }) {
  const t = useT();
  const [more, setMore] = useState(false);
  const moreId = useId();
  const { rows, others } = voiceModelRows(kind, models, v);
  const title = kind === 'stt' ? ALL_SPEECH_MODELS_TITLE : ALL_VOICE_MODELS_TITLE;
  const view = (r: VoiceModelRow) => <ModelRowView key={r.info.id} row={r} onPick={() => pick(kind, r.status, v)} />;
  return (
    <div className="space-y-4">
      <div className="-ms-2 flex items-center gap-1">
        <Button size="icon-sm" variant="ghost" icon={ChevronLeft} aria-label={t('prefs.voice.back')} onClick={onBack} />
        <h2 className={SETTINGS_ROW_TITLE}>{title}</h2>
      </div>
      <SettingsCard>
        {rows.map(view)}
        {others.length ? (
          <>
            <button
              type="button"
              aria-expanded={more}
              aria-controls={moreId}
              onClick={() => setMore((o) => !o)}
              className={cn(SETTINGS_ROW, 'flex w-full items-center gap-2 text-start text-copy text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_3%,transparent)]')}
            >
              <span className="flex-1">{othersLabel(others.length)}</span>
              <Icon icon={ChevronRight} size={14} className={cn('shrink-0 text-muted transition-transform duration-150', more && 'rotate-90')} />
            </button>
            {more ? <div id={moreId} className="contents">{others.map(view)}</div> : null}
          </>
        ) : null}
      </SettingsCard>
      {kind === 'stt' ? (
        <p className="text-note text-muted">
          <Trans
            k="prefs.voice.legend"
            params={{
              ...machineParams(),
              leaderboard: <button type="button" className="text-link hover:underline" onClick={() => void native().openExternal(ASR_LEADERBOARD.url)}>Open ASR Leaderboard</button>,
              date: new Date(`${ASR_LEADERBOARD.asOf}T12:00:00`).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }),
            }}
          />
        </p>
      ) : null}
    </div>
  );
}

/**
 * What's downloaded, at the end of Advanced: the total, then one quiet line each with its size and Remove. A section,
 * so a search result only scrolls to it: a row would be handed the focus, on Remove (landOn.ts).
 */
function StoredFiles({ models }: { models: VoiceModelStatus[] }) {
  const t = useT();
  const { models: stored, bytes } = storedModels(models);
  if (!stored.length) return null;
  return (
    <section id={settingAnchorId(VOICE_STORAGE_TITLE)} className={cn(SETTINGS_ROW, 'scroll-mt-24 space-y-1')}>
      <h3 className={cn(SETTINGS_ROW_TITLE, 'flex min-h-5 items-center gap-1')}>
        {t('prefs.voice.files')}<span className="font-normal text-muted">· {voiceModelSize(bytes)}</span>
      </h3>
      {stored.map((m) => (
        <div key={m.id} className="flex items-center gap-2 text-copy">
          <span className="min-w-0 flex-1 truncate text-fg-2">{storedLabel(m)}</span>
          <span className="text-note text-muted tabular-nums">{voiceModelSize(m.bytes)}</span>
          <Button size="xs" variant="ghost" className="text-muted" onClick={() => void act('voice.models.remove', m.id, t('prefs.voice.removeFailed'))}>{t('prefs.voice.remove')}</Button>
        </div>
      ))}
    </section>
  );
}

/**
 * The fold under the card: which engine and model do the hearing and the reading, and their files. Closed until it is
 * asked for, so the page stays what a person picks.
 */
function Advanced({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  const t = useT();
  return (
    <SettingsCard>
      <button type="button" aria-expanded={open} className={cn(SETTINGS_ROW, SETTINGS_ROW_BUTTON)} onClick={onToggle}>
        <span className={cn('min-w-0 flex-1', SETTINGS_ROW_TITLE)}>{t('prefs.voice.advanced')}</span>
        <Icon icon={ChevronDown} size={16} className={cn('shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {/* its rows are the card's own, so the hairlines between them are the card's */}
      {open ? children : null}
    </SettingsCard>
  );
}

/** a search result's row is one Advanced holds */
const landsInAdvanced = (target: string | null): boolean =>
  !!target && [HEAR_WITH_TITLE, SPEECH_MODEL_TITLE, WHICH_LANGUAGE_TITLE, READ_WITH_TITLE, VOICE_MODEL_TITLE, VOICE_STORAGE_TITLE].some((title) => settingAnchorId(title) === target);

export function VoiceSection() {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const status = useStore((s) => s.voice);

  // the models' state may have moved while this window wasn't listening (a download that ended)
  useEffect(() => { void call('voice.status').then((st) => { if (st) setState({ voice: st }); }); }, []);

  if (!settings) return <SectionLoading />;
  // a computer that reads aloud but hears nothing (your AppuBot computer): its voice alone is here
  const speaksOnly = !!status && !status.supported && !!status.speaks;
  if (!status || (!status.supported && !speaksOnly)) {
    return (
      <SettingsGroup bare>
        <SettingsEmptyState>{status?.reason ?? (status ? t('prefs.voice.cantRun', machineParams()) : t('prefs.voice.needsUpdate'))}</SettingsEmptyState>
      </SettingsGroup>
    );
  }
  return <VoicePage v={settings.voice} status={status} speaksOnly={speaksOnly} />;
}

/** The page on a computer that speaks: the card and Advanced under it, or a model's list alone. */
function VoicePage({ v, status, speaksOnly }: { v: VoiceSettings; status: VoiceStatus; speaksOnly: boolean }) {
  const t = useT();
  const botName = useStore((s) => selectSelectedBot(s)?.name ?? s.bots[0]?.name ?? 'Appu');
  const target = useStore((s) => s.settingsTarget);
  const visit = useStore((s) => s.settingsVisit);
  const keys = useCloudKeys();
  const calls = useLiveCalls(!speaksOnly);
  const [browsing, setBrowsing] = useState<VoiceKind | null>(null);
  const [advanced, setAdvanced] = useState(() => landsInAdvanced(useStore.getState().settingsTarget));
  // a model's list is a view of its own: the page shows it alone
  useSolo(!!browsing);

  const byId = new Map(status.models.map((m) => [m.id as string, m]));
  const sttId = pickedModel('stt', v);
  const ttsId = pickedModel('tts', v);
  const hearing = byId.get(sttId);
  const voiceModel = byId.get(ttsId);
  const sttInfo = findVoiceModel(sttId);
  const ttsInfo = findVoiceModel(ttsId);
  const languages = languageChoices(sttId);
  const shown = shownLanguage(v);
  const voices = ttsInfo?.voices ?? [];
  const voice = voiceFor(ttsId, v.voice);
  const hearsHere = !speaksOnly && !isCloudHearer(v.hearWith);
  const cloudReader = isCloudReader(v.readWith) ? v.readWith : null;
  const here = onDeviceState(status, v);
  // this computer's download is asked for under Calls: a model's own row doesn't ask a second time
  const asked = calls.live !== 'none' && callNeeds(callWithOf(v), calls.live, here.ready.state === 'ready').device;
  // a speech service picked before its key is here: the key is asked for inside Advanced
  const lacksKey = (p: string | undefined) => !!keys && (isCloudHearer(p) || isCloudReader(p)) && !keys.includes(p);
  const wantsKey = (!speaksOnly && lacksKey(v.hearWith)) || lacksKey(v.readWith);

  // Advanced opens by itself for what is inside it: a search result's row, a key that is still needed
  useEffect(() => { if (landsInAdvanced(target)) setAdvanced(true); }, [target, visit]);
  useEffect(() => { if (wantsKey) setAdvanced(true); }, [wantsKey]);

  if (browsing) return <ModelList kind={browsing} models={status.models} v={v} onBack={() => setBrowsing(null)} />;

  const picker = (kind: VoiceKind, name: string | undefined, label: string) => (
    <Button size="sm" variant="secondary" iconRight={ChevronRight} aria-label={`${label}: ${name ?? ''}`} onClick={() => setBrowsing(kind)}>
      {name ?? t('prefs.voice.choose')}
    </Button>
  );
  // the voice replies are read in: a speech service's own, or this computer's (with its download, and how far that is)
  const voiceRow = cloudReader ? (keys?.includes(cloudReader) ? <CloudVoiceRow v={v} provider={cloudReader} botName={botName} /> : null) : (
    <SettingRow
      title={SPEECH_VOICE_TITLE}
      description={!asked && (voiceModel?.phase === 'downloading' || voiceModel?.phase === 'error') ? <DownloadLine m={voiceModel} />
        : status.standIn && status.standIn.id !== ttsId ? <StandInNote standIn={status.standIn} id={ttsId} /> : undefined}
    >
      {!voiceModel || voiceModel.phase === 'ready' ? <ListenButton botName={botName} />
        : voiceModel.phase === 'missing' && !asked ? (
          <Button size="sm" variant="secondary" icon={Download} onClick={() => void download(voiceModel.id)}>
            {t('prefs.voice.downloadVoice', { size: voiceModelSize(voiceModel.bytes) })}
          </Button>
        ) : null}
      {voices.length ? (
        <Select aria-label={SPEECH_VOICE_TITLE} fit value={voice} onChange={(e) => updateVoice(v, { voice: e.target.value })}>
          {voices.map((x) => <option key={x.id} value={x.id}>{x.about ? `${x.name} (${x.about})` : x.name}</option>)}
        </Select>
      ) : null}
    </SettingRow>
  );

  return (
    <div className="space-y-6">
      {voiceRow || !speaksOnly ? (
        <SettingsGroup>
          {voiceRow}
          {speaksOnly ? null : <CallRows v={v} here={here} live={calls.live} looking={calls.looking} onCheck={calls.check} />}
          {/* a voice message has to be heard before it can be answered: only where the computer hears */}
          {speaksOnly ? null : (
            <SettingRow title={TELEGRAM_VOICE_TITLE}>
              <Switch label={TELEGRAM_VOICE_TITLE} checked={v.telegramVoiceReplies} onChange={(telegramVoiceReplies) => updateVoice(v, { telegramVoiceReplies })} />
            </SettingRow>
          )}
        </SettingsGroup>
      ) : null}

      <SettingsGroup bare>
        <Advanced open={advanced} onToggle={() => setAdvanced((o) => !o)}>
          {speaksOnly ? null : <WithRow kind="hear" v={v} />}
          {hearsHere ? (
            <SettingRow title={SPEECH_MODEL_TITLE} description={modelNote(hearing, sttId)}>
              {hearing?.phase === 'missing' && !asked ? (
                <Button size="sm" variant="secondary" icon={Download} onClick={() => void download(hearing.id)}>
                  {t('prefs.voice.onDevice.download', { size: voiceModelSize(hearing.bytes) })}
                </Button>
              ) : null}
              {picker('stt', sttInfo?.name ?? hearing?.name, SPEECH_MODEL_TITLE)}
            </SettingRow>
          ) : null}
          {languages.length && hearsHere ? (
            <SettingRow title={WHICH_LANGUAGE_TITLE}>
              <Select aria-label={WHICH_LANGUAGE_TITLE} fit value={shown} onChange={(e) => updateVoice(v, { language: e.target.value })}>
                {languages.map((code) => ({ code, name: code === 'auto' ? t('prefs.voice.automatic') : languageName(code) }))
                  .sort((a, b) => (a.code === 'auto' ? -1 : b.code === 'auto' ? 1 : a.name.localeCompare(b.name, intlLocale())))
                  .map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
              </Select>
            </SettingRow>
          ) : null}
          <WithRow kind="read" v={v} />
          {cloudReader ? null : (
            <SettingRow title={VOICE_MODEL_TITLE} description={modelNote(voiceModel, ttsId)}>
              {picker('tts', ttsInfo?.name ?? voiceModel?.name, VOICE_MODEL_TITLE)}
            </SettingRow>
          )}
          <StoredFiles models={status.models} />
        </Advanced>
      </SettingsGroup>
    </div>
  );
}
