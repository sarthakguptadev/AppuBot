/**
 * What's new: the update dialog. After an update the sidebar shows a card for the release's notes once; pressing it
 * opens the dialog, ✕ or closing the dialog counts as seen. The first time the app is loaded, in front and free of
 * other screens after an update, the dialog opens by itself (`useWhatsNewAutoOpen`; the card stays as the fallback).
 * The dialog shows one release: its header picture (`headerArt.ts`, with a stats card over it when the release has
 * one), its version, date and headline, and its features with an icon each; previous and next step through the
 * releases, All releases opens appu.bot/releases. Settings › What's new lists every release, the command palette
 * opens the dialog. What was seen is the app version kept in localStorage (this app's own, whichever computer is on
 * screen); onboarding records the version a new install starts on, so only updates are announced.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { create } from 'zustand';
import {
  DIALOG_FEATURES, WHATS_NEW_OPEN_DELAY_MS, compareVersions, notesFor, releaseDate, releaseHeadline, releaseNeighbours, releasesNewestFirst, whatsNewOpensNow, whatsNewToShow,
  type ReleaseIcon, type ReleaseNotes, type ReleaseStat,
} from '@appubot/chat-core';
import { siteUrl } from '@appubot/protocol';
import {
  AppsAdd, ArrowRight, ArrowUpRight, AudioLines, BarChart3, Bell, Bot, CalendarClock, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Clock, Cloud, CreditCard,
  Eraser, FileText, FolderOpen, Globe, House, ImageIcon, KeyRound, Laptop, MessageCircle, Search, Settings, ShieldCheck, Smartphone, Sparkles,
  Terminal, Users, VolumeHigh, VolumeOff, Wrench, X, Zap, type IconComponent,
} from '../../components/ui/icons';
import { Button, Dialog, Icon, Logo, cn, useDialogOpen, contextMenu } from '../../components/ui';
import { macSystemOf, useStore } from '../../lib/store';
import { native } from '../../lib/native';
import { useIsDark } from '../../lib/theme';
import { EASE_OUT } from '../../lib/motion';
import { SettingsCard, SettingsEmptyState, SettingsGroup } from '../settings/sections/shared';
import { useApprovalsOnScreen } from '../chat/approvalsOnScreen';
import { HEADER_GROUND, HEADER_H, HEADER_INK, HEADER_W, drawFallbackHeader, headerPicture } from './headerArt';
import { RELEASES } from './releases';
import { tn, useT } from '../../lib/i18n';
import rebrandFilm from './media/rebrand.mp4';

const SEEN_KEY = 'appubot.whatsNewSeen';
export const ALL_RELEASES_URL = siteUrl('/releases');

/**
 * The mocks show the newest notes as just installed: `?whatsnew=1` (or `auto`) opens them by itself as after an
 * update, `?whatsnew=card` leaves only the sidebar card, `?whatsnew=open` starts with the dialog up. `&wnv=<version>` picks another release, `&wnart=0` shows it
 * without its picture and `&wnstats=1` with a sample stats card (layout only: never real numbers).
 */
const PARAMS = (import.meta.env.DEV || import.meta.env.VITE_APPUBOT_MOCK === '1') && typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
const PREVIEW_MODE = PARAMS?.get('whatsnew') ?? null;
const PREVIEW = PREVIEW_MODE === '1' || PREVIEW_MODE === 'auto' || PREVIEW_MODE === 'card' || PREVIEW_MODE === 'open';
const AUTO_OPEN = PREVIEW_MODE !== 'card';
const PREVIEW_VERSION = PARAMS?.get('wnv') ?? null;
const PREVIEW_NO_ART = PARAMS?.get('wnart') === '0';
const SAMPLE_STATS: readonly ReleaseStat[] = [
  { value: '−58%', label: 'Sample stat', before: { label: 'Before', value: '48 s', share: 1 }, after: { label: 'After', value: '20 s', share: 0.42 } },
  { value: '3×', label: 'Another sample', before: { label: 'Before', value: '1 a minute', share: 0.33 }, after: { label: 'After', value: '3 a minute', share: 1 } },
];
const ALL = releasesNewestFirst(PARAMS?.get('wnstats') === '1' ? RELEASES.map((n) => (n.version === (PREVIEW_VERSION ?? RELEASES[0]?.version) ? { ...n, stats: SAMPLE_STATS } : n)) : RELEASES);
const installed = (): string => (PREVIEW ? PREVIEW_VERSION ?? ALL[0]?.version ?? '' : native().version);

