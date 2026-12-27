// Settings › Import: bring bots over from another assistant (Grok Bot, dots, Muse, OpenBot, MausBot, OpenClaw,
// Hermes Agent, Manus). None of them exports its setup, so the person asks
// it: this page hands them a prompt to send there (chat-core `importPrompt`), the other assistant answers with its
// bots, memory, routines and skills as JSON, and that file (or the answer pasted) is read back here (`parseImport`)
// and made into bots on the computer on screen with its ordinary calls. What arrives is another model's writing:
// text only, nothing that grants power is read, and routines come switched off.
import { useMemo, useRef, useState } from 'react';
import {
  IMPORT_SOURCES, IMPORT_TEXT_MAX, ImportError, importMemoryText, importName, importPrompt, importSource, importSummary, parseImport,
  type ImportBot, type ImportFile,
} from '@appubot/chat-core';
import { BOT_COLORS, BOT_SHAPES_V1, LEVEL_MODE_ID, type Bot } from '@appubot/protocol';
import { BotAvatar, Button, Checkbox, Icon, Spinner, cn } from '../../../components/ui';
import { AlertTriangle, ClipboardPaste, RotateCw, Upload } from '../../../components/ui/icons';
import { CodeFrame } from '../../../components/rare/CodeBlock';
import { TaskCheck } from '../../../components/rare/TaskCheck';
import { openBot } from '../../../lib/actions';
import { rpc } from '../../../lib/gateway';
import { ui, useStore } from '../../../lib/store';
import { ImportLogo } from '../importLogos';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsCard, SettingsGroup } from './shared';
import { t, tn, useT } from '../../../lib/i18n';
import { trackBotMade } from '../../../lib/actions';
import { featureUsed } from '../../../lib/analytics';

// the eight every computer takes (one from before 2026-11-18 refuses the newer ones)
const SHAPES = BOT_SHAPES_V1;
/** a look for each newcomer, so a batch doesn't arrive as identical orange circles */
const lookFor = (i: number) => ({ color: BOT_COLORS[(i * 3 + 1) % BOT_COLORS.length]!, shape: SHAPES[i % SHAPES.length]! });

type RowState = { status: 'idle' } | { status: 'running'; step: string } | { status: 'done'; botId: string; name: string; skipped: string[] } | { status: 'failed'; error: string };

const errorText = (e: unknown): string => (e instanceof Error && e.message ? e.message : t('prefs.import.error'));

/** One source to pick: its own mark on a tile and its name. */
function SourceChip({ id, name, on, onPick }: { id: string; name: string; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={cn(
        'ab-press ab-pill squircle flex h-12 min-w-0 items-center gap-2.5 rounded-control-lg px-2.5 text-start outline-none',
        on ? 'bg-[color-mix(in_srgb,var(--ab-accent)_10%,var(--ab-surface-2))] shadow-[inset_0_0_0_2px_var(--ab-accent)]' : 'bg-surface-2 hover:bg-surface-3',
      )}
    >
      <ImportLogo id={id} name={name} />
      <span className="min-w-0 truncate text-ui font-medium tracking-ui text-fg">{name}</span>
    </button>
  );
}

/** Text in the code view's frame (its header's Copy copies it), in the plain shape the frame's CSS expects. */
function PromptBlock({ label, text }: { label: string; text: string }) {
  const lines = text.split('\n');
  return (
    <CodeFrame code={text} label={label} wrap showLineNumbers={false} className="max-h-[320px]">
      <pre className="shiki"><code>{lines.map((l, i) => <span key={i}><span className="line">{l}</span>{i < lines.length - 1 ? '\n' : null}</span>)}</code></pre>
    </CodeFrame>
  );
}

