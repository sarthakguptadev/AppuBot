// Workflows and the bots' chat accounts (Telegram, Slack, Discord, WhatsApp, iMessage): the account and conversation
// a message trigger listens on, the role its sender must have (Discord) and the text it looks for, and where a send step goes (a file, a bot's chat in the app,
// or out through an account: a reply or a reaction to the run's message, or a post into a conversation).
import { useEffect, useState, type ReactNode } from 'react';
import { WORKFLOW_REACTIONS, WorkflowPlaceSchema, WorkflowRoleSchema, type WorkflowNode, type WorkflowPlace, type WorkflowRole, type WorkflowService, type WorkflowTrigger } from '@appubot/protocol';
import { ChevronDown, MessageSquareText } from '../../../components/ui/icons';
import { BotAvatar, Icon, Menu } from '../../../components/ui';
import { rpc } from '../../../lib/gateway';
import { useStore } from '../../../lib/store';
import { useT } from '../../../lib/i18n';
import { DiscordMark, IMessageMark, SlackMark, TelegramMark, WhatsAppMark } from '../../settings/brandLogos';
import './steps.css';

/** a step type that is a chat service of its own, or any of them ('message') */
export type MessageKind = 'message' | 'telegram' | 'slack' | 'discord';
type Output = Extract<WorkflowNode, { kind: 'output' }>;
type Watch = Extract<WorkflowTrigger, { type: MessageKind }>;

const SERVICE_NAME: Record<WorkflowService, string> = { telegram: 'Telegram', slack: 'Slack', discord: 'Discord', whatsapp: 'WhatsApp', imessage: 'iMessage' };
/** the services that take a reaction from a bot */
const REACTS = new Set<string>(['telegram', 'slack', 'discord']);

/** a service's brand mark (any service: the message icon) */
export function ServiceMark({ kind, size = 16 }: { kind: MessageKind | WorkflowService; size?: number }) {
  switch (kind) {
    case 'telegram': return <TelegramMark size={size} bare />;
    case 'slack': return <SlackMark size={size} bare />;
    case 'discord': return <DiscordMark size={size} bare />;
    case 'whatsapp': return <WhatsAppMark size={size} bare />;
    case 'imessage': return <IMessageMark size={size} bare />;
    default: return <Icon icon={MessageSquareText} size={size} />;
  }
}

/** a bot's account on a chat service */
interface Account { id: string; service: WorkflowService; botId?: string; name: string; on: boolean }

/** the bots' accounts on `kind` (all of them for 'message') */
export function useAccounts(kind: MessageKind): Account[] {
  const channels = useStore((s) => s.channels);
  const messengers = useStore((s) => s.messengers);
  const bots = useStore((s) => s.bots);
  const botName = (id?: string) => bots.find((b) => b.id === id)?.name;
  const all: Account[] = [
    ...channels.map((c) => ({ id: c.id, service: 'telegram' as const, botId: c.botId, name: [botName(c.botId), c.botUsername ? `@${c.botUsername}` : ''].filter(Boolean).join(' · ') || 'Telegram', on: c.enabled && c.status === 'running' })),
    ...messengers.map((m) => ({ id: m.id, service: m.kind as WorkflowService, botId: m.botId, name: [botName(m.botId), m.place ?? m.handle].filter(Boolean).join(' · ') || SERVICE_NAME[m.kind as WorkflowService] || m.kind, on: m.enabled && m.status === 'connected' })),
  ];
  return all.filter((a) => a.service in SERVICE_NAME && (kind === 'message' || a.service === kind));
}

let placesCache: WorkflowPlace[] = [];
/** the conversations the accounts had messages from lately (fetched when a picker shows) */
function usePlaces(): WorkflowPlace[] {
  const [places, setPlaces] = useState(placesCache);
  useEffect(() => {
    let live = true;
    void rpc('workflows.places', {}).then((raw) => {
      placesCache = Array.isArray(raw) ? raw.flatMap((x) => { const p = WorkflowPlaceSchema.safeParse(x); return p.success ? [p.data] : []; }) : [];
      if (live) setPlaces(placesCache);
    }, () => undefined);
    return () => { live = false; };
  }, []);
  return places;
}

const rolesCache = new Map<string, WorkflowRole[]>();
/** the roles in the servers of Discord account `via` (null until they come) */
function useRoles(via?: string): WorkflowRole[] | null {
  const [roles, setRoles] = useState<WorkflowRole[] | null>(via ? rolesCache.get(via) ?? null : []);
  useEffect(() => {
    if (!via) { setRoles([]); return; }
    let live = true;
    setRoles(rolesCache.get(via) ?? null);
    void rpc('workflows.roles', { via }).then((raw) => {
      const list = Array.isArray(raw) ? raw.flatMap((x) => { const r = WorkflowRoleSchema.safeParse(x); return r.success ? [r.data] : []; }) : [];
      rolesCache.set(via, list);
      if (live) setRoles(list);
    }, () => { if (live) setRoles((r) => r ?? []); });
    return () => { live = false; };
  }, [via]);
  return roles;
}

