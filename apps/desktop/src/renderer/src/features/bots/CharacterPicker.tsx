/**
 * A bot's look, picked from the avatar in the side panel (a popover: features/bots/BotHero.tsx): what it wears, a
 * built-in shape or a custom character from the computer's library (`characters.*`, chat-core characters.ts) drawn by
 * the bot's own agent (Generate) or a photo cropped round (Image), plus what it wears on top (an accessory, where the
 * computer takes them) and the colour. Each tab shows only what changes it: Generate keeps the colour (the drawings
 * take it), a photo takes neither. Every pick applies at once, so the avatar above the popover is the preview. Saved characters rename or delete from their right-click, in place. A computer that predates characters
 * gets the shapes only.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type WheelEvent } from 'react';
import { IMAGE_SOURCE_MAX, isHeic } from '@appubot/chat-core';
import { BotAccessory, BotShape, botAccessoriesOf, botShapesOf, CHARACTER_NAME_MAX, CHARACTER_PHOTO_BYTES, CHARACTER_PHOTO_PX, CHARACTER_PROMPT_MAX, newId, type Character, type CharacterDraft } from '@appubot/protocol';
import { AlertTriangle, Image, Pencil, Sparkles, X } from '../../components/ui/icons';
import { PanelTabs } from '../../components/ui/PanelTabs';
import { BotAvatar, Button, FIELD_CLASS, FIELD_SHAPE, Icon, Input, SETTINGS_CARD, cn } from '../../components/ui';
import { fadeStyle, useScrollEdges } from '../../components/ui/scrollEdges';
import { rememberCharacterPhoto } from '../../lib/characterPhotos';
import { GatewayError, errorMessage, rpc } from '../../lib/gateway';
import { native } from '../../lib/native';
import { setState, useStore } from '../../lib/store';
import { Slider } from '../settings/Slider';
import { shapeLabel } from './botForm';
import { IDEA_FIGURES } from './ideaFigures';
import { ColourRow, WearRow } from './LookRows';
import { LookTile } from './LookTile';
import { t, tn, useT } from '../../lib/i18n';


export interface Look { shape: BotShape; characterId: string; color: string; /** what it wears; '' nothing */ accessory: BotAccessory | '' }
export type LookTab = 'bot' | 'generate' | 'image';
type Tab = LookTab;
/** the look pickers' switcher (New bot, the side panel's avatar): the side panel's own tabs */
export const LOOK_TABS = (): { id: LookTab; label: string }[] => [{ id: 'bot', label: t('bots.look.tab.shapes') }, { id: 'generate', label: t('bots.look.tab.generate') }, { id: 'image', label: t('bots.look.tab.image') }];

/** How long Generate may take on the computer (its own limit is 90 s), with room for the trip. */
const GENERATE_WAIT_MS = 110_000;

/** A computer that predates characters says so: from then on only shapes show. */
function unsupported(e: unknown): boolean {
  if (e instanceof GatewayError && e.code === 'unknown_method') {
    setState({ charactersSupported: false });
    return true;
  }
  return false;
}