export function ImportSection() {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const providerId = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const [sourceId, setSourceId] = useState('grokbot');
  const source = importSource(sourceId);
  const who = source.name;
  const prompt = useMemo(() => importPrompt(sourceId), [sourceId]);

  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileName, setFileName] = useState('');
  const [problem, setProblem] = useState('');
  const [picked, setPicked] = useState<boolean[]>([]);
  const [rows, setRows] = useState<RowState[]>([]);
  const [running, setRunning] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);

  const take = (text: string, name: string) => {
    try {
      const f = parseImport(text);
      setFile(f);
      setFileName(name);
      setProblem('');
      setPicked(f.bots.map(() => true));
      setRows(f.bots.map(() => ({ status: 'idle' })));
    } catch (e) {
      setFile(null);
      setProblem(e instanceof ImportError ? e.message : t('prefs.import.unreadable'));
    }
  };
  const onChosen = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > IMPORT_TEXT_MAX) { setFile(null); setProblem(t('prefs.import.tooLarge')); return; }
    take(await f.text(), f.name);
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) { setProblem(t('prefs.import.clipboardEmpty')); return; }
      take(text, t('prefs.import.pasted'));
    } catch {
      setProblem(t('prefs.import.clipboardFailed'));
    }
  };

  const setRow = (i: number, state: RowState) => setRows((r) => r.map((x, k) => (k === i ? state : x)));

  /** Makes one bot with the computer's ordinary calls: the bot, then its memory, routines (switched off) and skills. */
  const bring = async (bot: ImportBot, i: number, taken: string[]): Promise<void> => {
    const skipped: string[] = [];
    try {
      setRow(i, { status: 'running', step: t('prefs.import.step.bot') });
      const name = importName(bot.name, taken);
      taken.push(name);
      const made: Bot = await rpc('bots.create', { name, job: bot.job, instructions: bot.instructions, providerId, modeId: LEVEL_MODE_ID.ask, ...lookFor(i) });
      trackBotMade('import');
      featureUsed('import');
      if (bot.memory.length) {
        setRow(i, { status: 'running', step: t('prefs.import.step.memory') });
        await rpc('bots.memory.set', { id: made.id, memory: importMemoryText(name, bot.memory, new Date().toISOString().slice(0, 10)) })
          .catch(() => skipped.push(t('prefs.import.skipped.memory')));
      }
      for (const r of bot.routines) {
        setRow(i, { status: 'running', step: t('prefs.import.step.routine', { name: r.name }) });
        await rpc('routines.create', { botId: made.id, name: r.name, prompt: r.prompt, schedule: r.schedule, enabled: false })
          .catch(() => skipped.push(t('prefs.import.skipped.routine', { name: r.name })));
      }
      for (const s of bot.skills) {
        setRow(i, { status: 'running', step: t('prefs.import.step.skill', { name: s.name }) });
        await rpc('skills.save', { botId: made.id, name: s.name, description: s.description, body: s.body })
          .catch(() => skipped.push(t('prefs.import.skipped.skill', { name: s.name })));
      }
      setRow(i, { status: 'done', botId: made.id, name, skipped });
    } catch (e) {
      setRow(i, { status: 'failed', error: errorText(e) });
    }
  };

  const run = async () => {
    if (!file || running) return;
    setRunning(true);
    const taken = useStore.getState().bots.map((b) => b.name);
    for (let i = 0; i < file.bots.length; i++) {
      const state = rows[i];
      if (!picked[i] || state?.status === 'done') continue;
      await bring(file.bots[i]!, i, taken);
    }
    setRunning(false);
  };

  const toBring = file ? file.bots.filter((_, i) => picked[i] && rows[i]?.status !== 'done').length : 0;
  const done = rows.filter((r) => r.status === 'done');
  const firstDone = done[0]?.status === 'done' ? done[0].botId : undefined;
  const names = bots.map((b) => b.name);

  return (
    <div className="space-y-6">
      <SettingsGroup title={t('settings.page.import')} bare>
        <div role="radiogroup" aria-label={t('prefs.import.assistant')} className="grid grid-cols-[repeat(auto-fill,minmax(164px,1fr))] gap-2">
          {IMPORT_SOURCES.map((s) => <SourceChip key={s.id} id={s.id} name={s.name} on={s.id === sourceId} onPick={() => setSourceId(s.id)} />)}
        </div>
      </SettingsGroup>

      <SettingsGroup title={t('prefs.import.step1')} bare>
        <PromptBlock label={t('prefs.import.messageFor', { who })} text={prompt} />
      </SettingsGroup>

      <SettingsGroup title={t('prefs.import.step2')} bare>
        <SettingsCard>
          <div className={cn(SETTINGS_ROW, 'flex flex-wrap items-center gap-2')}>
            <input ref={chooser} type="file" accept=".json,.txt,.md,application/json,text/plain" className="hidden" onChange={(e) => { void onChosen(e.target.files?.[0]); e.target.value = ''; }} />
            <Button variant="primary" icon={Upload} disabled={running} onClick={() => chooser.current?.click()}>{t('prefs.import.choose')}</Button>
            <Button variant="secondary" icon={ClipboardPaste} disabled={running} onClick={() => void paste()}>{t('prefs.import.paste')}</Button>
            {file ? <span className="min-w-0 truncate text-note text-muted">{file.from ? t('prefs.import.readFrom', { file: fileName, from: file.from }) : t('prefs.import.read', { file: fileName })}</span> : null}
          </div>
          {problem ? (
            <div role="alert" className={cn(SETTINGS_ROW, 'flex items-start gap-2 text-ui text-danger')}>
              <Icon icon={AlertTriangle} size={15} className="mt-0.5 shrink-0" />
              <span>{problem}</span>
            </div>
          ) : null}
        </SettingsCard>
      </SettingsGroup>

      {file ? (
        <SettingsGroup
          title={tn('prefs.import.step3', file.bots.length)}
          bare
        >
          <SettingsCard>
            {file.bots.map((b, i) => {
              const state = rows[i] ?? { status: 'idle' };
              const newName = state.status === 'done' ? b.name : importName(b.name, names);
              const summary = importSummary(b);
              return (
                <label key={i} className={cn(SETTINGS_ROW, 'flex items-center gap-3', state.status === 'idle' && !running ? 'cursor-pointer' : 'cursor-default')}>
                  {state.status === 'done' ? <TaskCheck checked size={18} accent="var(--ab-success)" />
                    : state.status === 'running' ? <Spinner size={16} className="shrink-0 text-muted" />
                      : <Checkbox checked={!!picked[i]} disabled={running} onChange={() => setPicked((p) => p.map((x, k) => (k === i ? !x : x)))} aria-label={t('prefs.import.importNamed', { name: b.name })} />}
                  <BotAvatar {...lookFor(i)} size={30} still />
                  <div className="min-w-0 flex-1">
                    <div className={cn(SETTINGS_ROW_TITLE, 'truncate')}>
                      {state.status === 'done' ? state.name : b.name}
                      {state.status !== 'done' && newName !== b.name ? <span className="font-normal text-muted"> · {t('prefs.import.comesAs', { name: newName })}</span> : null}
                    </div>
                    <div className={cn(SETTINGS_ROW_DESCRIPTION, 'truncate')}>
                      {state.status === 'running' ? state.step
                        : state.status === 'failed' ? <span className="text-danger">{t('prefs.import.failed', { error: state.error })}</span>
                          : state.status === 'done' && state.skipped.length ? <span className="text-warning">{t('prefs.import.partly', { missing: state.skipped.join(', ') })}</span>
                            : [b.job, summary].filter(Boolean).join(' · ') || t('prefs.import.instructionsOnly')}
                    </div>
                  </div>
                  {state.status === 'done' ? <Button size="sm" variant="secondary" onClick={(e) => { e.preventDefault(); ui.closeSettings(); openBot(state.botId); }}>{t('prefs.import.open')}</Button> : null}
                </label>
              );
            })}
          </SettingsCard>
          {file.notes.length ? (
            <ul className="space-y-1 px-1 text-note text-muted">
              {file.notes.map((n, i) => <li key={i} className="flex items-start gap-1.5"><Icon icon={AlertTriangle} size={12} className="mt-[3px] shrink-0 text-warning" />{n}</li>)}
            </ul>
          ) : null}
          <div className="flex items-center gap-2">
            {toBring || running || !firstDone ? (
              <Button variant="primary" loading={running} disabled={!toBring} onClick={() => void run()} icon={rows.some((r) => r.status === 'failed') ? RotateCw : undefined}>
                {rows.some((r) => r.status === 'failed') ? t('prefs.import.tryAgain') : tn('prefs.import.button', toBring)}
              </Button>
            ) : null}
            {firstDone && !running && !toBring ? <span className="text-ui text-muted">{t('prefs.import.done')}</span> : null}
          </div>
        </SettingsGroup>
      ) : null}
    </div>
  );
}