/** one setting of a step: its name, then a picker or a field */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="wf-field-row"><span>{label}</span><div className="flex min-w-0 items-center">{children}</div></div>;
}

/** a picker's trigger in a row: what's chosen (or a muted placeholder) and a chevron */
function Pick({ label, value, placeholder, leading, locked, items }: { label: string; value?: string; placeholder: string; leading?: ReactNode; locked: boolean; items: Parameters<typeof Menu>[0]['items'] }) {
  const inner = (p?: object) => (
    <button {...p} type="button" aria-label={label} disabled={locked} className="wf-pick min-w-0">
      {value ? leading : null}
      <span className={value ? 'truncate' : 'truncate text-[var(--wf-placeholder)]'}>{value ?? placeholder}</span>
      {!locked ? <Icon icon={ChevronDown} size={13} className="shrink-0 text-[var(--wf-muted)]" /> : null}
    </button>
  );
  return locked ? inner() : <Menu align="start" anchorClassName="min-w-0 max-w-full" label={label} items={items} trigger={(p) => inner(p)} />;
}

function AccountPick({ kind, via, locked, onPick }: { kind: MessageKind; via?: string; locked: boolean; onPick: (id: string) => void }) {
  const t = useT();
  const accounts = useAccounts(kind);
  const bots = useStore((s) => s.bots);
  const cur = accounts.find((a) => a.id === via);
  const lead = (a: Account) => { const bot = bots.find((b) => b.id === a.botId); return bot ? <BotAvatar bot={bot} size={18} still /> : <ServiceMark kind={a.service} size={16} />; };
  return (
    <Pick label={t('workflows.field.account')} value={cur?.name ?? (via ? t('workflows.msg.accountGone') : undefined)} placeholder={t('workflows.msg.pickAccount')} leading={cur ? lead(cur) : null} locked={locked}
      items={accounts.length ? accounts.map((a) => ({ label: a.name, leading: lead(a), hint: kind === 'message' ? SERVICE_NAME[a.service] : undefined, checked: a.id === via, current: a.id === via, onSelect: () => onPick(a.id) })) : [{ label: t('workflows.msg.noAccounts'), disabled: true, onSelect: () => undefined }]} />
  );
}

function PlacePick({ via, conv, any, locked, onPick }: { via?: string; conv?: string; any: boolean; locked: boolean; onPick: (conv: string | undefined) => void }) {
  const t = useT();
  const places = usePlaces().filter((p) => p.via === via);
  const cur = places.find((p) => p.conv === conv);
  const name = conv ? cur?.name ?? conv : any ? t('workflows.msg.anyChat') : undefined;
  return (
    <Pick label={t('workflows.field.chat')} value={name} placeholder={t('workflows.msg.pickChat')} locked={locked || !via}
      items={[
        ...(any ? [{ label: t('workflows.msg.anyChat'), checked: !conv, onSelect: () => onPick(undefined) }, ...(places.length ? ['separator' as const] : [])] : []),
        ...places.map((p) => ({ label: p.name ?? p.conv, checked: p.conv === conv, current: p.conv === conv, onSelect: () => onPick(p.conv) })),
        ...(!places.length && !any ? [{ label: t('workflows.msg.noChats'), disabled: true, onSelect: () => undefined }] : []),
      ]} />
  );
}

function RolePick({ via, role, locked, onPick }: { via?: string; role?: string; locked: boolean; onPick: (role: string | undefined) => void }) {
  const t = useT();
  const roles = useRoles(via);
  const cur = roles?.find((r) => r.id === role);
  const name = role ? cur?.name ?? (roles ? t('workflows.msg.roleGone') : '…') : t('workflows.msg.anyRole');
  return (
    <Pick label={t('workflows.field.role')} value={name} placeholder={t('workflows.msg.anyRole')} locked={locked || !via}
      items={[
        { label: t('workflows.msg.anyRole'), checked: !role, onSelect: () => onPick(undefined) },
        ...(roles?.length ? ['separator' as const] : []),
        ...(roles ?? []).map((r) => ({ label: r.name, hint: r.server, checked: r.id === role, current: r.id === role, onSelect: () => onPick(r.id) })),
      ]} />
  );
}