function readSeen(): string | null {
  if (PREVIEW) return null;
  try { return localStorage.getItem(SEEN_KEY); } catch { return null; }
}

interface WhatsNewState {
  /** the notes the sidebar card announces (decided once per launch) */
  card: ReleaseNotes | undefined;
  /** the release the dialog shows; null while it is closed */
  view: string | null;
}

const useWhatsNew = create<WhatsNewState>()(() => {
  // the web build has no install to announce: a new version there is a page load, not an update
  const card = import.meta.env.VITE_APPUBOT_WEB === '1' && !PREVIEW ? undefined : whatsNewToShow(ALL, installed(), readSeen());
  return { card, view: PREVIEW_MODE === 'open' ? card?.version ?? null : null };
});

/** Counts this version's notes as seen and hides the card (onboarding calls it too: a new install isn't told what's new). */
export function markWhatsNewSeen(): void {
  try { localStorage.setItem(SEEN_KEY, installed()); } catch { /* storage off: it shows again next launch */ }
  useWhatsNew.setState({ card: undefined });
}

/** Opens the dialog on a release: this version's by default (the newest if this version has none). */
export function openWhatsNew(version?: string): void {
  const v = version ?? notesFor(ALL, installed())?.version ?? ALL[0]?.version;
  if (v) useWhatsNew.setState({ view: v });
}