export function CharacterPicker({ value, onChange, providerId, modelId, botId, open }: {
  value: Look;
  onChange: (patch: Partial<Look>) => void;
  /** the agent and model that draw: the bot's own */
  providerId: string;
  modelId?: string;
  botId?: string;
  /** the picker is open (closing it stops a drawing) */
  open: boolean;
}) {
  const characters = useStore((s) => s.characters);
  const supported = useStore((s) => s.charactersSupported);
  const [tab, setTab] = useState<Tab>('bot');
  const worn = value.characterId ? characters.find((c) => c.id === value.characterId) : undefined;

  useEffect(() => { if (open) setTab('bot'); }, [open]);
  // the character it wore was deleted (here or on another device): back to its shape
  useEffect(() => {
    if (value.characterId && supported && !worn) onChange({ characterId: '' });
  }, [value.characterId, worn, supported]);
  useEffect(() => { if (!supported) setTab('bot'); }, [supported]);
  // what its bots can wear, on the computer on screen (an older one lists none); a picture wears nothing
  const listed = useStore((s) => s.system?.botAccessories);
  const accessories = useMemo(() => botAccessoriesOf({ botAccessories: listed }), [listed]);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {supported ? <div className="self-start"><PanelTabs<Tab> items={LOOK_TABS()} value={tab} onChange={setTab} /></div> : null}

      {/* one height for the three tabs, so the popover never changes size between them */}
      <div className="flex h-[222px] flex-col gap-3">
        {tab === 'image' && supported ? (
          <ImageTab onPicked={(id) => { onChange({ characterId: id }); setTab('bot'); }} />
        ) : (
          <>
            {tab === 'generate' && supported ? (
              <GenerateTab color={value.color} providerId={providerId} modelId={modelId} botId={botId} open={open} onPicked={(id) => { onChange({ characterId: id }); setTab('bot'); }} />
            ) : (
              <BotTab value={value} characters={supported ? characters : []} onChange={onChange}>
                {accessories.length && !worn?.photo ? (
                  <WearRow figure={worn ?? value.shape} color={value.color} accessories={accessories} value={value.accessory} size={34} tile={40} onChange={(accessory) => onChange({ accessory })} />
                ) : null}
              </BotTab>
            )}
            <ColourRow value={value.color} onChange={(color) => onChange({ color })} />
          </>
        )}
      </div>
    </div>
  );
}

/** The shapes and saved characters: as many rows as there is room for, then on under a fade; the one worn is in sight. */
export function LookGrid({ worn, label, className, children }: { worn: string; label: string; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scroller, edges] = useScrollEdges();
  useLayoutEffect(() => {
    const at = box.current;
    const tile = at?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!at || !tile) return;
    const by = tile.getBoundingClientRect();
    const of = at.getBoundingClientRect();
    if (by.bottom > of.bottom) at.scrollTop += by.bottom - of.bottom + 4;
    else if (by.top < of.top) at.scrollTop -= of.top - by.top + 4;
  }, [worn]);
  return (
    // 4px inside the scroller each way, so a tile that dips or a button on its corner is never cut at its edge
    <div ref={(el) => { box.current = el; scroller(el); }} style={fadeStyle(edges)} className="-m-1 min-h-0 flex-1 overflow-y-auto p-1 [scrollbar-width:none]">
      <div role="radiogroup" aria-label={label} className={cn('grid justify-between gap-y-1', className)}>{children}</div>
    </div>
  );
}

function BotTab({ value, characters, onChange, children }: {
  value: Look; characters: Character[]; onChange: (patch: Partial<Look>) => void;
  /** what goes under the looks, except while one of them is being renamed or deleted there */
  children?: ReactNode;
}) {
  const t = useT();
  const [managing, setManaging] = useState<string | null>(null);
  const managed = managing ? characters.find((c) => c.id === managing) : undefined;
  // only the shapes the computer on screen takes (one from before 2026-11-18 refuses the newer ones)
  const listed = useStore((s) => s.system?.botShapes);
  const shapes = useMemo(() => botShapesOf({ botShapes: listed }), [listed]);
  return (
    <>
      <LookGrid worn={value.characterId || value.shape} label={t('bots.look.look')} className="grid-cols-[repeat(8,auto)]">
        {shapes.map((s) => (
          <LookTile key={s} figure={s} color={value.color} size={28} tile={38} label={shapeLabel(s)}
            selected={!value.characterId && s === value.shape} onClick={() => onChange({ shape: s, characterId: '' })} />
        ))}
        {characters.map((c) => {
          const on = value.characterId === c.id;
          return (
            <span key={c.id} className="group/ch relative inline-flex">
              <LookTile figure={c} color={value.color} size={28} tile={38} label={c.name} title={t('bots.char.tileTitle', { name: c.name })}
                selected={on || managing === c.id} onClick={() => onChange({ characterId: c.id })}
                onContextMenu={(e) => { e.preventDefault(); setManaging(c.id); }} />
              <button type="button" aria-label={t('bots.char.manage', { name: c.name })} onClick={() => setManaging(c.id)}
                className="absolute -top-1 -end-1 hidden size-[18px] items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_12%,var(--ab-surface))] text-muted shadow-[0_0_0_.5px_var(--ab-hairline),0_1px_3px_rgba(0,0,0,.15)] hover:text-fg group-hover/ch:flex">
                <Icon icon={Pencil} size={10} />
              </button>
            </span>
          );
        })}
      </LookGrid>
      {managed ? <ManageCharacter key={managed.id} character={managed} wornHere={value.characterId === managed.id} onClose={() => setManaging(null)}
        onDeleted={() => { if (value.characterId === managed.id) onChange({ characterId: '' }); setManaging(null); }} /> : children}
    </>
  );
}

