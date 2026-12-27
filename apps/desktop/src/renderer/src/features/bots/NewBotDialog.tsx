/**
 * Create new bot: one small dialog. The bot as it will look on top (it cheers at each pick), a random name of its own
 * under it (chat-core `randomBotName`; the dice picks another, or type one), the shapes drawn as the bot itself in the
 * chosen colour (LookTile), six to a row, and any characters saved before, under the side panel's own switcher
 * (2026-11-18, the owner's "Shapes, Generate and Image as three options in a switcher, here and wherever the avatar is
 * edited": `PanelTabs`, `LOOK_TABS`): Generate is the look picker's own (`GenerateTab`: describe it, pick one of three),
 * Image crops a photo round and wears it (`ImageTab`); a pick goes back to Shapes with it worn. Then the colours, and on a
 * team's computer Personal or Shared (Personal to start: only its maker sees it). (A Templates tab beside it was taken
 * out on 2026-11-18.)
 *
 * The bot starts on Settings' choices for new bots (agent, model, permissions; computer use on) and sets
 * the rest up itself in its first chat (`ChatService.greet`, core `renderIntroPrompt`): a few questions one at a time,
 * what it's for and how they like it done, then it saves the answers itself.
 * Everything else about it is changed afterwards in its side panel.
 *
 * Under the shapes, what it wears (none or an accessory, picked at random like the shape and colour). No title field
 * and no File or link tab here (owner, 18 Dec): a bot from appu.bot is added from its sheet in the Marketplace.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BOT_COLORS, LEVEL_MODE_ID, botAccessoriesOf, botShapesOf, type BotAccessory } from '@appubot/protocol';
import { hasTeam, randomBotName, type BotVisibility } from '@appubot/chat-core';
import { Dice } from '../../components/ui/icons';
import { PanelTabs } from '../../components/ui/PanelTabs';
import { BotAvatar, Button, Dialog, Icon, SettingsSegmented, cn } from '../../components/ui';
import { createBot } from '../../lib/actions';
import { getState, ui, useStore } from '../../lib/store';
import { GenerateTab, ImageTab, LOOK_TABS, type LookTab } from './CharacterPicker';
import { accessoryLabel, newBotForm, normalize, randomLook, shapeLabel } from './botForm';
import { useT } from '../../lib/i18n';
import { LookTile } from './LookTile';

const botNames = () => getState().bots.map((b) => b.name);

/** A look of its own for a new bot: a shape, a colour and something to wear (or nothing), new each time. */
function freshLook(): ReturnType<typeof randomLook> & { accessory: BotAccessory | '' } {
  const system = getState().system;
  const wears: (BotAccessory | '')[] = ['', ...botAccessoriesOf(system)];
  return { ...randomLook(botShapesOf(system)), accessory: wears[Math.floor(Math.random() * wears.length)]! };
}

/** What was picked for a bot the computer refused: New bot opens on it again, so nothing typed is lost. */
interface RefusedBot { name: string; look: ReturnType<typeof freshLook>; characterId: string; visibility: BotVisibility }
let refused: RefusedBot | null = null;

