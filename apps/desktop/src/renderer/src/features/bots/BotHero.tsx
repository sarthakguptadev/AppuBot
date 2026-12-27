/**
 * The top of a bot's side panel: its avatar, name and job, each changed where it stands (there is no editor dialog).
 * Under the pointer the avatar grows a little, and it is held smaller while its picker is open (no pencil, and no ring
 * round the avatar's outline, which stayed put while the avatar moved: the owner's call, 2026-11-27); a click opens the look picker (shape, a saved or generated character, an accessory, colour) in a popover under it; every pick
 * applies at once, so the avatar is its own preview. The name and the job turn into a field on a click: Enter or
 * leaving saves, Esc puts it back.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BOT_TITLE_MAX, type Bot } from '@appubot/protocol';
import { BotAvatar, Popover, TitleTag, cn } from '../../components/ui';
import { updateBot } from '../../lib/actions';
import { CharacterPicker, type Look } from './CharacterPicker';
import { useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import '../chat/chatIdentity.css';
import './botHero.css';

const NAME_MAX = 60;
const JOB_MAX = 120;

function HeroAvatar({ bot, working }: { bot: Bot; working: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  // the avatar cheers at each pick
  const [cheer, setCheer] = useState<number | undefined>(undefined);
  useEffect(() => { setOpen(false); setCheer(undefined); }, [bot.id]);
  const pick = (patch: Partial<Look>) => {
    void updateBot(bot, patch, { errorTitle: t('bots.look.saveFailed') });
    setCheer((n) => (n ?? 0) + 1);
  };
  return (
    <span ref={anchor} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t('bots.look.change', { name: bot.name })}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="bot-hero-btn no-drag relative inline-flex rounded-full outline-none"
        data-open={open || undefined}
      >
        {/* a round disc as the chat's header has, the bot floating and swaying in it at rest (chatIdentity.css); on the web no
            disc, and the bot about as large as the disc was (botHero.css) */}
        <span className="chat-identity-orb bot-hero-orb"><BotAvatar bot={bot} size={IS_WEB ? 92 : 60} mood={working ? 'working' : 'rest'} cheerKey={cheer} /></span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} side="bottom" align="start" label={t('bots.look.of', { name: bot.name })} className="squircle w-[348px] rounded-card">
        <div className="overflow-y-auto p-3.5">
          <CharacterPicker
            value={{ shape: bot.shape, characterId: bot.characterId ?? '', color: bot.color, accessory: bot.accessory ?? '' }}
            onChange={pick}
            providerId={bot.providerId}
            modelId={bot.modelId}
            botId={bot.id}
            open={open}
          />
        </div>
      </Popover>
    </span>
  );
}

/** A line of the hero that is a field once clicked: the name, the title, the job. */
function InlineField({ value, placeholder, label, max, required, onSave, className, shown }: {
  value: string;
  /** what an empty one reads (a job not written yet) */
  placeholder?: string;
  label: string;
  max: number;
  /** an empty edit is put back instead of saved (a bot keeps its name) */
  required?: boolean;
  onSave: (next: string) => void;
  /** the line's type, on both the text and the field */
  className: string;
  /** how a value reads at rest, when not as plain text (the title's tag) */
  shown?: (value: string) => ReactNode;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLTextAreaElement>(null);
  /** the edit ended (saved or cancelled): the blur of the field going away must not save it again */
  const ended = useRef(false);
  const start = () => { ended.current = false; setDraft(value); setEditing(true); };
  useEffect(() => { if (editing) requestAnimationFrame(() => input.current?.select()); }, [editing]);
  const end = (save: boolean) => {
    if (ended.current) return;
    ended.current = true;
    setEditing(false);
    const next = draft.replace(/\s+/g, ' ').trim();
    if (save && next !== value && (next || !required)) onSave(next);
  };
  if (editing) {
    return (
      // a field the size of the line it replaces, growing with what is typed (one line per Enter-less run; Enter saves)
      <textarea
        ref={input}
        rows={1}
        value={draft}
        maxLength={max}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => end(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); end(true); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); }
        }}
        className={cn('bot-hero-field bot-hero-input no-drag text-center outline-none placeholder:text-muted/70', className)}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={start}
      aria-label={t('bots.field.change', { label, value: value || placeholder || '' })}
      className={cn('bot-hero-field no-drag max-w-full text-center outline-none', className)}
    >
      {value ? shown ? shown(value) : <span className="line-clamp-2 [overflow-wrap:anywhere]">{value}</span> : <span className="text-muted/70">{placeholder}</span>}
    </button>
  );
}

export function BotHero({ bot, working }: { bot: Bot; working: boolean }) {
  const t = useT();
  return (
    <div className="bot-hero flex w-full flex-col items-center">
      <HeroAvatar bot={bot} working={working} />
      <div className="mt-1.5 flex w-full max-w-[20rem] flex-col items-center gap-0.5">
        <InlineField
          key={`name:${bot.id}`}
          value={bot.name}
          label={t('bots.name')}
          max={NAME_MAX}
          required
          onSave={(name) => void updateBot(bot, { name }, { errorTitle: t('bots.renameFailed') })}
          className="font-display text-title font-medium tracking-heading text-fg"
        />
        {bot.title ? (
          // the title shows only while the pointer is on the hero (or a field in it has focus): botHero.css
          <div className="bot-hero-title"><div className="min-h-0 overflow-hidden"><InlineField
            key={`title:${bot.id}`}
            value={bot.title}
            label={t('bots.title')}
            max={BOT_TITLE_MAX}
            onSave={(title) => void updateBot(bot, { title }, { errorTitle: t('bots.title.saveFailed') })}
            shown={(v) => <TitleTag title={v} className="max-w-full" />}
            className="text-note leading-snug text-muted"
          /></div></div>
        ) : null}
        <InlineField
          key={`job:${bot.id}`}
          value={bot.job ?? ''}
          placeholder={t('bots.job.placeholder')}
          label={t('bots.job')}
          max={JOB_MAX}
          onSave={(job) => void updateBot(bot, { job }, { errorTitle: t('bots.job.saveFailed') })}
          className="text-ui leading-snug text-muted"
        />
      </div>
    </div>
  );
}