/** Rename or delete a saved character, in place (a confirm dialog would close the picker). */
function ManageCharacter({ character, wornHere, onClose, onDeleted }: { character: Character; wornHere: boolean; onClose: () => void; onDeleted: () => void }) {
  const t = useT();
  const [name, setName] = useState(character.name);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wearers = useStore((s) => s.bots.filter((b) => b.characterId === character.id).length);
  const rename = async () => {
    const next = name.trim();
    if (!next || next === character.name) return onClose();
    setBusy(true);
    try {
      const c = await rpc('characters.rename', { id: character.id, name: next });
      setState((s) => ({ characters: s.characters.map((x) => (x.id === c.id ? c : x)) }));
      onClose();
    } catch (e) { if (!unsupported(e)) setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await rpc('characters.delete', { id: character.id });
      setState((s) => ({ characters: s.characters.filter((x) => x.id !== character.id) }));
      onDeleted();
    } catch (e) { if (!unsupported(e)) setError(errorMessage(e)); setBusy(false); }
  };
  return (
    <div className={cn(SETTINGS_CARD, 'flex shrink-0 flex-col gap-2 px-3 py-2.5')}>
      {asking ? (
        <>
          <div className="text-ui text-fg">
            {wearers ? tn('bots.char.delete.wearers', wearers, { name: character.name }) : wornHere ? t('bots.char.delete.here', { name: character.name }) : t('bots.char.delete.none', { name: character.name })}
          </div>
          <div className="flex justify-end gap-1">
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>{t('common.cancel')}</Button>
            <Button size="xs" variant="danger" loading={busy} onClick={() => void remove()}>{t('common.delete')}</Button>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-1.5">
          <Input
            value={name}
            maxLength={CHARACTER_NAME_MAX}
            aria-label={t('bots.char.name')}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); void rename(); }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
            }}
            beside="xs" className="flex-1"
          />
          <Button size="xs" variant="secondary" loading={busy} onClick={() => void rename()}>{t('common.rename')}</Button>
          <Button size="xs" variant="ghost" className="text-muted hover:text-danger" disabled={busy} onClick={() => setAsking(true)}>{t('common.delete')}</Button>
          <Button size="icon-xs" variant="ghost" icon={X} aria-label={t('common.close')} onClick={onClose} />
        </div>
      )}
      {error ? <div className="text-note text-danger">{error}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ Generate */

type Drawing =
  | { phase: 'idle' }
  | { phase: 'drawing'; requestId: string; startedAt: number }
  | { phase: 'done'; candidates: CharacterDraft[] }
  | { phase: 'error'; message: string };

/** Ideas to start from: one fills the description. */
const IDEAS = [
  { label: 'bots.generate.idea.cat', figure: IDEA_FIGURES.cat },
  { label: 'bots.generate.idea.cactus', figure: IDEA_FIGURES.cactus },
  { label: 'bots.generate.idea.teapot', figure: IDEA_FIGURES.teapot },
] as const;

/** Generate's tiles and the box a photo drops in: one light fill, a step darker under the pointer. */
const BOX = 'squircle rounded-card bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';
const BOX_HOVER = 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)]';
const BOX_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]';
const TILE = cn(BOX, 'ab-press flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 px-2 outline-none');

