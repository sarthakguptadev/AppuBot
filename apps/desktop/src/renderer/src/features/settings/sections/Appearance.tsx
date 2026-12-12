// Settings › Appearance: the colour scheme as three preview tiles,
// the theme (packages/theme `palettes.ts`: the built-in ones and those designed here, by the person's bot) as a tile each,
// the app icon (the Dock's on macOS, the window's and taskbar's elsewhere: main/electron/appIcon.ts) as a tile each,
// what is behind the chat (a dithered wallpaper or a picture of the person's own, dimmed), the window's glass (macOS), how solid menus and the chat box are, and how chats read: maths, the send
// shortcut, 12/24-hour times, the empty chat's animated background, and whether a chat shows the bot's work as a trail.
// The scheme, the theme and the app icon are this computer's settings; everything else stays on this device (lib/appearance.ts).
import { APP_ICONS, type AppIcon, type Settings } from '@appubot/protocol';
import { DEFAULT_PALETTE, PALETTES, isBuiltInPalette, paletteOf, type Palette, type PaletteScheme } from '@appubot/theme';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Icon, Select, Switch, cn } from '../../../components/ui';
import { ImageIcon, X } from '../../../components/ui/icons';
import { GLASS_DEFAULT, GLASS_MAX, GLASS_MIN, SOLID_DEFAULT, appearance, useAppearancePrefs } from '../../../lib/appearance';
import { IS_WEB, MAC_WINDOW, shortcut } from '../../../lib/platform';
import { useStore } from '../../../lib/store';
import { useIsDark } from '../../../lib/theme';
import { machineParams, useLocale, useT } from '../../../lib/i18n';
import { animatedBackgroundTitle, appIconTitle, chatBackgroundTitle, chatShowsTitle, clockTitle, colorSchemeTitle, glassOpacityTitle, interfaceSizeTitle, mathTitle, sendShortcutTitle, shapeTitle, soundsTitle, themeTitle, tooltipsTitle } from '../nav';
import { INTERFACE_SIZES, useInterfaceSize } from '../interfaceSize';
import { Slider } from '../Slider';
import { updateMacSettings, useMacSetting } from '../../../lib/thisMac';
import { SectionLoading, SettingRow, SettingsCard, SettingsGroup, SettingsSegmented } from './shared';
import { DIM_MAX, DIM_MIN, WALLPAPERS, type ChatBackground, type Wallpaper } from '@appubot/chat-core';
import { drawChatBackground, wallpaperSource } from '../../chat/chatBackgroundCanvas';
import { clearChatPicture, pickChatPicture, useChatPictureState } from '../../../lib/chatPicture';
import { dismissToast, getState, macSettingsOf, pushToast } from '../../../lib/store';
import { playSound } from '../../../lib/sounds';
import defaultIcon from '../../../assets/app-icon.png';
import darkIcon from '../../../assets/app-icons/dark.png';
import christmasIcon from '../../../assets/app-icons/christmas.png';
import newYearIcon from '../../../assets/app-icons/newYear.png';

type Theme = Settings['theme'];
const NO_CUSTOM: readonly Palette[] = [];

/** A tile's tiny window in a theme's colours: a sidebar, a header line and two chat bubbles, the sent one in the accent. */
function Wireframe({ colors, dark }: { colors: PaletteScheme; dark: boolean }) {
  const ink = (pct: number) => ({ fill: `color-mix(in srgb, ${colors.ink} ${pct}%, transparent)` });
  const line = ink(dark ? 13 : 11);
  const bubble = dark ? { fill: colors.raised } : ink(8);
  // dark draws the accent a step down, so the tile doesn't glare
  const mine = { fill: dark ? `color-mix(in srgb, ${colors.accent} 79%, #000)` : colors.accent };
  return (
    <svg viewBox="0 0 120 72" aria-hidden className="block size-full" preserveAspectRatio="none">
      <rect width="120" height="72" fill={colors.page} />
      <rect width="34" height="72" fill={colors.side} />
      <rect x="6" y="9" width="20" height="4" rx="2" style={line} />
      <rect x="6" y="18" width="16" height="4" rx="2" style={line} />
      <rect x="6" y="27" width="18" height="4" rx="2" style={line} />
      <rect x="42" y="12" width="44" height="10" rx="5" style={bubble} />
      <rect x="74" y="28" width="38" height="10" rx="5" style={mine} />
      <rect x="42" y="44" width="56" height="10" rx="5" style={bubble} />
    </svg>
  );
}

