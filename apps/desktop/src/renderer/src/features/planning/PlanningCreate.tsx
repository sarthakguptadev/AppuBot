// Making a routine from the calendar: a card beside the day or hour picked, for any bot, with its schedule set to run
// once that day at the time picked (the next whole hour today, 9:00 on a later day). Saved on, the calendar shows it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Bot, Routine } from '@appubot/protocol';
import { Check, ChevronDown, X } from '../../components/ui/icons';
import { BotAvatar, Button, FIELD_CLASS, FIELD_HINT, FIELD_LABEL, FIELD_SHAPE, Icon, Input, MENU_ITEM, MENU_ITEM_IDLE, MODAL_SURFACE, Popover, SaidHere, Select, Switch, Textarea, Tooltip, cn, useSpot } from '../../components/ui';
import { rpc } from '../../lib/gateway';
import { byId, pushToast, setState, upsertBy } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { useScrollEdges } from '../../components/ui/scrollEdges';
import { RoutineOptions } from '../routines/RoutineOptions';
import { SchedulePicker } from '../routines/SchedulePicker';
import { DEFAULT_SENTENCE, dateValue, scheduleFields, type Sentence } from '../routines/scheduleSentence';
import { droppedSettings, localZone, startTime } from './plan';
import { featureUsed } from '../../lib/analytics';

/** where the card opens: the point (window coordinates) and the day, with the hour when one was picked */
export interface CreateAt { x: number; y: number; day: number; hour?: number }

const WIDTH = `min(${IS_WEB ? 480 : 400}px, calc(100vw - 32px))`;
const GAP = 8;
const EDGE = 16;
/** the bot last picked, kept while the app runs */
let lastBot: string | undefined;

/** what was typed in a card closed without saving (a click outside, Esc), there again in the next card; Cancel drops it */
export interface PlanDraft { name: string; prompt: string }
let draft: PlanDraft | null = null;

/** What a card leaves behind as it closes: nothing once saved or cancelled, or when nothing was typed. */
export function draftAfter(how: 'saved' | 'cancelled' | 'dismissed', name: string, prompt: string): PlanDraft | null {
  if (how !== 'dismissed' || (!name.trim() && !prompt.trim())) return null;
  return { name, prompt };
}

