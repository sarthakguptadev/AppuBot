// Making a routine from the calendar: a card beside the day or hour picked, for any bot, with its schedule set to run
// once that day at the time picked (the next whole hour today, 9:00 on a later day). Saved on, the calendar shows it.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Bot, Routine } from '@appubot/protocol';
import { Check, ChevronDown, ChevronsUpDown, X } from '../../components/ui/icons';
import { BotAvatar, Button, FIELD_CLASS, Icon, MENU_ITEM, MENU_ITEM_IDLE, Menu, Popover, Spinner, Switch, Textarea, Tooltip, cn } from '../../components/ui';
import { rpc } from '../../lib/gateway';
import { byId, pushToast, setState, upsertBy } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { useT } from '../../lib/i18n';
import { SchedulePicker } from '../routines/SchedulePicker';
import { DEFAULT_SENTENCE, dateValue, scheduleFields, type Sentence } from '../routines/scheduleSentence';
import { droppedSettings, localZone, startTime } from './plan';
import { featureUsed } from '../../lib/analytics';

/** where the card opens: the point (window coordinates) and the day, with the hour when one was picked */
export interface CreateAt { x: number; y: number; day: number; hour?: number }

const WIDTH = 360;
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

const TRIGGER = 'plan-field';
const LABEL = 'plan-field-label';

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
        className={TRIGGER}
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
  const text = options.find((o) => o.value === value)?.label ?? '';
  return (
    <div className="flex flex-col gap-1.5">
      <span className={LABEL}>{label}</span>
      <Menu
        align="start"
        matchWidth
        anchorClassName="flex w-full"
        label={label}
        items={options.map((o) => ({ label: o.label, checked: o.value === value, onSelect: () => onChange(o.value) }))}
        trigger={(p) => (
          <button {...p} type="button" aria-label={`${label}: ${text}`} className={TRIGGER}>
            <span className="min-w-0 flex-1 truncate">{text}</span>
            <Icon icon={ChevronsUpDown} size={14} className="shrink-0 text-muted" />
          </button>
        )}
      />
    </div>
  );
}

export function CreateCard({ at, bots, now, onClose }: { at: CreateAt; bots: Bot[]; now: number; onClose: () => void }) {
  const t = useT();
  const panel = useRef<HTMLFormElement>(null);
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
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // beside the point, on its right unless there is more room on its left; inside the window
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const h = el.offsetHeight;
      const vw = window.innerWidth, vh = window.innerHeight;
      const left = at.x + GAP + WIDTH <= vw - EDGE ? at.x + GAP : at.x - GAP - WIDTH;
      setPos({ left: Math.min(Math.max(left, EDGE), vw - EDGE - WIDTH), top: Math.min(Math.max(at.y, EDGE), Math.max(EDGE, vh - EDGE - h)) });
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
      res = await rpc('routines.create', { botId: bot.id, name: name.trim(), prompt: prompt.trim(), ...sent, ...(zone ? { timeZone: zone } : {}), deliverTo: 'notify', enabled: true });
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

  const caption = (on: boolean, text: string) => (on ? <span className="plan-field-error">{text}</span> : null);
  const label = LABEL;

  return createPortal(
    <>
      {/* a click anywhere outside only closes the card */}
      <div aria-hidden className="fixed inset-0 z-[58]" onMouseDown={(e) => { if (e.button === 0) { e.preventDefault(); close.current(); } }} onContextMenu={(e) => { e.preventDefault(); moveTo(e.currentTarget, e.clientX, e.clientY); }} />
      <form
        ref={panel}
        role="dialog"
        aria-label={t('routines.new')}
        onSubmit={(e) => void submit(e)}
        style={pos ? { top: pos.top, left: pos.left, width: WIDTH } : { top: -9999, left: -9999, width: WIDTH }}
        className="plan-set plan-pop ab-pop no-drag fixed z-[59] flex max-h-[min(680px,calc(100vh-32px))] flex-col gap-3 overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="plan-pop-title">{t('routines.new')}</h2>
          <Tooltip label={t('common.cancel')}>
            <Button variant="ghost" size="icon-xs" icon={X} aria-label={t('common.cancel')} onClick={() => { ended.current = 'cancelled'; close.current(); }} />
          </Tooltip>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={label}>{t('prefs.usage.col.bot')}</span>
          <BotPicker bots={bots} bot={bot} onPick={(id) => { lastBot = id; setBotId(id); }} />
        </div>
        <label className="flex flex-col gap-1.5">
          <span className={label}>{t('routines.dialog.name')}</span>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder={t('routines.dialog.namePlaceholder')}
            aria-invalid={tried && noName}
            className={cn(FIELD_CLASS, 'h-9 rounded-[8px] px-3')}
          />
          {caption(tried && noName, t('planning.create.needName'))}
        </label>
        <div className="flex flex-col gap-1.5">
          <span className={label}>{t('routines.dialog.schedule')}</span>
          <SchedulePicker value={sched} onChange={setSched} />
        </div>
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
            className="rounded-[8px]"
          />
          {caption(tried && noPrompt, t('planning.create.needPrompt'))}
        </label>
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
        <div className="flex items-center justify-between gap-3 px-1">
          <span className="text-[length:var(--page-text-md)] font-medium">{t('planning.create.newThread')}</span>
          <Switch checked={newThread} onChange={setNewThread} label={t('planning.create.newThread')} />
        </div>
        {failed ? <p role="alert" className="plan-field-error">{failed}</p> : null}
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={() => { ended.current = 'cancelled'; close.current(); }} className="page-top-btn">
            {t('common.cancel')}
          </button>
          <button type="submit" aria-busy={saving} className="plan-cta h-8 px-3 text-[length:var(--page-text-md)]">
            {saving ? <Spinner size={13} /> : null}
            {t('routines.dialog.create')}
          </button>
        </div>
      </form>
    </>,
    document.body,
  );
}
