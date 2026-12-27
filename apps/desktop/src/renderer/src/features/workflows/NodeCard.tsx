// A step's card on the board. Over it, its kind's icon and its name (edited in place), how it stands and its settings;
// in it, its kind's panels (a heading that picks the type, chips, fields, the text it's given), its newest result and a
// full-width run button; out on its sides, its typed ports. Kinds: a trigger (by hand or on a schedule), a prompt, an
// agent step (a bot and its task), an LLM step (a prompt and a model), a file (an asset), a condition, an approval,
// an output and a wait.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { WORKFLOW_OUTPUT_TARGETS, WORKFLOW_PORTS, WORKFLOW_RETRIES_MAX, type Bot, type WorkflowBranch, type WorkflowEdge, type WorkflowNode, type WorkflowPortType, type WorkflowStepRun } from '@appubot/protocol';
import { isMessageTrigger, nodeSize, portTypeOf, workflowNodeProblem } from '@appubot/chat-core';
import { Bell, Bot as BotIcon, CalendarClock, Check, CheckCircle2, ChevronDown, Copy, ExternalLink, FileText, Hand, Image as ImageIcon, Hourglass, Lock, MessageSquareText, MoreHorizontal, Music, File as FileIcon, Play, RotateCcw, Send, Sparkles, Split, StepUnknown, TextType, UserCheck, Video, X, XCircle, Zap } from '../../components/ui/icons';
import type { IconComponent } from '../../components/ui/icons';
import { BotAvatar, Icon, Menu, Spinner, StatusOrb, Tooltip, cn, type MenuItems, type OrbState } from '../../components/ui';
import { openThread } from '../../lib/actions';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { ModelGlyph } from '../providers/ModelPicker';
import { DEFAULT_SCHED, cronOf, schedFrom, type SchedState } from '../routines/SchedulePicker';
import { PORT_OUT } from './geometry';
import { AnswerButton, FieldProblems, checkNames } from './steps/AnswerEditor';
import { InsertMenu, insertAt } from './steps/InsertMenu';
import { ConditionBody, UnknownBody } from './steps/ConditionBody';
import { LlmBody } from './steps/LlmBody';
import { AssetBody } from './steps/AssetBody';
import { NextRun, ReplayButton } from './steps/StepExtras';
import { MessageWatch, SendRows, ServiceMark, type MessageKind } from './steps/Messaging';
import { StepModel } from './steps/StepModel';
import { LiveStep } from './steps/LiveStep';
import { dateFormat } from '../../lib/intlFormat';

export const KIND_ICON: Record<WorkflowNode['kind'], IconComponent> = {
  trigger: Zap, prompt: MessageSquareText, agent: BotIcon, approval: UserCheck, output: Send, wait: Hourglass, condition: Split, llm: Sparkles, asset: ImageIcon, unknown: StepUnknown,
};

type Patch = Partial<WorkflowNode>;
const MESSAGE_KINDS: MessageKind[] = ['message', 'telegram', 'slack', 'discord'];
/** the send step's own targets (a chat service shows its brand mark) */
const TARGET_ICON: Partial<Record<string, IconComponent>> = { notify: Bell, file: FileText, chat: BotIcon, message: MessageSquareText };
export interface NodeRun {
  /** the step's part of the run on screen */
  step?: WorkflowStepRun;
  runId?: string;
  /** that run is still going */
  live: boolean;
}