export function NewBotDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const settings = useStore((s) => s.settings);
  const [name, setName] = useState(() => randomBotName(botNames()));
  // a team's computer: Personal (only its maker sees it) unless made Shared
  const team = useStore((s) => hasTeam(s.system));
  const [visibility, setVisibility] = useState<BotVisibility>('personal');
  // only the shapes the computer on screen takes (one from before 2026-11-18 refuses the newer ones)
  const listed = useStore((s) => s.system?.botShapes);
  const shapes = useMemo(() => botShapesOf({ botShapes: listed }), [listed]);
  const [look, setLook] = useState(freshLook);
  // what its bots can wear, on the computer on screen (an older one lists none)
  const listedWears = useStore((s) => s.system?.botAccessories);
  const accessories = useMemo(() => botAccessoriesOf({ botAccessories: listedWears }), [listedWears]);
  // a character worn instead of the shape (an image or a generated one); '' is the shape
  const [characterId, setCharacterId] = useState('');
  const [tab, setTab] = useState<LookTab>('bot');
  const characters = useStore((s) => s.characters);
  const charactersOn = useStore((s) => s.charactersSupported);
  const worn = characterId ? characters.find((c) => c.id === characterId) : undefined;
  // the preview cheers at each pick
  const [cheer, setCheer] = useState<number | undefined>(undefined);

  // a name and a look of its own each time it opens (what was picked for a bot the computer refused, after one)
  useEffect(() => {
    if (!open) return;
    const back = refused;
    refused = null;
    setName(back ? back.name : randomBotName(botNames()));
    setLook(back?.look ?? freshLook());
    setCharacterId(back?.characterId ?? '');
    setVisibility(back?.visibility ?? 'personal');
    setTab('bot');
    setCheer(undefined);
  }, [open]);


  const picked = (patch: Partial<typeof look>) => {
    setLook((l) => ({ ...l, ...patch }));
    if (patch.shape) setCharacterId('');
    setCheer((n) => (n ?? 0) + 1);
  };
  const wear = (id: string) => { setCharacterId(id); setTab('bot'); setCheer((n) => (n ?? 0) + 1); };

  const reroll = () => {
    setName((n) => randomBotName(botNames(), n));
    setCheer((n) => (n ?? 0) + 1);
  };
  const form = (from: Parameters<typeof newBotForm>[2]) => newBotForm({
    providerId: settings?.defaultProviderId ?? 'claude-code',
    modelId: settings?.defaultModelId ?? '',
    effort: settings?.defaultEffort ?? '',
    fast: settings?.defaultFast ?? false,
    modeId: settings?.defaultModeId ?? LEVEL_MODE_ID.ask,
  }, providers, from);

  const create = (e?: FormEvent) => {
    e?.preventDefault();
    // a name emptied by hand is "New Bot", and the bot asks what to call it in its first chat
    // shows at once (lib/actions.ts takes it back with an error if the computer refuses, and the dialog comes back
    // with what was picked); the bot greets and sets itself up
    const picked: RefusedBot = { name, look, characterId, visibility };
    void createBot({ ...normalize(form({ ...look, ...(name.trim() ? { name: name.trim() } : {}) })), ...(characterId ? { characterId } : {}), ...(look.accessory && !worn?.photo ? { accessory: look.accessory } : {}), ...(team && visibility === 'shared' ? { shared: true } : {}), greet: true }).then((made) => {
      if (made) return;
      refused = picked;
      if (!getState().modal) ui.openModal({ kind: 'new-bot' });
    });
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      className="w-[520px]"
      title={t('bots.new.title')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => create()}>{t('bots.new.create')}</Button>
        </>
      }
    >
      <form onSubmit={create} className="flex flex-col items-center pb-1">
        <div className="flex h-[112px] shrink-0 items-center justify-center">
          {worn ? <BotAvatar figure={worn} color={look.color} accessory={look.accessory || null} size={96} cheerKey={cheer} /> : <BotAvatar shape={look.shape} color={look.color} accessory={look.accessory || null} size={96} cheerKey={cheer} />}
        </div>

        {/* the name sits under the bot like a caption, a random one to start; the dice picks another */}
        <div className="relative mt-2 w-full shrink-0">
          <input
            autoFocus
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            placeholder={t('bots.new.namePlaceholder')}
            aria-label={t('bots.name')}
            maxLength={60}
            className="ab-pill squircle h-control-lg w-full rounded-control bg-transparent px-10 text-center text-lead text-fg outline-none placeholder:text-muted hover:bg-fg/[.04] focus:bg-fg/[.05]"
          />
          <button
            type="button"
            onClick={reroll}
            aria-label={t('bots.new.anotherName')}
            className="ab-pill ab-press squircle absolute top-1/2 end-1 grid size-control-sm -translate-y-1/2 place-items-center rounded-control-sm text-muted outline-none hover:bg-surface-2 hover:text-fg"
          >
            <Icon icon={Dice} size={16} />
          </button>
        </div>

        {charactersOn ? <div className="mt-4"><PanelTabs<LookTab> items={LOOK_TABS()} value={tab} onChange={setTab} /></div> : null}
        {/* one height for the three tabs, so the dialog never changes size between them (the shapes scroll inside it
            once saved characters add rows) */}
        {/* 4px inside the scroller each way, so a field's focus ring or a tile's outline is never cut at its edge */}
        <div className="-mx-1 mt-2 h-[196px] w-[calc(100%+8px)] shrink-0 overflow-y-auto p-1">
        {tab === 'generate' && charactersOn ? (
          <div className="w-full"><GenerateTab color={look.color} providerId={settings?.defaultProviderId ?? 'claude-code'} modelId={settings?.defaultModelId || undefined} open={open} onPicked={wear} /></div>
        ) : tab === 'image' && charactersOn ? (
          <div className="w-full"><ImageTab onPicked={wear} /></div>
        ) : (
          <div role="radiogroup" aria-label={t('bots.look.shape')} className="mx-auto grid w-max grid-cols-6 gap-x-1.5 gap-y-1 max-sm:gap-x-0.5">
            {shapes.map((s) => (
              <LookTile key={s} figure={s} color={look.color} size={32} label={shapeLabel(s)} selected={!characterId && s === look.shape} onClick={() => picked({ shape: s })} />
            ))}
            {charactersOn ? characters.map((c) => (
              <LookTile key={c.id} figure={c} color={look.color} size={32} label={c.name} selected={c.id === characterId} onClick={() => wear(c.id)} />
            )) : null}
          </div>
        )}
        </div>

        {accessories.length && !worn?.photo ? (
          <div role="radiogroup" aria-label={t('bots.look.wears')} className="mt-3 grid w-max shrink-0 grid-cols-7 items-center gap-x-1.5 max-sm:w-full max-sm:justify-items-center max-sm:gap-x-0">
            <LookTile figure={worn ?? look.shape} color={look.color} size={32} label={accessoryLabel('')} selected={!look.accessory} onClick={() => picked({ accessory: '' })} />
            {accessories.map((a) => (
              <LookTile key={a} figure={worn ?? look.shape} color={look.color} accessory={a} size={32} label={accessoryLabel(a)} selected={look.accessory === a} onClick={() => picked({ accessory: a })} />
            ))}
          </div>
        ) : null}

        <div role="radiogroup" aria-label={t('bots.look.colour')} className="mt-4 grid shrink-0 grid-cols-5 gap-2">
          {BOT_COLORS.map((c) => {
            const on = look.color.toLowerCase() === c.toLowerCase();
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={t('bots.look.colourValue', { color: c })}
                onClick={() => picked({ color: c })}
                className="flex size-8 items-center justify-center rounded-full outline-none"
              >
                <span
                  style={{ backgroundColor: c }}
                  className={cn(
                    'block size-6 rounded-full transition-shadow duration-150',
                    on && 'shadow-[0_0_0_3px_var(--ab-content),0_0_0_4.25px_color-mix(in_srgb,var(--ab-fg)_45%,transparent)]',
                  )}
                />
              </button>
            );
          })}
        </div>
        {team ? (
          <div className="mt-4 flex shrink-0 justify-center">
            <SettingsSegmented<BotVisibility>
              label={t('shared.bots.visibility')}
              value={visibility}
              onChange={setVisibility}
              options={[{ value: 'personal', label: t('shared.bots.visibility.personal') }, { value: 'shared', label: t('shared.bots.visibility.shared') }]}
            />
          </div>
        ) : null}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