export function GenerateTab({ color, providerId, modelId, botId, open, onPicked }: { color: string; providerId: string; modelId?: string; botId?: string; open: boolean; onPicked: (id: string) => void }) {
  const t = useT();
  const [prompt, setPrompt] = useState('');
  const [state, setDrawing] = useState<Drawing>({ phase: 'idle' });
  const [saving, setSaving] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const live = useRef<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  // a drawing still going when the picker closes (or this tab goes) is stopped
  const stop = () => {
    const id = live.current;
    live.current = null;
    if (id) void rpc('characters.cancel', { requestId: id }).catch(() => undefined);
  };
  useEffect(() => stop, []);
  useEffect(() => { if (!open) stop(); }, [open]);

  const generate = async () => {
    const text = prompt.trim();
    if (!text || state.phase === 'drawing') return;
    const requestId = newId('gen');
    live.current = requestId;
    setSaveError(null);
    setDrawing({ phase: 'drawing', requestId, startedAt: Date.now() });
    try {
      const r = await rpc('characters.generate', { prompt: text, providerId, ...(modelId ? { modelId } : {}), ...(botId ? { botId } : {}), requestId }, { timeoutMs: GENERATE_WAIT_MS });
      if (live.current !== requestId) return;
      setDrawing({ phase: 'done', candidates: r.candidates });
    } catch (e) {
      // stopped here: `cancel` let go of it first, so nothing is said
      if (live.current !== requestId) return;
      if (unsupported(e)) { setDrawing({ phase: 'error', message: t('bots.generate.unsupported') }); return; }
      // stopped there without anyone here pressing Stop (the computer restarted, another device stopped it): say so,
      // never fall back to the empty box as if nothing had been asked
      if (e instanceof GatewayError && e.code === 'cancelled') { setDrawing({ phase: 'error', message: t('bots.generate.stopped') }); return; }
      setDrawing({ phase: 'error', message: errorMessage(e) });
    } finally {
      if (live.current === requestId) live.current = null;
    }
  };
  const cancel = () => { stop(); setDrawing({ phase: 'idle' }); };

  const pick = async (d: CharacterDraft, i: number) => {
    setSaving(i);
    setSaveError(null);
    try {
      const c = await rpc('characters.save', { name: d.name, body: d.body, face: d.face, source: 'generated' });
      setState((s) => ({ characters: s.characters.some((x) => x.id === c.id) ? s.characters : [...s.characters, c] }));
      onPicked(c.id);
    } catch (e) { if (!unsupported(e)) setSaveError(errorMessage(e)); } finally { setSaving(null); }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); void generate(); }
  };
  const drawing = state.phase === 'drawing';
  const ready = !!prompt.trim();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* the description with its one button inside: Generate, Stop while drawing, Again once there are drawings to pick */}
      <div className={cn(FIELD_CLASS, FIELD_SHAPE, 'flex shrink-0 cursor-text items-center gap-2 pe-1')} onClick={(e) => { if (e.target === e.currentTarget) field.current?.focus(); }}>
        <input
          ref={field}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={onKey}
          maxLength={CHARACTER_PROMPT_MAX}
          placeholder={t('bots.generate.describe')}
          aria-label={t('bots.generate.describe')}
          readOnly={drawing}
          className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted read-only:text-muted"
        />
        {drawing
          ? <Button size="xs" variant="secondary" onClick={cancel}>{t('bots.generate.stop')}</Button>
          : <Button size="xs" variant={!ready ? 'ghost' : state.phase === 'done' ? 'secondary' : 'primary'} icon={Sparkles} disabled={!ready} onClick={() => void generate()}>{state.phase === 'done' ? t('bots.generate.again') : t('bots.generate.button')}</Button>}
      </div>

      {/* one place for the ideas, the drawing and what came of it, so nothing moves from one to the next */}
      {state.phase === 'idle' ? (
        <div className="grid min-h-0 flex-1 grid-cols-3 gap-2">
          {IDEAS.map(({ label, figure }) => { const idea = t(label); return (
            <button key={label} type="button" onClick={() => { setPrompt(idea); field.current?.focus(); }} className={cn(TILE, BOX_HOVER)}>
              <BotAvatar figure={figure} color={color} size={52} still />
              <span className="line-clamp-2 max-w-full text-center text-note text-fg-2 [overflow-wrap:anywhere]">{idea}</span>
            </button>
          ); })}
        </div>
      ) : state.phase === 'error' ? (
        <div role="alert" className={cn(BOX, 'flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-4 text-center')}>
          <Icon icon={AlertTriangle} size={16} className="shrink-0 text-danger" />
          <p className="line-clamp-4 max-w-[340px] text-note text-danger [overflow-wrap:anywhere]">{state.message}</p>
          <Button size="xs" variant="secondary" disabled={!ready} onClick={() => void generate()}>{t('bots.generate.tryAgain')}</Button>
        </div>
      ) : drawing ? (
        <div aria-busy className={cn(BOX, 'flex min-h-0 flex-1 flex-col justify-center gap-2')}>
          <div className="grid grid-cols-3 justify-items-center gap-2">
            {[0, 1, 2].map((i) => <BotAvatar key={i} shape="circle" color={color} size={52} mood="thinking" />)}
          </div>
          <span className="text-center text-note text-muted tabular-nums"><DrawingFor since={state.startedAt} /></span>
        </div>
      ) : (
        <div role="radiogroup" aria-label={t('bots.generate.drawings')} className="grid min-h-0 flex-1 grid-cols-3 gap-2">
          {state.candidates.map((d, i) => (
            <button key={i} type="button" role="radio" aria-checked={saving === i} disabled={saving !== null} onClick={() => void pick(d, i)} title={d.name}
              className={cn(TILE, saving === i ? BOX_ON : BOX_HOVER)}>
              <BotAvatar figure={d} color={color} size={52} still={saving !== i} mood={saving === i ? 'working' : 'rest'} />
              <span className="line-clamp-2 max-w-full text-center text-note text-fg-2 [overflow-wrap:anywhere]">{d.name}</span>
            </button>
          ))}
        </div>
      )}
      {saveError ? <p role="alert" className="shrink-0 truncate text-center text-note text-danger" title={saveError}>{saveError}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ Image */

/** The crop square a view is measured in (px; it may be drawn at another size); what's kept is the circle inside it. */
const CROP = 152;
/** How far in the crop zooms. */
const ZOOM_MAX = 4;
/** The round previews beside the crop (px): about a chat header's and a sidebar row's avatars. */
const PREVIEWS = [48, 28];

/** A photo open for cropping: where it shows from (an object URL, or main's JPEG for a HEIC), its size and its name. */
interface Opened { url: string; w: number; h: number; name: string; revoke: boolean }
/** The crop: zoom (1 fills the square) and where the photo's top-left corner sits in the square (px). */
interface View { z: number; x: number; y: number }

/** Read a picked file into something to crop, or say in words why it can't be. */
async function openPhoto(file: File): Promise<Opened | string> {
  if (file.size > IMAGE_SOURCE_MAX) return t('bots.photo.tooBigToOpen');
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, CHARACTER_NAME_MAX) || t('bots.photo.defaultName');
  let url: string;
  let revoke = false;
  if (isHeic(file.name, file.type)) {
    // the window can't decode HEIC: main turns it into a JPEG
    const path = native().pathForFile(file);
    const jpeg = path ? await native().imageToJpeg(path).catch(() => null) : null;
    if (!jpeg) return t('bots.photo.noHeic');
    url = `data:${jpeg.mimeType};base64,${jpeg.data}`;
  } else if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
    url = URL.createObjectURL(file);
    revoke = true;
  } else {
    return t('bots.photo.wrongType');
  }
  const img = document.createElement('img');
  img.src = url;
  try { await img.decode(); } catch {
    if (revoke) URL.revokeObjectURL(url);
    return t('bots.photo.openFailed');
  }
  return { url, w: img.naturalWidth, h: img.naturalHeight, name, revoke };
}