export function NodeCard({ node: n, run, selected, doomed, readOnly, hasInput, bots, connecting, nodes = [], edges = [], onChange, onHeaderDown, onPortDown, onPortUp, onRun, onReplay, onStop, onRetry, onAnswer, onFocusNode, hasOutput }: {
  node: WorkflowNode;
  /** the board's steps and connections, for the fields that reach this step */
  nodes?: readonly WorkflowNode[];
  edges?: readonly WorkflowEdge[];
  run: NodeRun;
  selected: boolean;
  /** picked and about to go: the delete button is aimed at it */
  doomed?: boolean;
  /** a past run is on screen: nothing can be changed */
  readOnly: boolean;
  hasInput: boolean;
  /** whether something takes this step's output */
  hasOutput: boolean;
  bots: Bot[];
  connecting: boolean;
  onChange: (p: Patch) => void;
  onHeaderDown: (e: ReactPointerEvent) => void;
  onPortDown: (side: 'in' | 'out', e: ReactPointerEvent) => void;
  onPortUp: (side: 'in' | 'out') => void;
  onRun: () => void;
  onStop: () => void;
  onRetry: () => void;
  /** a message trigger: run again on its last message */
  onReplay?: () => void;
  onAnswer: (approve: boolean, note?: string) => void;
  onFocusNode: () => void;
}) {
  const t = useT();
  const size = nodeSize(n);
  const ports = WORKFLOW_PORTS[n.kind];
  const s = run.step;
  const status = s?.status;
  const botName = (id: string) => bots.find((b) => b.id === id)?.name;
  const problem = workflowNodeProblem(n, botName, hasInput);
  const locked = readOnly || !!n.locked;
  const fixedHeight = n.kind === 'prompt' || n.kind === 'agent' || n.kind === 'llm';
  const kind = t(`workflows.kind.${n.kind}`);
  return (
    <div
      role="group"
      aria-label={n.name?.trim() || kind}
      data-node={n.id}
      tabIndex={-1}
      data-selected={selected}
      data-doomed={doomed || undefined}
      data-status={status}
      data-invalid={status === 'failed'}
      className="wf-node"
      style={{ left: n.x, top: n.y, width: size.w, ...(fixedHeight ? { minHeight: size.h } : {}) }}
      onFocus={onFocusNode}
      onPointerDown={onHeaderDown}
    >
      <div className="wf-label">
        <Icon icon={KIND_ICON[n.kind]} size={14} className="shrink-0" />
        <input
          data-drag
          aria-label={t('workflows.stepName')}
          value={n.name ?? ''}
          placeholder={kind}
          readOnly={locked}
          maxLength={160}
          size={Math.max(2, (n.name || kind).length)}
          onChange={(e) => onChange({ name: e.target.value || undefined })}
          onPointerDown={(e) => { if (document.activeElement !== e.currentTarget) e.preventDefault(); }}
          onDoubleClick={(e) => { if (!locked) (e.currentTarget as HTMLInputElement).focus(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
          className="wf-label-name"
        />
        <span className="flex-1" />
        {n.locked ? <Tooltip label={t('workflows.locked')}><span className="grid shrink-0 text-[var(--wf-muted)]"><Icon icon={Lock} size={13} /></span></Tooltip> : null}
        <StepStatus step={s} live={run.live} />
        {n.kind === 'trigger' && !readOnly && onReplay && isMessageTrigger(n.trigger) ? <ReplayButton onReplay={onReplay} /> : null}
        {(n.kind === 'agent' || n.kind === 'llm' || n.kind === 'trigger') && (!locked || n.answer?.trim()) ? <AnswerButton value={n.answer ?? ''} locked={locked} onChange={(answer) => onChange({ answer: answer || undefined })} /> : null}
        {n.kind === 'condition' && (!locked || n.check.trim()) ? <AnswerButton check value={n.check} locked={locked} names={checkNames(n.check)} onChange={(check) => onChange({ check })} /> : null}
        {!locked && (n.kind === 'agent' || n.kind === 'llm' || n.kind === 'output' || n.kind === 'condition') ? <Settings node={n} onChange={onChange} /> : null}
      </div>
      {n.kind === 'condition' ? (
        <ConditionBody node={n} step={s} live={run.live} locked={locked} nodes={nodes} edges={edges} onChange={onChange} modelPill={<StepModel value={n} locked={locked} onChange={onChange} />}
          port={(branch) => <Port side="out" branch={branch} linked={edges.some((x) => x.from === n.id && (x.branch ?? 'yes') === branch)} connecting={connecting} onDown={onPortDown} onUp={onPortUp} at={{ left: `calc(100% + ${8 + PORT_OUT}px)`, top: '50%' }} />} />
      ) : n.kind === 'unknown' ? <UnknownBody /> : <Body node={n} bots={bots} locked={locked} nodes={nodes} edges={edges} onChange={onChange} />}
      {n.kind === 'agent' || n.kind === 'llm' || n.kind === 'trigger' || n.kind === 'output' || n.kind === 'approval' ? <FieldProblems node={n} nodes={nodes} edges={edges} /> : null}
      {status === 'waiting' && n.kind === 'approval' && run.live && !readOnly ? <Answer onAnswer={onAnswer} /> : null}
      {s?.answer && n.kind === 'approval' ? <AnswerLine step={s} /> : null}
      {n.kind !== 'condition' ? <Result node={n} step={s} live={run.live} bot={n.kind === 'agent' ? bots.find((b) => b.id === n.botId) : undefined} /> : null}
      <RunButton node={n} step={s} live={run.live} problem={readOnly ? null : problem} locked={!!n.locked} readOnly={readOnly} onRun={onRun} onStop={onStop} onRetry={onRetry} />
      {ports.input ? <Port side="in" type={inTypeOf(n.id, nodes, edges)} linked={hasInput} connecting={connecting} onDown={onPortDown} onUp={onPortUp} /> : null}
      {ports.output && !ports.branches ? <Port side="out" type={portTypeOf(n)} linked={hasOutput} connecting={connecting} onDown={onPortDown} onUp={onPortUp} /> : null}
    </div>
  );
}

const PORT_ICON: Record<WorkflowPortType, IconComponent> = { text: TextType, image: ImageIcon, video: Video, audio: Music, file: FileIcon };
const PORT_LABEL = { text: ['workflows.port.textIn', 'workflows.port.textOut'], image: ['workflows.port.imageIn', 'workflows.port.imageOut'], video: ['workflows.port.videoIn', 'workflows.port.videoOut'], audio: ['workflows.port.audioIn', 'workflows.port.audioOut'], file: ['workflows.port.fileIn', 'workflows.port.fileOut'] } as const;

/** what a step's input port takes: the one type every step feeding it gives, else text */
function inTypeOf(id: string, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): WorkflowPortType {
  const types = new Set(edges.flatMap((e) => { const from = e.to === id ? nodes.find((x) => x.id === e.from) : undefined; return from ? [portTypeOf(from)] : []; }));
  return types.size === 1 ? [...types][0]! : 'text';
}

/**
 * A step's port: hidden until the step is pointed at, picked or focused (or a connection is being drawn), always shown
 * and tinted by its type once joined; its type (text, a picture, a clip, a sound or a file) in a chip beside it while
 * the pointer is on it.
 */
function Port({ side, type = 'text', linked, branch, at, connecting, onDown, onUp }: { side: 'in' | 'out'; type?: WorkflowPortType; linked: boolean; branch?: WorkflowBranch; at?: CSSProperties; connecting: boolean; onDown: (side: 'in' | 'out', e: ReactPointerEvent) => void; onUp: (side: 'in' | 'out') => void }) {
  const t = useT();
  const [hot, setHot] = useState(false);
  return (
    <span
      role="button"
      aria-label={branch ? t(`workflows.branch.${branch}`) : t(PORT_LABEL[type][side === 'in' ? 0 : 1])}
      data-port={side}
      data-type={type}
      data-branch={branch}
      data-linked={linked || undefined}
      data-hot={hot && connecting}
      className="wf-port"
      style={at}
      onPointerDown={(e) => { e.stopPropagation(); onDown(side, e); }}
      onPointerUp={() => onUp(side)}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
    >
      <Icon icon={PORT_ICON[type]} size={14} />
      <span className="wf-port-chip" aria-hidden>{t(`workflows.portType.${type}`)}</span>
    </span>
  );
}

/** the status orb and how long a step has been going, then its time for a moment once it ends, its orb while the run goes on; a cross if it failed */
function StepStatus({ step, live }: { step?: WorkflowStepRun; live: boolean }) {
  const t = useT();
  const [now, setNow] = useState(Date.now());
  const running = step?.status === 'running' && live;
  const ended = step?.endedAt;
  const fresh = !!ended && Date.now() - ended < 1800;
  useEffect(() => {
    if (!running && !fresh) return;
    const id = setInterval(() => setNow(Date.now()), running ? 1000 : 1800);
    return () => clearInterval(id);
  }, [running, fresh]);
  if (!step) return null;
  const line = (orb: OrbState, text?: string) => (
    <span className="flex items-center gap-1.5 text-note tabular-nums text-[var(--wf-muted)]"><StatusOrb state={orb} size={12} />{text}</span>
  );
  if (running && step.startedAt) return line('working', `${Math.max(0, Math.round((now - step.startedAt) / 1000))}s`);
  if (running) return line('working');
  if (step.status === 'done' && step.startedAt && ended && now - ended < 1800) return line('done', `${Math.max(0, Math.round((ended - step.startedAt) / 1000))}s`);
  if (step.status === 'done' && live) return line('done');
  if (step.status === 'failed') return <Tooltip label={step.attempts.at(-1)?.error ?? t('workflows.status.failed')}><span className="grid text-[var(--wf-danger)]"><Icon icon={XCircle} size={14} /></span></Tooltip>;
  if (step.status === 'waiting' && live) return line('waiting', t('workflows.status.waiting'));
  if (step.status === 'stopped' && (live || fresh)) return line('stopped');
  return null;
}

/** the step's run button across the card: Run now (a trigger) or Run step; Stop while it goes, Retry once it failed */
function RunButton({ node: n, step, live, problem, locked, readOnly, onRun, onStop, onRetry }: { node: WorkflowNode; step?: WorkflowStepRun; live: boolean; problem: string | null; locked: boolean; readOnly: boolean; onRun: () => void; onStop: () => void; onRetry: () => void }) {
  const t = useT();
  if (readOnly) return null;
  const going = live && (step?.status === 'running' || step?.status === 'waiting');
  const queued = live && step?.status === 'pending';
  const failed = step?.status === 'failed' || step?.status === 'stopped';
  const btn = 'wf-cta wf-run';
  if (going) return <button type="button" className={btn} onClick={onStop}><Spinner size={14} />{t('workflows.stop')}</button>;
  if (queued) return <button type="button" className={btn} disabled><Spinner size={14} />{t('workflows.status.queued')}</button>;
  if (failed && live === false && step) return <button type="button" className={btn} onClick={onRetry}>{t('workflows.retry')}<Icon icon={RotateCcw} size={15} /></button>;
  const reason = locked ? t('shared.workflow.locked') : problem;
  const label = n.kind === 'trigger' ? t('workflows.runNow') : t('workflows.runStep');
  const button = <button type="button" className={btn} disabled={!!reason} onClick={onRun}>{label}<Icon icon={Play} size={15} /></button>;
  return reason ? <Tooltip label={reason}><span className="grid">{button}</span></Tooltip> : button;
}

/** the step's settings that aren't on its face (retries, what a failure does), from the … over it */
function Settings({ node: n, onChange }: { node: Extract<WorkflowNode, { kind: 'agent' | 'llm' | 'output' | 'condition' }>; onChange: (p: Patch) => void }) {
  const t = useT();
  const fail = [{ value: 'stop', label: t('workflows.onFail.stop') }, { value: 'continue', label: t('workflows.onFail.continue') }] as const;
  const items: MenuItems = [
    ...(n.kind === 'agent' || n.kind === 'llm' ? [{
      label: t('workflows.field.retries'), hint: String(n.retries), onSelect: () => undefined,
      items: Array.from({ length: WORKFLOW_RETRIES_MAX + 1 }, (_, i) => ({ label: String(i), checked: n.retries === i, onSelect: () => onChange({ retries: i }) })),
    }] : []),
    {
      label: t('workflows.field.onFail'), hint: fail.find((f) => f.value === n.onFail)?.label, onSelect: () => undefined,
      items: fail.map((f) => ({ label: f.label, checked: n.onFail === f.value, onSelect: () => onChange({ onFail: f.value }) })),
    },
  ];
  return (
    <Menu align="end" items={items} label={t('workflows.stepSettings')} trigger={(p) => (
      <button {...p} type="button" aria-label={t('workflows.stepSettings')} className="wf-more"><Icon icon={MoreHorizontal} size={14} /></button>
    )} />
  );
}

/** a short choice in a step: a chip showing the value, its options in a menu */
function Chip<T extends string | number>({ value, options, onChange, disabled, label, scroll }: { value: T; options: { value: T; label: string; checked?: boolean }[]; onChange: (v: T) => void; disabled?: boolean; label: string; scroll?: boolean }) {
  const cur = options.find((o) => o.value === value);
  return (
    <Menu
      align="start"
      scrollAfter={scroll ? 10 : 8}
      label={label}
      items={options.map((o) => ({ label: o.label, current: o.value === value, checked: o.checked ?? o.value === value, onSelect: () => onChange(o.value) }))}
      trigger={(p) => <button {...p} type="button" aria-label={label} disabled={disabled} className="wf-chip">{cur?.label ?? '—'}</button>}
    />
  );
}

/** a panel's heading that picks the step's type: its tile, its name and a chevron */
function Head({ icon, mark, tone, title, label, options, value, onPick, disabled }: { icon: IconComponent; mark?: ReactNode; tone?: 'orange' | 'blue'; title: string; label: string; options: { value: string; label: string; leading?: ReactNode }[]; value: string; onPick: (v: string) => void; disabled: boolean }) {
  const inner = (p?: object) => (
    <button {...p} type="button" aria-label={label} disabled={disabled} className="wf-head w-full">
      <span className="wf-tile" data-tone={mark ? 'brand' : tone}>{mark ?? <Icon icon={icon} size={14} />}</span>
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {!disabled && options.length > 1 ? <Icon icon={ChevronDown} size={14} className="shrink-0 text-[var(--wf-muted)]" /> : null}
    </button>
  );
  if (disabled || options.length < 2) return inner();
  return <Menu align="start" matchWidth anchorClassName="block" label={label} items={options.map((o) => ({ label: o.label, leading: o.leading, checked: o.value === value, onSelect: () => onPick(o.value) }))} trigger={(p) => inner(p)} />;
}

function Text({ value, onChange, placeholder, locked, rows = 3, label, grow }: { value: string; onChange: (v: string) => void; placeholder: string; locked: boolean; rows?: number; label: string; grow?: boolean }) {
  return <textarea aria-label={label} value={value} readOnly={locked} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} rows={rows} className={cn('wf-text', grow && 'min-h-0 flex-1')} />;
}

function Body({ node: n, bots, locked, nodes, edges, onChange }: { node: WorkflowNode; bots: Bot[]; locked: boolean; nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[]; onChange: (p: Patch) => void }) {
  const t = useT();
  switch (n.kind) {
    case 'trigger': return <TriggerBody node={n} locked={locked} onChange={onChange} />;
    case 'prompt': return (
      <div className="wf-panel min-h-[96px] flex-1">
        <Text label={t('workflows.kind.prompt')} grow rows={4} value={n.text} locked={locked} placeholder={t('workflows.ph.prompt')} onChange={(text) => onChange({ text })} />
      </div>
    );
    case 'asset': return <AssetBody node={n} locked={locked} onChange={onChange} />;
    case 'llm': return <LlmBody node={n} locked={locked} nodes={nodes} edges={edges} onChange={onChange} />;
    case 'agent': return <AgentBody node={n} bots={bots} locked={locked} nodes={nodes} edges={edges} onChange={onChange} />;
    case 'approval': {
      const onDecline = [{ value: 'stop', label: t('workflows.onFail.stop') }, { value: 'continue', label: t('workflows.onFail.continue') }] as { value: 'stop' | 'continue'; label: string }[];
      return (
        <>
          <div className="wf-panel">
            <Text label={t('workflows.field.question')} value={n.question} locked={locked} placeholder={t('workflows.ph.question')} onChange={(question) => onChange({ question })} />
          </div>
          <div className="wf-panel">
            <div className="wf-chips">
              {t('workflows.field.onDecline')}
              <Chip label={t('workflows.field.onDecline')} disabled={locked} value={n.onDecline} onChange={(v) => onChange({ onDecline: v })} options={onDecline} />
            </div>
            <div className="wf-chips">
              {t('workflows.field.expire')}
              <Chip label={t('workflows.field.expire')} disabled={locked} value={n.expireHours ?? 0} onChange={(h) => onChange({ expireHours: h || undefined })} options={[0, 1, 4, 24, 72, 168].map((h) => ({ value: h, label: h ? t('workflows.hours', { n: h }) : t('workflows.expire.never') }))} />
            </div>
          </div>
        </>
      );
    }
    case 'output': return (
      <>
        <div className="wf-panel">
          <Head icon={TARGET_ICON[n.target] ?? Bell} mark={TARGET_ICON[n.target] ? undefined : <ServiceMark kind={n.target as MessageKind} size={14} />} tone="blue" title={t(`workflows.target.${n.target}`)} label={t('workflows.field.sendTo')}
            options={WORKFLOW_OUTPUT_TARGETS.map((v) => ({ value: v, label: t(`workflows.target.${v}`), leading: TARGET_ICON[v] ? <Icon icon={TARGET_ICON[v]} size={16} /> : <ServiceMark kind={v as MessageKind} /> }))} value={n.target} onPick={(target) => onChange({ target } as Patch)} disabled={locked} />
          {n.target === 'notify' ? (
            <label className="wf-field-row">
              <span>{t('workflows.field.title')}</span>
              <input aria-label={t('workflows.field.title')} className="wf-input" value={n.title} readOnly={locked} placeholder={t('workflows.ph.title')} onChange={(e) => onChange({ title: e.target.value })} />
            </label>
          ) : <SendRows node={n} locked={locked} onChange={onChange} />}
        </div>
        {n.action === 'react' && n.target !== 'notify' && n.target !== 'file' && n.target !== 'chat' ? null : (
          <div className="wf-panel">
            <Text label={t('workflows.field.message')} rows={1} value={n.message} locked={locked} placeholder={t('workflows.ph.message')} onChange={(message) => onChange({ message })} />
          </div>
        )}
      </>
    );
    case 'condition':
    case 'unknown': return null;
    case 'wait': return (
      <div className="wf-panel">
        <div className="wf-chips">
          {t('workflows.field.wait')}
          <Chip label={t('workflows.field.wait')} disabled={locked} value={n.minutes} onChange={(minutes) => onChange({ minutes })} scroll
            options={[...new Set([1, 5, 15, 30, 60, 240, 1440, 10080, n.minutes])].sort((a, b) => a - b).map((m) => ({ value: m, label: m % 1440 === 0 ? t('workflows.days', { n: m / 1440 }) : m % 60 === 0 ? t('workflows.hours', { n: m / 60 }) : t('workflows.minutes', { n: m }) }))} />
        </div>
      </div>
    );
  }
}

/** an agent step: its task with {} to put a value in, its bot, and the model that bot runs on */
function AgentBody({ node: n, bots, locked, nodes, edges, onChange }: { node: Extract<WorkflowNode, { kind: 'agent' }>; bots: Bot[]; locked: boolean; nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[]; onChange: (p: Patch) => void }) {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const bot = bots.find((b) => b.id === n.botId);
  const agent = useStore((s) => (bot ? s.providers.find((p) => p.id === bot.providerId) : undefined));
  const model = useStore((s) => (bot && agent ? s.catalogs[agent.id]?.models.find((m) => m.id === (bot.modelId ?? s.catalogs[agent.id]?.defaultModelId)) : undefined));
  const options: { value: string; label: string; leading?: ReactNode }[] = [
    ...(n.botId && !bot ? [{ value: n.botId, label: t('workflows.botGone') }] : []),
    ...(!n.botId ? [{ value: '', label: t('workflows.pickBot') }] : []),
    ...bots.map((b) => ({ value: b.id, label: b.name, leading: <BotAvatar bot={b} size={18} still /> })),
  ];
  return (
    <div className="wf-panel min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col">
        <textarea ref={field} aria-label={t('workflows.field.task')} value={n.task} readOnly={locked} placeholder={t('workflows.ph.task')} onChange={(e) => onChange({ task: e.target.value })} rows={4} className="wf-text min-h-0 flex-1" />
        <div className="flex items-center gap-1 px-2.5 pb-1">
          <span className="flex-1" />
          {!locked ? (
            <InsertMenu node={n} nodes={nodes} edges={edges} onInsert={(k) => insertAt(field, n.task, k, (task) => onChange({ task }))} />
          ) : null}
        </div>
        <div className="flex h-11 items-center gap-2 px-3">
          <Menu
            align="start"
            anchorClassName="shrink-0"
            label={t('workflows.field.agent')}
            items={options.map((o) => ({ label: o.label, leading: o.leading, current: o.value === (n.botId ?? ''), checked: o.value === (n.botId ?? ''), onSelect: () => onChange({ botId: o.value || undefined }) }))}
            trigger={(p) => (
              <button {...p} type="button" aria-label={t('workflows.field.agent')} disabled={locked} data-gone={!bot && !!n.botId} className="wf-pick shrink-0">
                {bot ? <BotAvatar bot={bot} size={18} still /> : null}
                <span className="truncate">{bot?.name ?? (n.botId ? t('workflows.botGone') : t('workflows.pickBot'))}</span>
                {!locked ? <Icon icon={ChevronDown} size={13} className="shrink-0 text-[var(--wf-muted)]" /> : null}
              </button>
            )}
          />
          <span className="min-w-2 flex-1" />
          {agent ? (
            <span className="flex min-w-0 items-center gap-1.5 text-copy text-[var(--wf-fg)]">
              <ModelGlyph agent={agent} model={{ id: model?.id ?? bot?.modelId, name: model?.name }} size={14} className="shrink-0" />
              <span className="truncate">{model?.name ? `${agent.name}/${model.name}` : agent.name}</span>
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- the trigger */

type Often = 'hourly' | 'daily' | 'monthly' | 'custom';
const oftenOf = (s: SchedState): Often => (s.freq === 'weekdays' || s.freq === 'days' ? 'daily' : s.freq);
/** Monday first, as cron numbers them (Sunday 0) */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const dayName = (d: number) => dateFormat(document.documentElement.lang || [], { weekday: 'short' }).format(new Date(2026, 0, 4 + d));
const timeName = (v: string) => {
  const [h, m] = v.split(':').map(Number);
  return dateFormat(document.documentElement.lang || [], { hour: '2-digit', minute: '2-digit' }).format(new Date(2026, 0, 1, h ?? 0, m ?? 0));
};

/** the chips' state once the saved schedule is `saved`: as they are when they already say it, else read from it */
export function schedFollowing(sched: SchedState, saved: string | null): SchedState {
  return saved === null || cronOf(sched) === saved ? sched : schedFrom(saved);
}

function TriggerBody({ node: n, locked, onChange }: { node: Extract<WorkflowNode, { kind: 'trigger' }>; locked: boolean; onChange: (p: Patch) => void }) {
  const t = useT();
  const saved = n.trigger.type === 'schedule' ? n.trigger.cron : null;
  const [sched, setSched] = useState<SchedState>(() => (saved !== null ? schedFrom(saved) : DEFAULT_SCHED));
  // the chips follow the saved schedule when it changes from elsewhere (undo, the chat's bot, a version brought back)
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    const next = schedFollowing(sched, saved);
    if (next !== sched) setSched(next);
  }
  const patch = (p: Partial<SchedState>) => {
    const next = { ...sched, ...p };
    setSched(next);
    const cron = cronOf(next);
    if (cron) onChange({ trigger: { type: 'schedule', cron } } as Patch);
  };
  const pick = (type: string) => onChange({ trigger: type === 'manual' || MESSAGE_KINDS.includes(type as MessageKind) ? { type } : { type: 'schedule', cron: cronOf(sched) ?? cronOf(DEFAULT_SCHED)! } } as Patch);
  const tr = n.trigger;
  const scheduled = tr.type === 'schedule';
  const name = (type: string) => (type === 'schedule' ? t('workflows.schedule') : t(`workflows.trigger.${type}`));
  const brand = tr.type === 'telegram' || tr.type === 'slack' || tr.type === 'discord';
  return (
    <div className="wf-panel">
      <Head icon={scheduled ? CalendarClock : tr.type === 'message' ? MessageSquareText : Hand} mark={brand ? <ServiceMark kind={tr.type} size={14} /> : undefined} tone={scheduled ? 'orange' : tr.type === 'message' ? 'blue' : undefined} title={name(tr.type)} label={t('workflows.field.type')}
        options={(['schedule', 'manual', ...MESSAGE_KINDS] as const).map((v) => ({ value: v, label: name(v), leading: v === 'schedule' ? <Icon icon={CalendarClock} size={16} /> : v === 'manual' ? <Icon icon={Hand} size={16} /> : <ServiceMark kind={v} /> }))} value={tr.type} onPick={pick} disabled={locked} />
      {scheduled ? <ScheduleChips sched={sched} locked={locked} onPatch={patch} /> : null}
      {tr.type === 'schedule' ? <NextRun cron={tr.cron} /> : null}
      {tr.type !== 'schedule' && tr.type !== 'manual' ? <MessageWatch trigger={tr} locked={locked} onChange={(trigger) => onChange({ trigger } as Patch)} /> : null}
    </div>
  );
}

/** how often, on which days and at what time, each a chip: Daily on Every day at 08:00 */
function ScheduleChips({ sched, locked, onPatch }: { sched: SchedState; locked: boolean; onPatch: (p: Partial<SchedState>) => void }) {
  const t = useT();
  const often = oftenOf(sched);
  const times = [...new Set([...Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`), sched.time])].sort();
  const daysLabel = sched.freq === 'weekdays' ? t('routines.freq.weekdays') : sched.freq === 'days' ? WEEK.filter((d) => sched.days.includes(d)).map(dayName).join(', ') : t('workflows.sched.everyDay');
  const toggle = (d: number) => {
    const base = sched.freq === 'days' ? sched.days : sched.freq === 'weekdays' ? [1, 2, 3, 4, 5] : WEEK;
    const days = base.includes(d) ? base.filter((x) => x !== d) : [...base, d];
    onPatch(days.length === 7 || !days.length ? { freq: 'daily' } : { freq: 'days', days });
  };
  const time = <Chip label={t('routines.dialog.time')} disabled={locked} value={sched.time} onChange={(v) => onPatch({ time: v })} scroll options={times.map((v) => ({ value: v, label: timeName(v) }))} />;
  return (
    <div className="wf-chips">
      <Chip label={t('routines.dialog.howOften')} disabled={locked} value={often} onChange={(v) => onPatch(v === 'daily' ? { freq: sched.freq === 'weekdays' || sched.freq === 'days' ? sched.freq : 'daily' } : v === 'custom' ? { freq: 'custom', cron: cronOf(sched) ?? sched.cron } : { freq: v })}
        options={[{ value: 'hourly', label: t('routines.freq.hourly') }, { value: 'daily', label: t('workflows.sched.daily') }, { value: 'monthly', label: t('routines.freq.monthly') }, { value: 'custom', label: t('routines.freq.custom') }]} />
      {often === 'daily' ? (
        <>
          {t('workflows.sched.on')}
          <Menu align="start" label={t('routines.dialog.days')} items={[
            { label: t('workflows.sched.everyDay'), checked: sched.freq === 'daily', onSelect: () => onPatch({ freq: 'daily' }) },
            { label: t('routines.freq.weekdays'), checked: sched.freq === 'weekdays', onSelect: () => onPatch({ freq: 'weekdays' }) },
            'separator',
            ...WEEK.map((d) => ({ label: dayName(d), checked: sched.freq === 'daily' || (sched.freq === 'weekdays' ? d >= 1 && d <= 5 : sched.days.includes(d)), onSelect: () => toggle(d) })),
          ]} trigger={(p) => <button {...p} type="button" aria-label={t('routines.dialog.days')} disabled={locked} className="wf-chip">{daysLabel}</button>} />
          {t('routines.dialog.at')}
          {time}
        </>
      ) : often === 'hourly' ? (
        <>
          {t('routines.dialog.atMinute')}
          <Chip label={t('routines.dialog.minutePast')} disabled={locked} value={sched.minute} onChange={(minute) => onPatch({ minute })} scroll options={Array.from({ length: 12 }, (_, i) => ({ value: i * 5, label: `:${String(i * 5).padStart(2, '0')}` }))} />
        </>
      ) : often === 'monthly' ? (
        <>
          {t('routines.dialog.onDay')}
          <Chip label={t('routines.dialog.dayOfMonth')} disabled={locked} value={sched.day} onChange={(day) => onPatch({ day })} scroll options={Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} />
          {t('routines.dialog.at')}
          {time}
        </>
      ) : (
        <input aria-label={t('routines.dialog.cron')} className="wf-chip font-mono" value={sched.cron} readOnly={locked} onChange={(e) => onPatch({ cron: e.target.value })} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------ the answers */

function Answer({ onAnswer }: { onAnswer: (approve: boolean, note?: string) => void }) {
  const t = useT();
  const [note, setNote] = useState('');
  return (
    <div className="flex items-center gap-1.5">
      <input aria-label={t('workflows.note')} className="wf-input wf-panel flex-1 px-3" value={note} placeholder={t('workflows.ph.note')} onChange={(e) => setNote(e.target.value)} />
      <Tooltip label={t('workflows.decline')}><button type="button" aria-label={t('workflows.decline')} onClick={() => onAnswer(false, note)} className="grid size-control-sm place-items-center rounded-[8px] bg-[var(--wf-panel)] text-[var(--wf-fg-2)] hover:bg-[var(--wf-chip)]"><Icon icon={X} size={14} /></button></Tooltip>
      <Tooltip label={t('workflows.approve')}><button type="button" aria-label={t('workflows.approve')} onClick={() => onAnswer(true, note)} className="wf-cta size-control-sm"><Icon icon={Check} size={14} /></button></Tooltip>
    </div>
  );
}

function AnswerLine({ step: s }: { step: WorkflowStepRun }) {
  const t = useT();
  const ok = s.answer === 'approved';
  const time = s.endedAt ? new Date(s.endedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <div className={ok ? 'wf-ok' : 'wf-bad'}>
      <Icon icon={ok ? CheckCircle2 : XCircle} size={16} className="mt-0.5 shrink-0" />
      <span className="min-w-0">
        {ok ? t('workflows.approvedAt', { time }) : s.answer === 'expired' ? t('workflows.expiredStopped') : t('workflows.rejectedStopped')}
        {s.note ? <span className="block text-[var(--wf-fg-2)]">{s.note}</span> : null}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------- the result */

/** the step's newest result: what an output sent, in green; anything else under Result, a few lines (all once opened); a running agent step, what its bot is doing */
function Result({ node: n, step: s, live, bot }: { node: WorkflowNode; step?: WorkflowStepRun; live: boolean; bot?: Bot }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (n.kind === 'agent' && live && s?.status === 'running' && s.threadId) return <LiveStep threadId={s.threadId} bot={bot} />;
  const text = n.kind === 'output' ? s?.sent : n.kind === 'trigger' || n.kind === 'prompt' || n.kind === 'wait' || n.kind === 'approval' ? undefined : s?.output;
  const error = s?.status === 'failed' ? s.attempts.at(-1)?.error : undefined;
  if (error) return <div className="wf-bad"><Icon icon={XCircle} size={16} className="mt-0.5 shrink-0" /><span className="min-w-0">{error}</span></div>;
  if (!text) return null;
  if (n.kind === 'output') {
    return (
      <div className="wf-ok">
        <Icon icon={CheckCircle2} size={16} className="mt-0.5 shrink-0" />
        <span className="line-clamp-3 min-w-0 overflow-hidden">{text}</span>
      </div>
    );
  }
  return (
    <div className="wf-result">
      <div className="flex h-6 items-center gap-0.5">
        <span className="flex-1 text-copy font-medium text-[var(--wf-muted)]">{t('workflows.result')}</span>
        {s?.threadId ? <Tooltip label={t('workflows.openChat')}><button type="button" aria-label={t('workflows.openChat')} onClick={() => void openThread(s.threadId!)} className="wf-icon-btn"><Icon icon={ExternalLink} size={15} /></button></Tooltip> : null}
        <Tooltip label={t('workflows.copyResult')}><button type="button" aria-label={t('workflows.copyResult')} onClick={() => void navigator.clipboard.writeText(text)} className="wf-icon-btn"><Icon icon={Copy} size={15} /></button></Tooltip>
      </div>
      <div className="wf-result-text" data-clamp={!open} onDoubleClick={() => setOpen((o) => !o)}>{text}</div>
    </div>
  );
}
