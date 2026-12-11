// Making a routine from the calendar: a card beside the day or hour picked, for any bot, with its schedule set to that
// weekday at the time picked (the next whole hour today, 9:00 on a later day). Saved on, the calendar shows it at once.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Bot, Routine } from '@appubot/protocol';
import { ChevronDown, X } from '../../components/ui/icons';
import { BotAvatar, Button, FIELD_CLASS, Icon, Menu, Spinner, Switch, Textarea, Tooltip, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { byId, setState, upsertBy } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { SchedulePicker } from '../routines/SchedulePicker';
import { DEFAULT_SENTENCE, cronOfSentence, type Sentence } from '../routines/scheduleSentence';
import { startTime } from './plan';

/** where the card opens: the point (window coordinates) and the day, with the hour when one was picked */
export interface CreateAt { x: number; y: number; day: number; hour?: number }

const WIDTH = 360;
const GAP = 8;
const EDGE = 16;
/** the bot last picked, kept while the app runs */
let lastBot: string | undefined;

export function CreateCard({ at, bots, now, onClose }: { at: CreateAt; bots: Bot[]; now: number; onClose: () => void }) {
  const t = useT();
  const panel = useRef<HTMLFormElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [botId, setBotId] = useState(() => (lastBot && bots.some((b) => b.id === lastBot) ? lastBot : bots[0]!.id));
  const bot = bots.find((b) => b.id === botId) ?? bots[0]!;
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sched, setSched] = useState<Sentence>(() => {
    const d = new Date(at.day);
    return { ...DEFAULT_SENTENCE, kind: 'weekly', weekday: d.getDay(), day: d.getDate(), month: d.getMonth() + 1, time: startTime(at.day, now, at.hour) };
  });
  const [notify, setNotify] = useState(true);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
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
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const schedule = cronOfSentence(sched);
  const noName = !name.trim();
  const noPrompt = !prompt.trim();

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    setTried(true);
    if (noName || noPrompt || !schedule) return;
    setSaving(true);
    setFailed(false);
    const res: Routine | undefined = await call(
      'routines.create',
      { botId: bot.id, name: name.trim(), prompt: prompt.trim(), schedule, deliverTo: notify ? 'notify' : 'thread', enabled: true },
      { errorTitle: t('routines.error.create'), success: t('routines.created') },
    );
    setSaving(false);
    if (!res) { setFailed(true); return; }
    setState((s) => ({ routines: upsertBy(s.routines, res, byId) }));
    close.current();
  };

  const caption = (on: boolean, text: string) => (on ? <span className="px-1 text-note text-danger">{text}</span> : null);
  const label = 'px-1 text-note font-medium text-fg-2';

  return createPortal(
    <>
      {/* a click anywhere outside only closes the card */}
      <div aria-hidden className="fixed inset-0 z-[58]" onMouseDown={(e) => { e.preventDefault(); close.current(); }} onContextMenu={(e) => { e.preventDefault(); close.current(); }} />
      <form
        ref={panel}
        role="dialog"
        aria-label={t('routines.new')}
        onSubmit={(e) => void submit(e)}
        style={pos ? { top: pos.top, left: pos.left, width: WIDTH } : { top: -9999, left: -9999, width: WIDTH }}
        className="glass-popover ab-pop squircle no-drag fixed z-[59] flex max-h-[min(680px,calc(100vh-32px))] flex-col gap-3 overflow-y-auto rounded-[12px] p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="px-1 text-copy font-semibold text-fg">{t('routines.new')}</h2>
          <Tooltip label={t('common.cancel')}>
            <Button variant="ghost" size="icon-xs" icon={X} aria-label={t('common.cancel')} onClick={() => close.current()} />
          </Tooltip>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={label}>{t('prefs.usage.col.bot')}</span>
          <Menu
            align="start"
            matchWidth
            anchorClassName="flex w-full"
            label={t('prefs.usage.col.bot')}
            items={bots.map((b) => ({ label: b.name, leading: <BotAvatar bot={b} size={18} still />, checked: b.id === bot.id, onSelect: () => { lastBot = b.id; setBotId(b.id); } }))}
            trigger={(p) => (
              <button
                {...p}
                type="button"
                aria-label={`${t('prefs.usage.col.bot')}: ${bot.name}`}
                className="squircle flex h-9 w-full items-center gap-2 rounded-[8px] px-2.5 text-start text-copy text-fg shadow-[inset_0_0_0_1px_var(--ab-border)] outline-none hover:bg-surface-2 aria-expanded:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
              >
                <BotAvatar bot={bot} size={18} still />
                <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                <Icon icon={ChevronDown} size={14} className="shrink-0 text-muted" />
              </button>
            )}
          />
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
        <div className="flex items-center justify-between gap-3 px-1">
          <span className="text-note font-medium text-fg-2">{t('routines.dialog.notify')}</span>
          <Switch checked={notify} onChange={setNotify} label={t('routines.dialog.notify')} />
        </div>
        {failed ? <p role="alert" className="px-1 text-note text-danger">{t('routines.error.create')}</p> : null}
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={() => close.current()} className="squircle ab-press inline-flex h-8 items-center rounded-[8px] px-3 text-ui font-semibold text-fg-2 outline-none hover:bg-surface-2 hover:text-fg active:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]">
            {t('common.cancel')}
          </button>
          <button type="submit" aria-busy={saving} className="squircle ab-press inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-ui font-semibold text-primary-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-primary)_84%,var(--ab-bg))] focus-visible:shadow-[0_0_0_2px_var(--ab-bg),0_0_0_4px_var(--ab-ring)]">
            {saving ? <Spinner size={13} /> : null}
            {t('routines.dialog.create')}
          </button>
        </div>
      </form>
    </>,
    document.body,
  );
}