/** A message trigger's settings: the account it listens on, the chat (any, or one), the role its sender must have on Discord (any, or one), and the text it looks for. */
export function MessageWatch({ trigger: w, locked, onChange }: { trigger: Watch; locked: boolean; onChange: (w: Watch) => void }) {
  const t = useT();
  return (
    <>
      <Row label={t('workflows.field.account')}><AccountPick kind={w.type} via={w.via} locked={locked} onPick={(via) => onChange({ ...w, via, conv: undefined, ...(w.type === 'discord' ? { role: undefined } : {}) })} /></Row>
      <Row label={t('workflows.field.chat')}><PlacePick via={w.via} conv={w.conv} any locked={locked} onPick={(conv) => onChange({ ...w, conv })} /></Row>
      {w.type === 'discord' ? <Row label={t('workflows.field.role')}><RolePick via={w.via} role={w.role} locked={locked} onPick={(role) => onChange({ ...w, role })} /></Row> : null}
      <label className="wf-field-row">
        <span>{t('workflows.field.contains')}</span>
        <input aria-label={t('workflows.field.contains')} className="wf-input" value={w.contains ?? ''} readOnly={locked} placeholder={t('workflows.msg.anyText')} onChange={(e) => onChange({ ...w, contains: e.target.value || undefined })} />
      </label>
    </>
  );
}

/** A send step's settings past its type: a file's path, a bot's chat and who says it, or an account's reply, post or reaction. */
export function SendRows({ node: n, locked, onChange }: { node: Output; locked: boolean; onChange: (p: Partial<Output>) => void }) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  if (n.target === 'file') {
    return (
      <label className="wf-field-row">
        <span>{t('workflows.field.path')}</span>
        <input aria-label={t('workflows.field.path')} className="wf-input font-mono" value={n.path ?? ''} readOnly={locked} placeholder="~/Documents/notes.md" spellCheck={false} onChange={(e) => onChange({ path: e.target.value || undefined })} />
      </label>
    );
  }
  if (n.target === 'chat') {
    const bot = bots.find((b) => b.id === n.botId);
    return (
      <>
        <Row label={t('workflows.field.agent')}>
          <Pick label={t('workflows.field.agent')} value={bot?.name ?? (n.botId ? t('workflows.botGone') : undefined)} placeholder={t('workflows.pickBot')} leading={bot ? <BotAvatar bot={bot} size={18} still /> : null} locked={locked}
            items={bots.map((b) => ({ label: b.name, leading: <BotAvatar bot={b} size={18} still />, checked: b.id === n.botId, onSelect: () => onChange({ botId: b.id }) }))} />
        </Row>
        <Row label={t('workflows.field.as')}>
          <Pick label={t('workflows.field.as')} value={n.asNote ? t('workflows.msg.asNote') : t('workflows.msg.asYou')} placeholder="" locked={locked}
            items={[{ label: t('workflows.msg.asYou'), checked: !n.asNote, onSelect: () => onChange({ asNote: undefined }) }, { label: t('workflows.msg.asNote'), checked: !!n.asNote, onSelect: () => onChange({ asNote: true }) }]} />
        </Row>
      </>
    );
  }
  if (n.target === 'notify') return null;
  const kind = n.target as MessageKind;
  const action = n.action ?? 'reply';
  const actions = (['reply', 'post', ...(kind === 'message' || REACTS.has(kind) ? ['react' as const] : [])] as const);
  return (
    <>
      <Row label={t('workflows.field.action')}>
        <Pick label={t('workflows.field.action')} value={t(`workflows.msg.${action}`)} placeholder="" locked={locked}
          items={actions.map((a) => ({ label: t(`workflows.msg.${a}`), checked: a === action, onSelect: () => onChange({ action: a, ...(a === 'react' && !n.emoji ? { emoji: WORKFLOW_REACTIONS[0] } : {}) }) }))} />
      </Row>
      {action === 'post' ? (
        <>
          <Row label={t('workflows.field.account')}><AccountPick kind={kind} via={n.via} locked={locked} onPick={(via) => onChange({ via, conv: undefined })} /></Row>
          <Row label={t('workflows.field.chat')}><PlacePick via={n.via} conv={n.conv} any={false} locked={locked} onPick={(conv) => onChange({ conv })} /></Row>
        </>
      ) : action === 'react' ? (
        <div className="wf-chips" role="radiogroup" aria-label={t('workflows.field.emoji')}>
          {WORKFLOW_REACTIONS.map((e) => (
            <button key={e} type="button" role="radio" aria-checked={n.emoji === e} disabled={locked} className="wf-chip wf-emoji" data-on={n.emoji === e || undefined} onClick={() => onChange({ emoji: e })}>{e}</button>
          ))}
        </div>
      ) : null}
    </>
  );
}