/** Pixels on screen per pixel of the photo at zoom z. */
const scaleOf = (p: Opened, z: number) => (CROP / Math.min(p.w, p.h)) * z;

/** The crop at zoom z, kept round the same point (centred to start), the photo always covering the square. */
function fitView(p: Opened, z: number, from: View | null, dx = 0, dy = 0): View {
  const zoom = Math.min(ZOOM_MAX, Math.max(1, z));
  const s = scaleOf(p, zoom);
  const clamp = (v: number, size: number) => Math.min(0, Math.max(CROP - size, v));
  if (!from) return { z: zoom, x: clamp((CROP - p.w * s) / 2, p.w * s), y: clamp((CROP - p.h * s) / 2, p.h * s) };
  const k = s / scaleOf(p, from.z);
  return { z: zoom, x: clamp(CROP / 2 - (CROP / 2 - from.x) * k + dx, p.w * s), y: clamp(CROP / 2 - (CROP / 2 - from.y) * k + dy, p.h * s) };
}

/** The circle as the picture to save: a CHARACTER_PHOTO_PX square JPEG (on white, for a see-through PNG) within CHARACTER_PHOTO_BYTES. */
async function croppedJpeg(p: Opened, v: View): Promise<string> {
  const img = document.createElement('img');
  img.src = p.url;
  await img.decode();
  const s = scaleOf(p, v.z);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CHARACTER_PHOTO_PX;
  const g = canvas.getContext('2d');
  if (!g) throw new Error(t('bots.photo.cropFailed'));
  g.fillStyle = '#fff';
  g.fillRect(0, 0, CHARACTER_PHOTO_PX, CHARACTER_PHOTO_PX);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, -v.x / s, -v.y / s, CROP / s, CROP / s, 0, 0, CHARACTER_PHOTO_PX, CHARACTER_PHOTO_PX);
  for (const q of [0.9, 0.82, 0.72, 0.6]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if ((url.length - url.indexOf(',') - 1) * 0.75 <= CHARACTER_PHOTO_BYTES) return url;
  }
  throw new Error(t('bots.photo.tooBigToSave'));
}