/** which bot runs it: a list with a search field over it */
function BotPicker({ bots, bot, onPick }: { bots: Bot[]; bot: Bot; onPick: (id: string) => void }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const query = q.trim().toLocaleLowerCase();
  const shown = query ? bots.filter((b) => b.name.toLocaleLowerCase().includes(query)) : bots;
  const pick = (id: string) => { onPick(id); setOpen(false); };
  // arrows move between the field and the rows
  const move = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const rows = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? Math.min(at + 1, rows.length - 1) : at - 1;
    if (next < 0) list.current?.parentElement?.querySelector('input')?.focus();
    else rows[next]?.focus();
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('prefs.usage.col.bot')}: ${bot.name}`}
        onClick={() => { setQ(''); setOpen((o) => !o); }}
        className={cn(FIELD_CLASS, FIELD_SHAPE, 'flex min-w-0 items-center gap-2 text-start')}
      >
        <BotAvatar bot={bot} size={18} still />
        <span className="min-w-0 flex-1 truncate">{bot.name}</span>
        <Icon icon={ChevronDown} size={14} className="shrink-0 text-muted" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={t('prefs.usage.col.bot')} className="w-[336px] p-[5px]">
        <div onKeyDown={move} className="flex min-h-0 flex-col gap-[5px]">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (shown[0]) pick(shown[0].id); } }}
            placeholder={t('planning.create.search')}
            aria-label={t('planning.create.search')}
            className={cn(FIELD_CLASS, 'h-8 w-full shrink-0 rounded-[7px] px-2.5')}
          />
          <div ref={list} role="listbox" aria-label={t('prefs.usage.col.bot')} className="max-h-[272px] overflow-y-auto overscroll-contain">
            {shown.map((b) => (
              <button key={b.id} type="button" role="option" aria-selected={b.id === bot.id} onClick={() => pick(b.id)} className={cn(MENU_ITEM, MENU_ITEM_IDLE)}>
                <BotAvatar bot={b} size={18} still />
                <span className="min-w-0 flex-1 truncate">{b.name}</span>
                {b.id === bot.id ? <Icon icon={Check} size={16} className="shrink-0 text-fg-2" /> : null}
              </button>
            ))}
            {shown.length ? null : <p className="px-2.5 py-2 text-copy text-muted">{t('planning.create.noBots')}</p>}
          </div>
        </div>
      </Popover>
    </>
  );
}

/** a labelled pick of one of a few answers */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className={FIELD_LABEL}>{label}</span>
      <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    </div>
  );
}

export function CreateCard({ at, bots, now, onClose }: { at: CreateAt; bots: Bot[]; now: number; onClose: () => void }) {
  const t = useT();
  const panel = useRef<HTMLFormElement | null>(null);
  const [scroller] = useScrollEdges();
  const setPanel = useCallback((el: HTMLFormElement | null) => { panel.current = el; scroller(el); }, [scroller]);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [botId, setBotId] = useState(() => (lastBot && bots.some((b) => b.id === lastBot) ? lastBot : bots[0]!.id));
  const bot = bots.find((b) => b.id === botId) ?? bots[0]!;
  const [name, setName] = useState(() => draft?.name ?? '');
  const [prompt, setPrompt] = useState(() => draft?.prompt ?? '');
  // kept as the card closes: what is typed, and how it closed (a save or Cancel leaves no draft)
  const typed = useRef({ name, prompt });
  typed.current = { name, prompt };
  const ended = useRef<'saved' | 'cancelled' | 'dismissed'>('dismissed');
  useEffect(() => () => { draft = draftAfter(ended.current, typed.current.name, typed.current.prompt); }, []);
  const [sched, setSched] = useState<Sentence>(() => {
    const d = new Date(at.day);
    return { ...DEFAULT_SENTENCE, kind: 'once', date: dateValue(at.day), weekday: d.getDay(), day: d.getDate(), month: d.getMonth() + 1, time: startTime(at.day, now, at.hour) };
  });
  const [onLimit, setOnLimit] = useState<'wait' | 'skip'>('wait');
  // a one-off runs once when the app opens after its time, unless picked otherwise
  const [missed, setMissed] = useState<'skip' | 'once' | null>(null);
  const onMissed = missed ?? (sched.kind === 'once' ? 'once' : 'skip');
  const [newThread, setNewThread] = useState(false);
  const [deliverTo, setDeliverTo] = useState<Routine['deliverTo']>('notify');
  const [more, setMore] = useState(false);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const said = useSpot('layer');
  const [failed, setFailed] = useState<string | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // beside the point, on its right unless there is more room on its left; inside the window
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const h = el.offsetHeight, w = el.offsetWidth;
      const vw = window.innerWidth, vh = window.innerHeight;
      const left = at.x + GAP + w <= vw - EDGE ? at.x + GAP : at.x - GAP - w;
      setPos({ left: Math.min(Math.max(left, EDGE), vw - EDGE - w), top: Math.min(Math.max(at.y, EDGE), Math.max(EDGE, vh - EDGE - h)) });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => { ro.disconnect(); window.removeEventListener('resize', place); };
  }, [at.x, at.y]);

  // Esc closes it (a menu open in it takes its own Esc first); focus goes back to where it was
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest?.('[role="menu"],[role="listbox"]')) return;
      // a panel opened from the card (a time, a day, a date) takes its own Esc
      if ([...document.querySelectorAll('[role="dialog"]')].some((d) => d !== panel.current && !d.contains(panel.current))) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      // back to the opener, unless the person has since put focus somewhere else
      const now = document.activeElement;
      const lost = !now || now === document.body || !!panel.current?.contains(now);
      if (lost && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const fields = scheduleFields(sched);
  const noName = !name.trim();
  const noPrompt = !prompt.trim();

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    setTried(true);
    if (noName || noPrompt || !fields) return;
    setSaving(true);
    setFailed(null);
    const zone = localZone();
    const sent = { ...fields, onMissed, newThread, ...(fields.once == null ? { onLimit } : {}) };
    let res: Routine;
    try {
      res = await rpc('routines.create', { botId: bot.id, name: name.trim(), prompt: prompt.trim(), ...sent, ...(zone ? { timeZone: zone } : {}), deliverTo, enabled: true });
    } catch (e) {
      setSaving(false);
      setFailed(e instanceof Error && e.message ? e.message : t('routines.error.create'));
      return;
    }
    setSaving(false);
    featureUsed('planning');
    pushDone({ title: t('routines.created'), level: 'success' });
    if (droppedSettings(sent, res)) pushToast({ title: t('planning.create.older'), level: 'warning' });
    setState((s) => ({ routines: upsertBy(s.routines, res, byId) }));
    ended.current = 'saved';
    close.current();
  };

  // a right-click outside: the card closes, and opens again on the day or hour under the pointer when that takes one
  const moveTo = (shield: HTMLElement, x: number, y: number) => {
    const under = document.elementsFromPoint(x, y).find((el) => el !== shield && !panel.current?.contains(el));
    close.current();
    under?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  };

  const caption = (on: boolean, text: string) => (on ? <span className="text-note text-danger">{text}</span> : null);
  const label = FIELD_LABEL;

  const scheduleField = (
    <div className="flex flex-col gap-1.5">
      <span className={label}>{t('routines.dialog.schedule')}</span>
      <SchedulePicker value={sched} onChange={setSched} />
    </div>
  );
  const promptField = (
    <label className="flex flex-col gap-1.5">
      <span className={label}>{t('routines.dialog.prompt')}</span>
      <Textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        maxLength={100_000}
        minRows={3}
        maxHeight={180}
        placeholder={t('routines.dialog.promptPlaceholder')}
        aria-invalid={tried && noPrompt}
      />
      {caption(tried && noPrompt, t('planning.create.needPrompt')) ?? (IS_WEB ? <span className={FIELD_HINT}>{t('routines.dialog.promptHint')}</span> : null)}
    </label>
  );

  return createPortal(
    <>
      {/* a click anywhere outside only closes the card */}
      <div aria-hidden className="fixed inset-0 z-[58]" onMouseDown={(e) => { if (e.button === 0) { e.preventDefault(); close.current(); } }} onContextMenu={(e) => { e.preventDefault(); moveTo(e.currentTarget, e.clientX, e.clientY); }} />
      <form
        ref={setPanel}
        {...said.here}
        role="dialog"
        aria-label={t('routines.new')}
        onSubmit={(e) => void submit(e)}
        style={pos ? { top: pos.top, left: pos.left, width: WIDTH } : { top: -9999, left: -9999, width: WIDTH }}
        className={cn(MODAL_SURFACE, 'plan-set ab-pop no-drag fixed z-[59] flex flex-col', IS_WEB ? 'ab-dialog-body max-h-[calc(100vh-32px)] gap-5 py-5 ps-6 pe-[calc(var(--spacing)*6-var(--ab-bar,0px))]' : 'max-h-[min(720px,calc(100vh-32px))] gap-4 overflow-y-auto p-5')}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-title font-semibold tracking-ui text-fg">{t('routines.new')}</h2>
          <Tooltip label={t('common.cancel')}>
            <Button variant="ghost" size={IS_WEB ? 'icon-sm' : 'icon-xs'} icon={X} aria-label={t('common.cancel')} className={cn(IS_WEB && '-my-1.5 -me-3')} onClick={() => { ended.current = 'cancelled'; close.current(); }} />
          </Tooltip>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={label}>{t('prefs.usage.col.bot')}</span>
          <BotPicker bots={bots} bot={bot} onPick={(id) => { lastBot = id; setBotId(id); }} />
        </div>
        <label className="flex flex-col gap-1.5">
          <span className={label}>{t('routines.dialog.name')}</span>
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder={t('routines.dialog.namePlaceholder')}
            aria-invalid={tried && noName}
          />
          {caption(tried && noName, t('planning.create.needName'))}
        </label>
        {IS_WEB ? (
          <>
            {promptField}
            {scheduleField}
            <RoutineOptions
              options={{ deliverTo, onLimit, onMissed, newThread }}
              onChange={(o) => {
                if (o.deliverTo) setDeliverTo(o.deliverTo);
                if (o.onLimit) setOnLimit(o.onLimit);
                if (o.onMissed) setMissed(o.onMissed);
                if (o.newThread !== undefined) setNewThread(o.newThread);
              }}
              once={sched.kind === 'once'}
              more={more}
              onMore={setMore}
            />
          </>
        ) : (
          <>
            {scheduleField}
            {promptField}
            {sched.kind === 'once' ? null : (
              <Choice label={t('planning.create.onLimit')} value={onLimit} onChange={setOnLimit} options={[
                { value: 'wait', label: t('planning.create.onLimit.wait') },
                { value: 'skip', label: t('planning.create.onLimit.skip') },
              ]} />
            )}
            <Choice label={t('planning.create.onMissed')} value={onMissed} onChange={setMissed} options={[
              { value: 'skip', label: t('planning.create.onMissed.skip') },
              { value: 'once', label: t('planning.create.onMissed.once') },
            ]} />
            <div className="flex items-center justify-between gap-3">
              <span className={label}>{t('planning.create.newThread')}</span>
              <Switch checked={newThread} onChange={setNewThread} label={t('planning.create.newThread')} />
            </div>
          </>
        )}
        <SaidHere spot={said} />
        {failed ? <p role="alert" className="text-note text-danger">{failed}</p> : null}
        {/* on the web in sight whatever scrolls above it, as a dialog's */}
        <div className={cn('flex items-center justify-end gap-2', IS_WEB && 'sticky -bottom-5 z-[1] -mt-3 -mb-5 bg-[var(--ab-content)] pt-3 pb-5')}>
          <Button variant="ghost" onClick={() => { ended.current = 'cancelled'; close.current(); }}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving}>{t('routines.dialog.create')}</Button>
        </div>
      </form>
    </>,
    document.body,
  );
}