/** A preview tile's frame: ringed in the accent when chosen. */
const tileFrame = (on: boolean): string => cn(
  'relative block aspect-[5/3] w-full overflow-hidden rounded-card border transition-[border-color,box-shadow]',
  on
    ? 'border-[var(--ab-accent)] shadow-[0_0_0_1px_var(--ab-accent)]'
    : 'border-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] group-hover:border-[color-mix(in_srgb,var(--ab-fg)_22%,transparent)]',
  'group-focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]',
);

/** A removed theme back where it was among the ones designed here (unless it is there again already). */
export function withThemeBack(custom: readonly Palette[], theme: Palette, at: number): Palette[] {
  if (custom.some((c) => c.id === theme.id)) return [...custom];
  const next = [...custom];
  next.splice(Math.min(Math.max(at, 0), next.length), 0, theme);
  return next;
}

/**
 * The themes as tiles, each drawn in its own colours for the scheme on screen; picking one repaints the app at once.
 * The ones designed here come last, by their names, with a button to remove them.
 */
function ThemeTiles({ value, custom, dark }: { value: string; custom: readonly Palette[]; dark: boolean }) {
  const t = useT();
  const nameOf = (p: Palette) => (!isBuiltInPalette(p.id) || p.id === DEFAULT_PALETTE ? p.name : t(`appearance.theme.${p.id}`));
  // gone at once, with Undo on a toast: back in its place, and on screen again if it was
  const remove = (p: Palette) => {
    const at = custom.findIndex((c) => c.id === p.id);
    const wasOn = p.id === value;
    void updateMacSettings({ customThemes: custom.filter((c) => c.id !== p.id), ...(wasOn ? { palette: DEFAULT_PALETTE } : {}) }).then((ok) => {
      if (!ok) return;
      const toast = `theme-removed-${p.id}`;
      pushToast({
        id: toast, title: t('appearance.theme.removed', { name: nameOf(p) }), level: 'info',
        actions: [{ label: t('dashboard.undo'), primary: true, onClick: () => {
          dismissToast(toast);
          const now = macSettingsOf(getState())?.customThemes ?? [];
          void updateMacSettings({ customThemes: withThemeBack(now, p, at), ...(wasOn ? { palette: p.id } : {}) });
        } }],
      });
    });
  };
  return (
    <div role="radiogroup" aria-label={themeTitle()} className="grid w-full grid-cols-4 gap-3">
      {[...PALETTES, ...custom].map((p) => {
        const on = p.id === value;
        const name = nameOf(p);
        return (
          <div key={p.id} className="relative min-w-0">
            <button
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={name}
              onClick={() => void updateMacSettings({ palette: p.id })}
              className="group flex w-full flex-col gap-2 text-start outline-none"
            >
              <span className={tileFrame(on)}><Wireframe colors={dark ? p.dark : p.light} dark={dark} /></span>
              <span className={cn('truncate text-copy', on ? 'font-medium text-fg' : 'text-fg-2')}>{name}</span>
            </button>
            {isBuiltInPalette(p.id) ? null : (
              <button
                type="button"
                aria-label={t('appearance.theme.remove', { name })}
                onClick={() => remove(p)}
                className="ab-pill absolute top-1 end-1 flex size-5 items-center justify-center rounded-md bg-[color:var(--ab-popover)] text-muted shadow-sm outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
              >
                <Icon icon={X} size={11} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const APP_ICON_ART: Record<AppIcon, string> = { default: defaultIcon, dark: darkIcon, christmas: christmasIcon, newYear: newYearIcon };

/** The app icons as tiles; picking one redraws the Dock's (macOS) or the window's and taskbar's icon at once. */
function AppIconTiles({ value }: { value: AppIcon }) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={appIconTitle()} className="grid w-full grid-cols-4 gap-3">
      {APP_ICONS.map((id) => {
        const on = id === value;
        const name = t(`appearance.appIcon.${id}`);
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={name}
            onClick={() => void updateMacSettings({ appIcon: id })}
            className="group flex min-w-0 flex-col gap-2 text-start outline-none"
          >
            <span className={cn(tileFrame(on), 'flex items-center justify-center bg-[color:var(--ab-surface-2)]')}>
              <img src={APP_ICON_ART[id]} alt="" draggable={false} className="size-14 drop-shadow-[0_1px_2px_rgba(0,0,0,0.16)]" />
            </span>
            <span className={cn('truncate text-copy', on ? 'font-medium text-fg' : 'text-fg-2')}>{name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** a wallpaper drawn small, dithered as in the chat with finer dots, so its picture reads in a tile */
function WallpaperPreview({ id, dark }: { id: Wallpaper; dark: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    void wallpaperSource(id, dark).then((picture) => {
      const canvas = ref.current;
      if (!live || !canvas) return;
      const { width, height } = canvas.getBoundingClientRect();
      drawChatBackground(canvas, width, height, window.devicePixelRatio || 1, { background: id, dark, dither: true, picture, dotPx: 1 });
    }, () => undefined);
    return () => { live = false; };
  }, [id, dark]);
  return <canvas ref={ref} aria-hidden className="block size-full [image-rendering:pixelated]" />;
}

/**
 * What is behind the chat: None (the page, as it was), the wallpapers and the person's own picture, as tiles.
 * The last tile picks a picture while there is none; after that it is the picture, with a button to remove it.
 */
function BackgroundTiles({ value, dark }: { value: ChatBackground; dark: boolean }) {
  const t = useT();
  const picture = useChatPictureState();
  const pick = () => {
    void pickChatPicture().catch(() => pushToast({ title: t('appearance.chatBackground.unreadable'), level: 'error' }));
  };
  const tile = (key: ChatBackground, name: string, art: ReactNode, onClick: () => void, extra?: ReactNode) => {
    const on = key === value && (key !== 'custom' || !!picture);
    return (
      <div key={key} className="relative min-w-0">
        <button
          type="button"
          role="radio"
          aria-checked={on}
          aria-label={name}
          onClick={onClick}
          className="group flex w-full flex-col gap-2 text-start outline-none"
        >
          <span className={tileFrame(on)}>{art}</span>
          <span className={cn('truncate text-copy', on ? 'font-medium text-fg' : 'text-fg-2')}>{name}</span>
        </button>
        {extra}
      </div>
    );
  };
  return (
    <div role="radiogroup" aria-label={chatBackgroundTitle()} className="grid w-full grid-cols-3 gap-3">
      {tile('none', t('appearance.chatBackground.none'), <span className="block size-full bg-content" />, () => appearance.setChatBackground('none'))}
      {WALLPAPERS.map((id) => tile(id, t(`appearance.chatBackground.${id}`), <WallpaperPreview id={id} dark={dark} />, () => appearance.setChatBackground(id)))}
      {picture
        ? tile(
          'custom', t('appearance.chatBackground.custom'),
          <img src={picture.url} alt="" draggable={false} className="block size-full object-cover" />,
          () => appearance.setChatBackground('custom'),
          <button
            type="button"
            aria-label={t('appearance.chatBackground.remove')}
            onClick={() => void clearChatPicture()}
            className="ab-pill absolute top-1 end-1 flex size-5 items-center justify-center rounded-md bg-[color:var(--ab-popover)] text-muted shadow-sm outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
          >
            <Icon icon={X} size={11} />
          </button>,
        )
        : tile('custom', t('appearance.chatBackground.choose'), <span className="flex size-full items-center justify-center bg-[color:var(--ab-surface-2)] text-muted"><Icon icon={ImageIcon} size={20} /></span>, pick)}
    </div>
  );
}

/** The mode tiles: System (half and half), Light and Dark, the chosen one ringed, in the theme on screen. */
function SchemeTiles({ value, palette }: { value: Theme; palette: Palette }) {
  const t = useT();
  const schemes: { value: Theme; label: string; aria: string }[] = [
    { value: 'system', label: t('common.system'), aria: t('appearance.scheme.followAria', machineParams()) },
    { value: 'light', label: t('appearance.scheme.light'), aria: t('appearance.scheme.lightAria') },
    { value: 'dark', label: t('appearance.scheme.dark'), aria: t('appearance.scheme.darkAria') },
  ];
  return (
    <div role="radiogroup" aria-label={colorSchemeTitle()} className="grid w-full grid-cols-3 gap-3">
      {schemes.map((s) => {
        const on = s.value === value;
        return (
          <button
            key={s.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={s.aria}
            onClick={() => void updateMacSettings({ theme: s.value })}
            className="group flex flex-col gap-2 text-start outline-none"
          >
            <span className={tileFrame(on)}>
              {s.value === 'system' ? (
                <>
                  <span className="absolute inset-0"><Wireframe colors={palette.light} dark={false} /></span>
                  <span className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]"><Wireframe colors={palette.dark} dark /></span>
                </>
              ) : (
                <Wireframe colors={s.value === 'dark' ? palette.dark : palette.light} dark={s.value === 'dark'} />
              )}
            </span>
            <span className={cn('text-copy', on ? 'font-medium text-fg' : 'text-fg-2')}>{s.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const SEND_KEYS = [
  { value: 'enter' as const, label: 'Enter' },
  { value: 'mod-enter' as const, label: shortcut('↵') },
];
export function AppearanceSection() {
  const t = useT();
  const loaded = useStore((s) => !!s.settings);
  // the colour scheme is this app's own (this Mac's setting), also with an AppuBot computer on screen
  const scheme = useMacSetting((s) => s.theme, 'system' as Theme);
  const prefs = useAppearancePrefs();
  const dark = useIsDark();
  const custom = useMacSetting((s) => s.customThemes, undefined) ?? NO_CUSTOM;
  const palette = paletteOf(useMacSetting((s) => s.palette, undefined), custom);
  const appIcon = useMacSetting((s) => s.appIcon, undefined) ?? 'default';
  if (!loaded) return <SectionLoading />;
  const glass = prefs.opacity ?? GLASS_DEFAULT;
  const solid = prefs.solid ?? SOLID_DEFAULT;
  // the bot's replies alone, or its work as a trail above them too (features/chat/WorkTrail.tsx)
  const shows = [
    { value: 'answers' as const, label: t('general.chatShows.answers') },
    { value: 'everything' as const, label: t('general.chatShows.everything') },
  ];
  const clocks = [
    { value: 'auto' as const, label: t('common.system') },
    { value: '12h' as const, label: t('appearance.clock.12') },
    { value: '24h' as const, label: t('appearance.clock.24') },
  ];

  return (
    <div className="space-y-6">
      <SettingsGroup title={colorSchemeTitle()} bare>
        <div className="pt-1"><SchemeTiles value={scheme} palette={palette} /></div>
      </SettingsGroup>

      <SettingsGroup title={themeTitle()} bare>
        <div className="pt-1"><ThemeTiles value={palette.id} custom={custom} dark={dark} /></div>
      </SettingsGroup>

      {IS_WEB ? null : (
        <SettingsGroup title={appIconTitle()} bare>
          <div className="pt-1"><AppIconTiles value={appIcon} /></div>
        </SettingsGroup>
      )}

      <SettingsGroup title={chatBackgroundTitle()} bare>
        <div className="pt-1"><BackgroundTiles value={prefs.chatBackground} dark={dark} /></div>
        {prefs.chatBackground !== 'none' ? (
          <SettingsCard className="mt-3">
            <SettingRow title={t('appearance.chatBackground.dim')}>
              <Slider label={t('appearance.chatBackground.dim')} min={DIM_MIN} max={DIM_MAX} value={prefs.chatBackgroundDim} onChange={(v) => appearance.setChatBackgroundDim(v)} />
              <span className="w-9 text-end text-copy leading-snug tabular-nums text-muted">{prefs.chatBackgroundDim}%</span>
            </SettingRow>
            {prefs.chatBackground === 'custom' ? (
              <SettingRow title={t('appearance.chatBackground.dither')}>
                <Switch label={t('appearance.chatBackground.dither')} checked={prefs.chatBackgroundDither} onChange={(v) => appearance.setChatBackgroundDither(v)} />
              </SettingRow>
            ) : null}
          </SettingsCard>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title={t('appearance.interface')}>
        {/* the desktop only shows through on macOS (vibrancy): elsewhere the window is solid, as is a browser tab */}
        {MAC_WINDOW ? (
          <>
            <SettingRow title={t('appearance.translucency')} description={t('appearance.translucency.desc')}>
              <Slider
                label={t('appearance.translucency')} min={GLASS_MIN} max={GLASS_MAX} value={glass} disabled={prefs.reduceTransparency}
                onChange={(v) => appearance.setOpacity(v)}
              />
              <span className="w-9 text-end text-copy leading-snug tabular-nums text-muted">{glass}%</span>
            </SettingRow>
            <SettingRow title={t('appearance.reduceTransparency')} description={t('appearance.reduceTransparency.desc')}>
              <Switch label={t('appearance.reduceTransparency')} checked={prefs.reduceTransparency} onChange={(v) => appearance.setReduceTransparency(v)} />
            </SettingRow>
          </>
        ) : null}
        <SettingRow title={glassOpacityTitle()} description={t('appearance.glassOpacity.desc')}>
          {prefs.solid !== null ? <Button size="xs" variant="ghost" className="text-muted" onClick={() => appearance.resetSolid()}>{t('common.reset')}</Button> : null}
          <Slider label={glassOpacityTitle()} min={0} max={100} value={solid} onChange={(v) => appearance.setSolid(v)} />
          <span className="w-9 text-end text-copy leading-snug tabular-nums text-muted">{solid}%</span>
        </SettingRow>
        <SettingRow title={shapeTitle()} description={t('appearance.shape.desc')}>
          <SettingsSegmented
            label={shapeTitle()}
            options={[{ value: 'round', label: t('appearance.shape.round') }, { value: 'squircle', label: t('appearance.shape.squircle') }]}
            value={prefs.shape}
            onChange={(v) => appearance.setShape(v)}
          />
        </SettingRow>
        {IS_WEB ? null : <InterfaceSizeRow />}
        <SettingRow title={tooltipsTitle()} description={t('appearance.tooltips.desc')}>
          <Switch label={tooltipsTitle()} checked={prefs.tooltips} onChange={(v) => appearance.setTooltips(v)} />
        </SettingRow>
        <SettingRow title={soundsTitle()} description={t('appearance.sounds.desc')}>
          <Switch label={soundsTitle()} checked={prefs.sounds} onChange={(v) => { appearance.setSounds(v); if (v) playSound('select', true); }} />
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t('appearance.chats')}>
        <SettingRow
          title={chatShowsTitle()}
          description={prefs.workTrail ? t('general.chatShows.everything.desc') : t('general.chatShows.answers.desc')}
        >
          <SettingsSegmented
            label={chatShowsTitle()} options={shows} value={prefs.workTrail ? 'everything' : 'answers'}
            onChange={(v) => appearance.setWorkTrail(v === 'everything')}
          />
        </SettingRow>
        <SettingRow title={mathTitle()} description={t('appearance.math.desc')}>
          <Switch label={mathTitle()} checked={prefs.math} onChange={(v) => appearance.setMath(v)} />
        </SettingRow>
        <SettingRow
          title={sendShortcutTitle()}
          description={prefs.sendKey === 'enter' ? t('appearance.sendShortcut.enter') : t('appearance.sendShortcut.mod', { shortcut: shortcut('↵') })}
        >
          <SettingsSegmented label={sendShortcutTitle()} options={SEND_KEYS} value={prefs.sendKey} onChange={(k) => appearance.setSendKey(k)} />
        </SettingRow>
        <SettingRow title={clockTitle()} description={t('appearance.clock.desc')}>
          <SettingsSegmented label={clockTitle()} options={clocks} value={prefs.clock} onChange={(c) => appearance.setClock(c)} />
        </SettingRow>
        <SettingRow title={animatedBackgroundTitle()} description={t('appearance.animatedBackground.desc')}>
          <Switch label={animatedBackgroundTitle()} checked={prefs.animatedBackground} onChange={(v) => appearance.setAnimatedBackground(v)} />
        </SettingRow>
      </SettingsGroup>
    </div>
  );
}

/** The window's zoom (the View menu's zoom too), as a size from the list. */
function InterfaceSizeRow() {
  useT();
  const locale = useLocale();
  const [size, setSize] = useInterfaceSize();
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  return (
    <SettingRow title={interfaceSizeTitle()}>
      <Select aria-label={interfaceSizeTitle()} fit value={size} onChange={(e) => setSize(Number(e.target.value))}>
        {INTERFACE_SIZES.map((s) => <option key={s} value={s}>{percent.format(s / 100)}</option>)}
      </Select>
    </SettingRow>
  );
}