/** The photo at a crop, d px across: the square's view scaled down (the crop itself at CROP). */
function Framed({ photo, view, d }: { photo: Opened; view: View; d: number }) {
  const s = scaleOf(photo, view.z) * (d / CROP);
  return (
    <img src={photo.url} alt="" draggable={false} className="pointer-events-none absolute max-w-none select-none"
      style={{ left: view.x * (d / CROP), top: view.y * (d / CROP), width: photo.w * s, height: photo.h * s }} />
  );
}

/** the crop on screen: big where there is the width; small beside its controls (the side panel's picker); over them on a phone */
const CROP_AT = { wide: 200, slim: 148, tall: 136 };
type CropFit = keyof typeof CROP_AT;
const cropFit = (w: number, h: number): CropFit => (w >= 420 ? 'wide' : h >= 260 ? 'tall' : 'slim');

/** Crop a photo to a circle: drag it (or the arrow keys) to move it, scroll (or the slider, + and -) to zoom; round previews beside it. */
function PhotoCrop({ photo, busy, onCancel, onUse }: { photo: Opened; busy: boolean; onCancel: () => void; onUse: (v: View) => void }) {
  const t = useT();
  const [view, setView] = useState<View>(() => fitView(photo, 1, null));
  const drag = useRef<{ x: number; y: number; from: View } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<CropFit>('slim');
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setFit(cropFit(el.clientWidth, el.clientHeight));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /** the view is kept at CROP across, whatever the crop is drawn at */
  const d = CROP_AT[fit];
  const k = CROP / d;
  const zoomTo = (z: number) => setView((v) => fitView(photo, z, v));
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, from: view };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const at = drag.current;
    if (at) setView(fitView(photo, at.from.z, at.from, (e.clientX - at.x) * k, (e.clientY - at.y) * k));
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => zoomTo(view.z * Math.exp(-e.deltaY / 400));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, [number, number]> = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] };
    if (step[e.key]) { e.preventDefault(); setView((v) => fitView(photo, v.z, v, ...step[e.key]!)); }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(view.z * 1.15); }
    if (e.key === '-') { e.preventDefault(); zoomTo(view.z / 1.15); }
    if (e.key === 'Enter') { e.preventDefault(); onUse(view); }
  };
  return (
    <div ref={box} className={cn(BOX, 'grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)] content-center gap-3 p-3', fit === 'wide' && 'gap-x-5')}>
      <div
        role="img"
        tabIndex={0}
        aria-label={t('bots.photo.cropAria')}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onWheel={onWheel}
        onKeyDown={onKey}
        className={cn('squircle relative cursor-grab touch-none overflow-hidden rounded-[14px] bg-surface-2 outline-none active:cursor-grabbing', fit !== 'tall' && 'row-span-2 self-center')}
        style={{ width: d, height: d }}
      >
        <Framed photo={photo} view={view} d={d} />
        {/* what's kept is the circle: the corners outside it are dimmed */}
        <span className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_1.5px_rgba(255,255,255,.85),0_0_0_200px_rgba(0,0,0,.5)]" />
      </div>
      <div className={cn('flex gap-3', fit === 'tall' ? 'items-center' : 'items-end')} aria-hidden>
        {PREVIEWS.map((p) => (
          <span key={p} className="relative shrink-0 overflow-hidden rounded-full bg-surface-2" style={{ width: p, height: p }}><Framed photo={photo} view={view} d={p} /></span>
        ))}
      </div>
      <div className={cn('flex min-w-0 flex-col gap-3', fit === 'tall' && 'col-span-2')}>
        <div className="flex flex-col gap-1">
          <span className="text-note text-muted">{t('bots.photo.zoom')}</span>
          <Slider value={view.z} min={1} max={ZOOM_MAX} step={0.01} onChange={zoomTo} label={t('bots.photo.zoom')} className="w-full" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="primary" loading={busy} onClick={() => onUse(view)}>{t('bots.photo.use')}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{t('common.cancel')}</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A bot from a photo: dropped or chosen (PNG, JPEG, WebP, or HEIC where this computer can read it), cropped to a
 * circle here, saved as a CHARACTER_PHOTO_PX JPEG (`characters.savePhoto`) and worn. It shows round wherever the bot does.
 */