/** Shown and focused: false while the window is hidden (a relaunch after an update, a login start) or behind others. */
export function useInFront(): boolean {
  const read = () => document.visibilityState === 'visible' && document.hasFocus();
  const [front, setFront] = useState(read);
  useEffect(() => {
    const update = () => setFront(read());
    update();
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return front;
}

let autoOpened = false;

/**
 * After an update, opens this version's notes by itself (the dialog the sidebar card opens) once the app is loaded,
 * in front and free of other screens for `WHATS_NEW_OPEN_DELAY_MS` (chat-core `whatsNewOpensNow`): not during a call
 * (voice mode, live calls too), nor while a bot's approval request is on screen. At most once per launch; closing it
 * marks the version seen like the card's, so it never comes back for this version.
 */
export function useWhatsNewAutoOpen(): void {
  const pending = useWhatsNew((s) => !!s.card) && AUTO_OPEN;
  const onboarded = useStore((s) => s.settings?.onboarded ?? false);
  const loaded = useStore((s) => s.hydrated && s.conn === 'connected');
  const inFront = useInFront();
  const dialog = useDialogOpen();
  const asking = useApprovalsOnScreen();
  const covered = useStore((s) => s.settingsSection !== null || s.quitPrompt !== null || s.modal !== null || s.voiceMode !== null || !!macSystemOf(s)?.update?.required);
  const ownOpen = useWhatsNew((s) => s.view !== null);
  const now = whatsNewOpensNow({ pending, onboarded, loaded, inFront, covered: covered || dialog || asking || ownOpen });
  useEffect(() => {
    if (!now || autoOpened) return;
    const t = window.setTimeout(() => {
      const card = useWhatsNew.getState().card;
      if (!card || autoOpened) return;
      autoOpened = true;
      useWhatsNew.setState({ view: card.version });
    }, WHATS_NEW_OPEN_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [now]);
}

export function WhatsNewCard() {
  const t = useT();
  const card = useWhatsNew((s) => s.card);
  const lead = card?.features[0];
  return (
    <AnimatePresence initial={false}>
      {card && lead ? (
        <motion.div
          key={card.version}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="shrink-0 px-2 pt-1.5"
        >
          <div
            className="group relative"
            onContextMenu={contextMenu([
              { label: t('whatsNew.see'), icon: ArrowRight, onSelect: () => useWhatsNew.setState({ view: card.version }) },
              { label: t('whatsNew.dismiss'), icon: X, onSelect: markWhatsNewSeen },
            ])}
          >
            <button
              type="button"
              onClick={() => useWhatsNew.setState({ view: card.version })}
              aria-label={t('whatsNew.cardAria', { title: lead.title })}
              className="no-drag flex w-full flex-col rounded-[14px] bg-[color-mix(in_srgb,var(--ab-fg)_3.5%,transparent)] px-3 pt-2.5 pb-3 pe-9 text-start shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_7%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] focus-visible:outline-none"
            >
              <span className="flex items-center gap-1.5 text-note font-medium text-[color-mix(in_srgb,var(--ab-fg)_46%,transparent)]">
                <Logo size={14} />
                {t('whatsNew.newIn')}
              </span>
              <span className="mt-1 text-ui font-medium tracking-ui text-fg">{lead.title}</span>
              <span className="mt-0.5 line-clamp-2 text-ui text-[color-mix(in_srgb,var(--ab-fg)_52%,transparent)]">{lead.summary ?? lead.description}</span>
              <span className="mt-2 flex items-center gap-1 text-ui font-medium text-fg">
                {t('whatsNew.see')}
                <Icon icon={ArrowRight} size={13} className="text-fg-2 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-fg" />
              </span>
            </button>
            <Button variant="ghost" size="icon-xs" icon={X} aria-label={t('whatsNew.dismiss')} onClick={markWhatsNewSeen} className="absolute top-2 end-2" />
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

const ICONS: Record<ReleaseIcon, IconComponent> = {
  home: House, settings: Settings, computer: Laptop, cloud: Cloud, phone: Smartphone, voice: AudioLines, chat: MessageCircle, apps: AppsAdd,
  bot: Bot, users: Users, bell: Bell, clock: Clock, card: CreditCard, shield: ShieldCheck, key: KeyRound, search: Search, globe: Globe,
  file: FileText, folder: FolderOpen, image: ImageIcon, terminal: Terminal, bolt: Zap, wrench: Wrench, sparkles: Sparkles, check: CircleCheck,
  eraser: Eraser, chart: BarChart3, routine: CalendarClock,
};

/**
 * A release's film, shown in the update dialog's header in place of its picture: it starts muted and loops, and the
 * button in its corner (or a click on the film) turns the sound on. Keyed by version, like the header pictures, and
 * shown only once that version is installed: notes are written ahead of their release, and an app before it shows
 * that release's stand-in (dev builds and the mocks show it).
 */
const FILMS: Readonly<Record<string, string>> = { '2026.1218.2': rebrandFilm };
export const releaseFilm = (version: string): string | undefined => {
  const film = FILMS[version];
  return film && (PREVIEW || import.meta.env.DEV || compareVersions(installed(), version) >= 0) ? film : undefined;
};

function ReleaseFilm({ src }: { src: string }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    v.muted = !muted;
    setMuted(!muted);
    if (v.paused) void v.play().catch(() => {});
  };
  return (
    <div className="relative isolate overflow-hidden rounded-[10px] bg-black shadow-[inset_0_0_0_1px_var(--ab-hairline)]" style={{ aspectRatio: '16 / 9' }}>
      <video ref={video} src={src} autoPlay muted loop playsInline preload="auto" onClick={toggle} className="absolute inset-0 -z-10 size-full cursor-pointer object-cover" />
      <button
        type="button"
        aria-label={muted ? t('whatsNew.soundOn') : t('whatsNew.soundOff')}
        onClick={toggle}
        className="absolute end-2.5 bottom-2.5 flex size-control items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-black/75"
      >
        <Icon icon={muted ? VolumeOff : VolumeHigh} size={16} />
      </button>
    </div>
  );
}

/** The release's header picture, or the drawn stand-in with its version; a stats card over either when it has stats. */
export function ReleaseArt({ notes, className }: { notes: ReleaseNotes; className?: string }) {
  const dark = useIsDark();
  const picture = PREVIEW_NO_ART ? undefined : headerPicture(notes.version, dark);
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (!picture && canvas.current) drawFallbackHeader(canvas.current, notes.version, dark);
  }, [picture, notes.version, dark]);
  const stats = notes.stats?.slice(0, 2) ?? [];
  return (
    <div
      className={cn('relative isolate overflow-hidden rounded-[10px] bg-[var(--wn-ground)] shadow-[inset_0_0_0_1px_var(--ab-hairline)]', className)}
      style={{ aspectRatio: `${HEADER_W} / ${HEADER_H}`, ['--wn-ground' as string]: dark ? HEADER_GROUND.dark : HEADER_GROUND.light }}
    >
      {picture
        ? <img src={picture} alt="" draggable={false} className="absolute inset-0 -z-10 size-full object-cover" />
        : <canvas ref={canvas} aria-hidden className="absolute inset-0 -z-10 size-full" />}
      {stats.length ? (
        <div className="absolute inset-x-[7%] top-1/2 flex -translate-y-1/2 rounded-card bg-[var(--ab-content)] py-3.5 shadow-[0_0_0_1px_var(--ab-hairline),0_12px_32px_-8px_rgba(0,0,0,.35)]">
          {stats.map((s, i) => <Stat key={i} stat={s} divider={i > 0} />)}
        </div>
      ) : !picture ? (
        <div className="absolute inset-x-0 top-[34%] flex -translate-y-1/2 flex-col items-center gap-2.5">
          <Logo size={30} />
          <span className="text-display leading-none font-semibold tracking-[-0.02em] tabular-nums" style={{ color: dark ? HEADER_INK.dark : HEADER_INK.light }}>{notes.version}</span>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ stat, divider }: { stat: ReleaseStat; divider: boolean }) {
  const bar = (b: ReleaseStat['before'], after: boolean) => (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2 text-note">
        <span className="text-muted">{b.label}</span>
        <span className="truncate font-medium text-fg tabular-nums">{b.value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
        <div className={cn('h-full rounded-full', after ? 'bg-[#ff7a1f]' : 'bg-[color-mix(in_srgb,var(--ab-fg)_28%,transparent)]')} style={{ width: `${Math.round(Math.min(1, Math.max(0.04, b.share)) * 100)}%` }} />
      </div>
    </div>
  );
  return (
    <div className={cn('flex min-w-0 flex-1 flex-col px-5', divider && 'shadow-[inset_.5px_0_0_var(--ab-hairline)]')}>
      <span className="text-display leading-none font-semibold tracking-[-0.03em] text-fg tabular-nums">{stat.value}</span>
      <span className="mt-1.5 truncate text-copy text-fg-2">{stat.label}</span>
      <div className="mt-2.5 flex flex-col gap-1.5">{bar(stat.before, false)}{bar(stat.after, true)}</div>
    </div>
  );
}

function Features({ notes, icons }: { notes: ReleaseNotes; icons?: boolean }) {
  if (!icons) {
    return (
      <ul className="flex flex-col gap-4">
        {notes.features.map((f) => (
          <li key={f.id} className="flex flex-col gap-0.5">
            <h3 className="text-copy font-medium text-fg">{f.title}</h3>
            <p className="text-copy text-fg-2">{f.description}</p>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className="flex flex-col gap-[18px]">
      {notes.features.slice(0, DIALOG_FEATURES).map((f) => (
        <li key={f.id} className="flex gap-3.5">
          <span aria-hidden className="ab-pill flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-surface-3 text-fg-2"><Icon icon={ICONS[f.icon ?? 'sparkles']} size={17} /></span>
          <div className="min-w-0 flex-1 pt-px">
            <h3 className="text-copy font-medium tracking-ui text-fg">{f.title}</h3>
            <p className="mt-0.5 line-clamp-2 text-copy text-fg-2">{f.summary ?? f.description}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The update dialog: one release, with previous and next; closing it counts the card's release as seen. */
export function WhatsNewDialog() {
  const t = useT();
  const view = useWhatsNew((s) => s.view);
  // keeps its content while it animates out
  const last = useRef(view);
  if (view) last.current = view;
  const release = ALL.find((n) => n.version === last.current);
  const { previous, next } = release ? releaseNeighbours(ALL, release.version) : {};
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [view]);

  const close = () => {
    if (useWhatsNew.getState().card) markWhatsNewSeen();
    useWhatsNew.setState({ view: null });
  };
  const go = (n?: ReleaseNotes) => { if (n) useWhatsNew.setState({ view: n.version }); };

  return (
    <Dialog
      open={!!view && !!release}
      onClose={close}
      size="md"
      hideClose
      label={t('whatsNew.title')}
      bodyClassName="flex flex-col overflow-hidden p-0 [scrollbar-gutter:auto]"
      footer={
        <div className="flex w-full flex-col gap-2.5">
          <Button variant="primary" size="md" className="w-full" onClick={close}>{t('whatsNew.gotIt')}</Button>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center">
            <div>
              {previous ? (
                <Button variant="ghost" size="sm" icon={ChevronLeft} aria-label={t('whatsNew.previous')} className="-ms-2 tabular-nums" onClick={() => go(previous)}>{previous.version}</Button>
              ) : null}
            </div>
            <Button variant="ghost" size="sm" iconRight={ArrowUpRight} onClick={() => void native().openExternal(ALL_RELEASES_URL)}>{t('whatsNew.allReleases')}</Button>
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" iconRight={ChevronRight} disabled={!next} className="-me-2" onClick={() => go(next)}>{t('whatsNew.next')}</Button>
            </div>
          </div>
        </div>
      }
    >
      {release ? (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={release.version}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.14, ease: EASE_OUT }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="shrink-0 p-3 pb-0">
              {releaseFilm(release.version) ? <ReleaseFilm src={releaseFilm(release.version)!} /> : <ReleaseArt notes={release} />}
            </div>
            <div className="shrink-0 px-6 pt-4 pb-3">
              <div className="flex items-baseline gap-2">
                <h2 className="text-title font-semibold tracking-ui text-fg tabular-nums">{release.version}</h2>
                <span className="text-ui text-muted">{releaseDate(release.version)}</span>
              </div>
              <p className="mt-0.5 text-copy text-fg-2">{releaseHeadline(release)}</p>
            </div>
            <div ref={scroller} data-autofocus tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-5 outline-none [mask-image:linear-gradient(to_bottom,black_calc(100%-28px),transparent)]">
              <Features notes={release} icons />
            </div>
          </motion.div>
        </AnimatePresence>
      ) : null}
    </Dialog>
  );
}

function ReleaseRow({ notes, defaultOpen, divider }: { notes: ReleaseNotes; defaultOpen: boolean; divider: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <li className={cn(divider && 'hairline-b')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 rounded-control py-2.5 text-start focus-visible:outline-none"
      >
        <Icon icon={ChevronRight} size={14} className={cn('shrink-0 text-muted transition-transform duration-200', open && 'rotate-90')} />
        <span className="text-copy font-medium text-fg">{releaseDate(notes.version)}</span>
        <span className="min-w-0 flex-1 truncate text-copy text-muted">{releaseHeadline(notes)}</span>
        <span className="shrink-0 text-note text-muted tabular-nums">{tn('whatsNew.count', notes.features.length)}</span>
      </button>
      {open ? <div className="pt-1 pb-4 ps-6"><Features notes={notes} /></div> : null}
    </li>
  );
}

/** how many releases the list shows until the rest are asked for */
const RECENT = 8;

/**
 * Settings › About › What's new: this version's header, which opens the update dialog, over the latest releases; the
 * list's last row brings every older one.
 */
export function WhatsNewSection() {
  const t = useT();
  const [all, setAll] = useState(false);
  const current = notesFor(ALL, installed()) ?? ALL[0];
  if (!current) return <SettingsEmptyState>{t('whatsNew.none')}</SettingsEmptyState>;
  const shown = all ? ALL : ALL.slice(0, RECENT);
  const more = shown.length < ALL.length;
  return (
    <SettingsGroup title={t('settings.page.whats-new')} bare>
      <div className="flex flex-col gap-4">
      <button
        type="button"
        onClick={() => openWhatsNew(current.version)}
        aria-label={t('whatsNew.cardAria', { title: releaseHeadline(current) })}
        className="group flex flex-col gap-3 rounded-card bg-[var(--ab-content)] p-2 pb-3 text-start shadow-[0_0_0_1px_var(--ab-hairline)] hover:bg-surface-2 focus-visible:outline-none"
      >
        <ReleaseArt notes={current} className="rounded-[10px]" />
        <span className="flex items-center gap-2 px-2">
          <span className="text-copy font-medium tracking-ui text-fg tabular-nums">{current.version}</span>
          <span className="min-w-0 flex-1 truncate text-copy text-muted">{releaseHeadline(current)}</span>
          <Icon icon={ArrowRight} size={14} className="shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-fg" />
        </span>
      </button>
      <SettingsCard>
        <ul className="flex flex-col px-3">
          {shown.map((n, i) => <ReleaseRow key={n.version} notes={n} divider={more || i < shown.length - 1} defaultOpen={false} />)}
          {more ? (
            <li>
              <button
                type="button"
                aria-expanded={false}
                onClick={() => setAll(true)}
                className="flex w-full items-center gap-2.5 rounded-control py-2.5 text-start text-copy text-muted hover:text-fg focus-visible:outline-none"
              >
                <Icon icon={ChevronDown} size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t('whatsNew.all')}</span>
              </button>
            </li>
          ) : null}
        </ul>
      </SettingsCard>
      </div>
    </SettingsGroup>
  );
}