export function ImageTab({ onPicked }: { onPicked: (id: string) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Opened | null>(null);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => () => { if (photo?.revoke) URL.revokeObjectURL(photo.url); }, [photo]);

  const take = async (file: File | undefined) => {
    if (!file || opening) return;
    setError(null);
    setOpening(true);
    const opened = await openPhoto(file);
    setOpening(false);
    if (typeof opened === 'string') setError(opened);
    else setPhoto(opened);
  };
  const use = async (view: View) => {
    if (!photo || busy) return;
    setBusy(true);
    setError(null);
    try {
      const image = await croppedJpeg(photo, view);
      const c = await rpc('characters.savePhoto', { name: photo.name, image });
      rememberCharacterPhoto(c.id, image);
      setState((s) => ({ characters: s.characters.some((x) => x.id === c.id) ? s.characters : [...s.characters, c] }));
      onPicked(c.id);
    } catch (e) {
      // a computer with characters but from before photos: say so, and keep its other characters
      setError(e instanceof GatewayError && e.code === 'unknown_method' ? t('bots.photo.unsupported') : errorMessage(e));
    } finally { setBusy(false); }
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); };
  const note = error ? <span role="alert" className="shrink-0 text-center text-note text-danger">{error}</span> : null;
  if (photo) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <PhotoCrop photo={photo} busy={busy} onCancel={() => { setPhoto(null); setError(null); }} onUse={(v) => void use(v)} />
        {note}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        disabled={opening}
        className={cn(
          BOX, 'flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-2 px-4 text-center outline-none transition-[background-color] duration-150',
          over ? BOX_ON : BOX_HOVER,
        )}
      >
        <span className="ab-pill squircle mb-0.5 flex size-10 items-center justify-center rounded-[13px] bg-surface text-muted shadow-raised">
          <Icon icon={Image} size={20} className={cn(opening && 'animate-pulse')} />
        </span>
        <span className="text-ui font-medium text-fg">{t('bots.photo.drop')}</span>
        <span className="max-w-[300px] text-note text-muted">{t('bots.photo.dropHint')}</span>
      </button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void take(f); }} />
      {note}
    </div>
  );
}

/** "Drawing… 12s": how long the agent has been at it (it takes up to a minute or two). */
function DrawingFor({ since }: { since: number }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  return <>{t('bots.generate.drawingFor', { seconds: Math.max(0, Math.round((now - since) / 1000)) })}</>;
}
