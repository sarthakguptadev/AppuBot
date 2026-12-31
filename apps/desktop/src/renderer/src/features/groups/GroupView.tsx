// A group's room (features/groups): the bots' conversation with each other and the user. No bar at the top: the group
// floats there as a bot does in its chat (its picture in a glass orb, its name in a pill; pressing it opens its threads,
// New thread, Find, Settings, the screen and Delete), then one
// thread's messages spaced as a chat's (yours at the right; each bot's at the left in grouped bubbles, its avatar beside
// the run's last one, who and when behind a ⋯; AppuBot's notes centred), who is working in this thread (a row per
// member under the messages), and the chat's composer (Stop in Send's place while members work): @Name picks who answers, else the lead (or everyone).
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { currentGroupChat, groupChatOf, groupChats, stripMarkdown, type Bot, type FileAttachment, type Group, type GroupChat, type GroupMessage, type Part, type Thread } from '@appubot/protocol';
import { conversationSeparators, groupAuthorName, isDefaultThreadTitle, linkMentions, splitFileLines } from '@appubot/chat-core';
import { JumpButton, Separator } from '../chat/Transcript';
import { FileTile, ImageBox, PathChip, isPictureFile } from '../chat/MediaParts';
import { useDeletedParts } from '../chat/deletedParts';
import { ChevronRight, Code, Copy, Monitor, MoreHorizontal, Search, Settings, SquarePen, Trash2, Users } from '../../components/ui/icons';
import { BotAvatar, Button, Icon, Menu, SaidHere, Spinner, cn, contextMenu, useSpot, type MenuItem, type MenuItems, type Spot } from '../../components/ui';
import { GroupTile } from '../../components/layout/Sidebar';
import { ChatBack } from '../../components/layout/ChatBack';
import { setState, ui, useStore } from '../../lib/store';
import { useCloudLink } from '../cloud/cloudClient';
import { useNoSandbox } from '../cloud/useCloudLacks';
import { useDemandComputers } from '../bots/BotComputerRows';
import { BotComputerButton } from '../bots/BotComputerButton';
import { ChatMarkdown } from '../chat/Markdown';
import { Composer } from '../chat/Composer';
import { LiveElapsed } from '../chat/LiveTimer';
import { syncAnimationsToTimelineOrigin } from '../../lib/animationTimelineSync';
import { QuestionCard } from '../chat/QuestionCard';
import { FormCard } from '../chat/FormCard';
import { ApprovalBar } from '../chat/ApprovalBar';
import { GoalCard } from '../chat/GoalBar';
import { call, loadConversation } from '../../lib/actions';
import { ModelPicker } from '../providers/ModelPicker';
import { DitherBackground } from '../chat/DitherBackground';
import { ChatBackground } from '../chat/ChatBackground';
import { useAppearancePrefs, useMessagesTheme } from '../../lib/appearance';
import { Bubble } from '../chat/Bubble';
import { BUBBLE_CORNERS, REPLY_BUBBLE } from '../chat/AgentTurn';
import { SENT_BUBBLE } from '../chat/UserMessage';
import { CHAT_FRAME } from '../../components/layout/PageHeader';
import '../chat/chatIdentity.css';
import { deleteGroup, loadGroup, loadOlderGroup, memberWorkingSince, updateGroup, newGroupChat, openGroupChat, roomTakesFiles, sendGroupMessage, stopGroup } from './groups';
import { intlLocale } from '@appubot/chat-core';
import { botAccentVars } from '@appubot/theme';
import { t, useT } from '../../lib/i18n';
import { shortcut } from '../../lib/platform';
import { FindBar, openFind } from '../chat/ThreadSearch';
import { useDockHeight } from '../chat/dockHeight';
import { canDeleteMessages, deleteRoomMessage } from '../chat/deleteMessage';
import { BESIDE, LAST_LINE } from '../chat/MessageActions';
import { Trans } from '../../lib/Trans';


function timeOf(t: number): string { return new Date(t).toLocaleTimeString(intlLocale(), { hour: 'numeric', minute: '2-digit' }); }

/** a group thread's name: its first message, else what was said last, else "New thread" */
function chatName(c: GroupChat): string {
  return (!isDefaultThreadTitle(c.title) && c.title) || (c.lastMessagePreview ? stripMarkdown(c.lastMessagePreview).slice(0, 48) : t('sidebar.newThread'));
}

/** a room's members stand on its name in a row, each this big (px) by how many there are */
const STANDING = [44, 52, 44, 38, 34, 30, 28, 26, 24];

function GroupHeader({ group, chat, members }: { group: Group; chat: GroupChat; members: Bot[] }) {
  const tr = useT();
  const panelOpen = useStore((s) => s.rightOpen);
  // the computer's screen is the one thing the side panel has for a room (a remote computer's)
  const noSandbox = useNoSandbox();
  const remote = useCloudLink((s) => s.computer === 'cloud') && !noSandbox;
  const chats = groupChats(group);
  const computers = useDemandComputers(members);
  return (
    // no bar over the room, as a bot's chat: its members standing on their name's pill (features/chat/
    // chatIdentity.css); pressing it opens the room's menu, which lists its threads and opens its settings
    <header className="app-header chat-identity drag">
      <h1 className="sr-only">{group.name}</h1>
      <div className="chat-identity-side no-drag"><ChatBack /></div>
      <Menu
        align="center"
        trigger={(p) => (
          <button {...p} type="button" aria-label={tr('groups.view.actions')} className="chat-identity-btn no-drag">
            <span className="chat-identity-orb"><GroupTile members={members} working={group.working} size={STANDING[Math.min(members.length, STANDING.length - 1)]} bare /></span>
            <span className="chat-identity-name"><span className="chat-identity-label">{group.name}</span><Icon icon={ChevronRight} size={10} className="chat-identity-chev" aria-hidden /></span>
          </button>
        )}
        items={[
          // the room's threads, the latest first
          ...(chats.length > 1 ? [
            ...[...chats].reverse().map((c) => ({ label: chatName(c), current: c.id === chat.id, hint: c.id === chat.id ? '\u2713' : undefined, onSelect: () => void openGroupChat(group.id, c.id) })),
            'separator' as const,
          ] : []),
          { label: tr('sidebar.newThread'), icon: SquarePen, onSelect: () => void newGroupChat(group.id) },
          { label: tr('nav.palette.action.find'), icon: Search, shortcut: shortcut('F'), onSelect: openFind },
          { label: tr('groups.view.settings'), icon: Settings, onSelect: () => ui.openModal({ kind: 'group', groupId: group.id }) },
          ...(remote ? [{ label: panelOpen ? tr('groups.view.hideScreen') : tr('groups.view.showScreen'), icon: Monitor, onSelect: () => (panelOpen ? setState({ rightOpen: false }) : ui.openRight('computer')) }] : []),
          'separator' as const,
          { label: tr('nav.group.delete'), icon: Trash2, danger: true, onSelect: () => deleteGroup(group) },
        ]}
      />
      <div className="chat-identity-side end no-drag"><BotComputerButton computers={computers} /></div>
    </header>
  );
}

/** the same author within 5 minutes: one run, the avatar only at its last bubble */
function sameRun(a: GroupMessage | undefined, b: GroupMessage | undefined): boolean {
  return !!a && !!b && a.from.kind === b.from.kind && a.from.botId === b.from.botId && Math.abs(b.createdAt - a.createdAt) < 5 * 60_000;
}

/** a room message Delete is offered on: one the computer has, on a computer that deletes messages */
const roomDeletable = (m: GroupMessage): boolean => !m.id.startsWith('local:') && canDeleteMessages();

/** who wrote it and when, behind a ⋯ that shows on hover, with Copy, and Delete */
function MessageDetails({ m }: { m: GroupMessage }) {
  const tr = useT();
  return (
    <span className={cn('flex shrink-0 self-center', BESIDE && LAST_LINE[m.from.kind === 'user' ? 'left' : 'right'], 'opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100 ab-within data-expanded:opacity-100')}>
      <Menu
        align={m.from.kind === 'user' ? 'end' : 'start'}
        trigger={(props) => <button {...props} type="button" aria-label={tr('groups.view.details')} className="ab-pill grid size-control-xs place-items-center rounded-md text-muted hover:bg-fg/5 hover:text-fg"><Icon icon={MoreHorizontal} size={15} /></button>}
        items={[
          { label: m.from.kind === 'user' ? tr('groups.view.you') : groupAuthorName(m.from), hint: timeOf(m.createdAt), onSelect: () => {}, disabled: true },
          'separator',
          ...(m.text ? [{ label: tr('groups.view.copy'), icon: Copy, onSelect: () => { void navigator.clipboard.writeText(m.text); } }] : []),
          ...(roomDeletable(m) ? ['separator' as const, { label: tr('common.delete'), icon: Trash2, danger: true, onSelect: () => deleteRoomMessage(m) }] : []),
        ]}
      />
    </span>
  );
}

/** A room message's right-click: its words as text or as Markdown, Delete last. */
function roomMessageMenu(m: GroupMessage, copy: 'chat.message.copyMessage' | 'chat.message.copyReply'): MenuItems {
  return [
    ...(m.text ? [
      { label: t(copy), icon: Copy, onSelect: () => void navigator.clipboard.writeText(stripMarkdown(m.text)) },
      { label: t('ctx.copyMarkdown'), icon: Code, onSelect: () => void navigator.clipboard.writeText(m.text) },
    ] : []),
    ...(roomDeletable(m) ? [...(m.text ? ['separator' as const] : []), { label: t('common.delete'), icon: Trash2, danger: true, onSelect: () => deleteRoomMessage(m) }] : []),
  ];
}

/** The files a room message carries, over its words as in a bot's chat: pictures side by side in one box, the rest as tiles. */
function RoomFiles({ files, sending }: { files: readonly FileAttachment[]; sending: boolean }) {
  const tr = useT();
  const on = sending ? tr('chat.send.uploading') : undefined;
  const pictures = files.filter(isPictureFile);
  return (
    <>
      {pictures.length ? <div className="mb-1 max-w-full"><ImageBox pictures={pictures.map((file) => ({ file, sending: on }))} /></div> : null}
      {files.map((file) => (isPictureFile(file) ? null : <div key={file.id} className="mb-1 max-w-full"><FileTile file={file} sending={on} /></div>))}
    </>
  );
}

/**
 * One room message, in the bubbles of a chat with one bot (`SENT_BUBBLE`, `REPLY_BUBBLE` and its run corners): yours
 * at the right in the group's colour; each bot's at the left, its picture beside the first bubble of its run and its
 * name (in its colour) over it; the ⋯ beside it for who and when, and Copy. AppuBot's notes centred.
 */
function RoomMessage({ m, prev, next, members, mine }: { m: GroupMessage; prev: GroupMessage | undefined; next: GroupMessage | undefined; members: readonly Bot[]; mine: { fill: string; ink: string } }) {
  const bot = useStore((s) => (m.from.kind === 'bot' ? s.bots.find((b) => b.id === m.from.botId) : undefined));
  // files attached by path ("Files: …" lines) as the chat's path chips, the rest with @Name as the bot's chip
  const { body, paths } = useMemo(() => splitFileLines(m.text), [m.text]);
  const text = useMemo(() => linkMentions(body, members), [body, members]);
  const parts = useMemo(() => (m.files ?? []).map((file) => ({ type: 'file' as const, file })), [m.files]);
  const deleted = useDeletedParts({ parts });
  const files = parts.filter((_, i) => !deleted.has(i)).map((p) => p.file);
  const first = !sameRun(prev, m);
  const themed = useMessagesTheme();
  // a chat's rhythm: 14px under each author's last bubble, 3px between bubbles of one run
  const gap = sameRun(m, next) ? 'pb-[3px]' : 'pb-3.5';
  if (m.from.kind === 'system') {
    return <div className="flex justify-center px-1 pb-3.5"><span className="ab-pill squircle rounded-control-sm bg-surface-2 px-3 py-1 text-note text-muted">{m.text}</span></div>;
  }
  const inRun = sameRun(m, next);
  const spot = first ? (inRun ? 'first' : 'only') : inRun ? 'middle' : 'last';
  if (m.from.kind === 'user') {
    // its files were deleted and it says nothing else
    if (!files.length && !m.text.trim()) return null;
    const worded = !!text || !!paths.length;
    // with files the two share one column, which has the message's width
    const wide = files.length ? 'max-w-full' : 'max-w-[80%]';
    const said = !worded ? null : themed ? (
      // the Messages theme: the theme's own bubble, the run's last one with the tail
      <Bubble side="out" at={m.createdAt} spot={spot} className={cn('w-max', wide)}>
        {paths.length ? <div className="mb-1.5 flex flex-wrap justify-end gap-1.5 last:mb-0">{paths.map((p) => <PathChip key={p} path={p} />)}</div> : null}
        {text ? <ChatMarkdown text={text} variant="user" /> : null}
      </Bubble>
    ) : (
      <div
        className={cn(SENT_BUBBLE, wide)}
        style={{ backgroundColor: mine.fill, color: mine.ink, '--ab-fg': mine.ink, '--ab-link': mine.ink } as React.CSSProperties}
      >
        {paths.length ? <div className="mb-1.5 flex flex-wrap justify-end gap-1.5 last:mb-0">{paths.map((p) => <PathChip key={p} path={p} />)}</div> : null}
        {text ? <ChatMarkdown text={text} variant="user" /> : null}
      </div>
    );
    return (
      // the room's grey and ink, resolved here (a custom property's var() is read where it is set), so the bubble below
      // can set --ab-fg for its own text without its fill following it
      <div className={cn('group/msg flex w-full items-center justify-end gap-1.5 px-1', gap)} onContextMenu={contextMenu(roomMessageMenu(m, 'chat.message.copyMessage'))} style={{ '--ab-room-sent': 'color-mix(in srgb, var(--ab-fg) 13%, var(--ab-content))', '--ab-room-sent-ink': 'var(--ab-fg)' } as React.CSSProperties}>
        <MessageDetails m={m} />
        {files.length ? (
          <div data-image-gallery className="flex max-w-[80%] min-w-0 flex-col items-end">
            <RoomFiles files={files} sending={m.id.startsWith('local:')} />
            {said}
          </div>
        ) : said}
      </div>
    );
  }
  const name = groupAuthorName(m.from);
  return (
    <div className={cn('group/msg flex w-full items-start gap-2 px-1', bot && 'bot-accent', gap)} onContextMenu={contextMenu(roomMessageMenu(m, 'chat.message.copyReply'))} style={bot ? (botAccentVars(bot.color) as React.CSSProperties) : undefined}>
      <span className="w-[28px] shrink-0">{first ? (bot ? <BotAvatar bot={bot} size={28} still /> : <span className="grid size-7 place-items-center rounded-full bg-surface-2 text-muted"><Icon icon={Users} size={13} /></span>) : null}</span>
      {themed ? (
        <Bubble side="in" at={m.createdAt} spot={spot} className="w-fit max-w-[80%]">
          {first ? <div className="mb-0.5 truncate text-ui font-medium" style={{ color: bot ? `color-mix(in srgb, ${bot.color} 82%, var(--ab-fg))` : undefined }}>{name}</div> : null}
          <ChatMarkdown text={text} />
        </Bubble>
      ) : (
      <div className="flex min-w-0 flex-1 flex-col items-start">
        {first ? <div className="mb-1 max-w-full truncate ps-1 text-note font-medium" style={{ color: bot ? `color-mix(in srgb, ${bot.color} 82%, var(--ab-fg))` : undefined }}>{name}</div> : null}
        <div className="flex max-w-full min-w-0 items-center gap-1.5">
          <div className={cn(REPLY_BUBBLE, BUBBLE_CORNERS[spot])}>
            <ChatMarkdown text={text} />
          </div>
          <MessageDetails m={m} />
        </div>
      </div>
      )}
      {themed ? <MessageDetails m={m} /> : null}
    </div>
  );
}

/** a member at work, under the room's messages like a chat's working row: its avatar's working motion and for how long */
function MemberWorkingRow({ groupId, botId }: { groupId: string; botId: string }) {
  const tr = useT();
  const bot = useStore((s) => s.bots.find((b) => b.id === botId));
  const needsYou = useStore((s) => s.threads.some((t) => t.source === 'group' && t.groupId === groupId && t.botId === botId && t.status === 'waiting'));
  const [since] = useState(() => memberWorkingSince(groupId, botId));
  if (!bot) return null;
  return (
    <div ref={syncAnimationsToTimelineOrigin} role="status" className="flex w-fit items-center gap-2 px-1 py-1">
      <BotAvatar bot={bot} size={26} mood={needsYou ? 'needs-you' : 'working'} />
      <span className={cn('text-copy text-muted', !needsYou && 'shimmer-group')}>
        {needsYou ? tr('groups.working.waiting', { name: bot.name }) : <Trans k="groups.working.working" params={{ name: bot.name, time: <span className="tabular-nums"><LiveElapsed since={since} /></span> }} />}
      </span>
    </div>
  );
}

type QuestionPart = Extract<Part, { type: 'question' }>;

/** The members' own threads for one of the group's threads (each answers it in a hidden thread of its own). */
function useMemberThreads(group: Group, chatId: string): Thread[] {
  const threads = useStore((s) => s.threads);
  return useMemo(() => threads.filter((t) => t.source === 'group' && t.groupId === group.id && (t.groupChatId ?? group.id) === chatId), [threads, group.id, chatId]);
}

/**
 * What the members ask while they work (a question, a form, a Vault card, a request card): it is raised in the
 * member's hidden thread, so the room reads it from there and shows it here under the messages, as the bot's chat
 * would, answered in place.
 */
function RoomAsks({ group, chatId }: { group: Group; chatId: string }) {
  const tr = useT();
  const mine = useMemberThreads(group, chatId);
  const busy = useMemo(() => mine.filter((t) => t.status === 'waiting' || t.status === 'running'), [mine]);
  // a member waiting on a question: read its thread (the question card's form comes with the message)
  useEffect(() => { for (const t of busy) void loadConversation(t.id); }, [busy]);
  const convo = useStore((s) => s.convo);
  const bots = useStore((s) => s.bots);
  const asks = useMemo(() => busy.flatMap((t) => {
    const c = convo[t.id];
    if (!c) return [];
    const last = [...c.ids].reverse().map((id) => c.byId[id]).find((m) => m?.role === 'agent');
    if (!last) return [];
    return last.parts.filter((p): p is QuestionPart => p.type === 'question' && p.answer === undefined && p.values === undefined && !p.declined).map((part) => ({ part, bot: bots.find((b) => b.id === t.botId) }));
  }), [busy, convo, bots]);
  if (!asks.length) return null;
  return (
    <>
      {asks.map(({ part, bot }) => (
        <div key={part.questionId} className={cn('flex w-full items-end gap-2 px-1 pb-3.5', bot && 'bot-accent')} style={bot ? (botAccentVars(bot.color) as React.CSSProperties) : undefined}>
          <span className="w-[26px] shrink-0">{bot ? <BotAvatar bot={bot} size={26} mood="needs-you" /> : null}</span>
          <div className="min-w-0 max-w-[88%] flex-1">
            {part.form ? <FormCard part={part} botName={bot?.name ?? tr('groups.aBot')} botId={bot?.id} expired={false} /> : <QuestionCard part={part} botName={bot?.name ?? tr('groups.aBot')} botColor={bot?.color} expired={false} />}
          </div>
        </div>
      ))}
    </>
  );
}

/** The members' approvals waiting in their hidden threads for this group thread: docked on the room's composer, as in a chat. */
function useRoomApprovals(group: Group, chatId: string) {
  const mine = useMemberThreads(group, chatId);
  const all = useStore((s) => s.pendingPermissions);
  return useMemo(() => { const ids = new Set(mine.map((t) => t.id)); return all.filter((p) => ids.has(p.threadId)).sort((a, b) => a.createdAt - b.createdAt); }, [mine, all]);
}

/**
 * The model every member answers this group on (`Group.providerId`/`modelId`/`effort`): "Each bot's own" until one is
 * picked, then that agent and model for all of them (each in its own group thread), with its effort.
 */
function GroupModelPicker({ group }: { group: Group }) {
  const tr = useT();
  const fallback = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const picked = !!group.providerId;
  const providerId = group.providerId ?? fallback;
  return (
    <ModelPicker
      context="bot"
      variant="chrome"
      side="top"
      align="end"
      label={tr('groups.model.label')}
      providerId={providerId}
      modelId={group.modelId ?? ''}
      effort={group.effort ?? ''}
      // nothing picked: no effort to set (each bot keeps its own)
      efforts={picked ? undefined : []}
      unset={{ label: tr('groups.model.each'), on: !picked, onReset: () => void updateGroup(group.id, { providerId: '' }) }}
      onChange={(n) => void updateGroup(group.id, {
        ...(n.providerId !== undefined && n.providerId !== group.providerId ? { providerId: n.providerId, modelId: n.modelId ?? '' } : n.modelId !== undefined ? { modelId: n.modelId } : {}),
        ...(n.effort !== undefined ? { effort: n.effort } : {}),
      })}
    />
  );
}

function RoomComposer({ group, chatId, working, members, onSend, said }: { group: Group; chatId: string; working: boolean; members: readonly Bot[]; onSend: (text: string, files?: File[]) => Promise<boolean>; said: Spot }) {
  const tr = useT();
  const pending = useRoomApprovals(group, chatId);
  // the group's goal in this thread, if one is on or just ended
  const goal = groupChats(group).find((c) => c.id === chatId)?.goal;
  const asker = useStore((s) => (pending.length ? s.bots.find((b) => b.id === pending[0]!.botId) : undefined));
  // the + menu: name a member (they answer it) or everyone (typing @ offers the same, at the caret: Composer's menu)
  const mentionItems = useCallback((insert: (text: string) => void): MenuItem[] => [
    ...members.map((b) => ({ label: tr('groups.ask', { name: b.name }), leading: <BotAvatar bot={b} size={16} still />, onSelect: () => insert(`@${b.name} `) })),
    ...(members.length > 1 ? [{ label: tr('groups.askEveryone'), icon: Users, onSelect: () => insert('@everyone ') }] : []),
  ], [members, tr]);
  const dock = useDockHeight();
  // the chat's own composer: words, and files where the room's computer takes them; the pickers under it belong to a bot's thread;
  // with the glass on (macOS) it floats over the chat's foot, as a bot's chat's does (index.css)
  return (
    <div ref={dock} className="chat-dock relative shrink-0 px-5 pb-4">
      <div className="chat-column">
        {pending.length ? <ApprovalBar requests={pending} botName={asker?.name ?? tr('groups.aBot')} /> : goal ? <GoalCard goal={goal} unit="messages" onAct={(action) => void call('groups.goal', { id: group.id, ...(chatId !== group.id ? { chatId } : {}), action }, { errorTitle: tr('groups.goalFailed') })} /> : null}
        <SaidHere spot={said} look="bar" />
        <Composer
          key={chatId}
          docked={pending.length > 0}
          draftKey={`group:${chatId}`}
          placeholder={tr('composer.message', { name: group.name })}
          plain
          onStop={working ? () => void stopGroup(group.id) : undefined}
          addItems={mentionItems}
          mentionable={members}
          footer={<GroupModelPicker group={group} />}
          takesFiles={roomTakesFiles()}
          onVoiceText={(text) => onSend(text)}
          onSend={(text, _images, files) => onSend(text, files)}
        />
      </div>
    </div>
  );
}

/** What an empty group's landing offers: things a few bots really do together, the first always the same. */
function groupSuggestions(members: readonly Bot[]): string[] {
  const [a, b] = members;
  return [
    t('groups.suggest.hi'),
    ...(a && b ? [t('groups.suggest.draft', { a: a.name, b: b.name })] : []),
    t('groups.suggest.launch'),
    t('groups.suggest.research'),
  ].slice(0, 4);
}

/**
 * An empty group thread (the chat's own landing, EmptyThread): the group's turning ring of bots, "Message <group>",
 * who is in it and who leads, and a few things to hand them that send on click. GroupView puts the dithered field behind.
 */
function GroupLanding({ group, members, loaded, failed, onRetry, onPick }: { group: Group; members: readonly Bot[]; loaded: boolean; failed: boolean; onRetry: () => void; onPick: (text: string) => void }) {
  const tr = useT();
  const suggestions = useMemo(() => groupSuggestions(members), [members]);
  const lead = members.find((b) => b.id === group.leadId) ?? members.find((b) => b.chief);
  const names = members.map((b) => b.name);
  const who = names.length > 1 ? tr('groups.landing.and', { list: names.slice(0, -1).join(', '), last: names[names.length - 1]! }) : names[0] ?? tr('sidebar.noBots');
  return (
    <div className="chat-landing relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 pb-8">
      <div className="chat-column flex animate-[message-enter_240ms_var(--ease-out-quint)_both] flex-col items-center text-center">
        <GroupTile members={[...members]} size={members.length > 1 ? 76 : 44} />
        <h1 className="mt-4 text-display font-normal tracking-[-0.015em] text-fg/95">{tr('composer.message', { name: group.name })}</h1>
        <p className="mt-2 max-w-[30rem] text-copy text-muted">
          {loaded ? (lead ? tr('groups.landing.descLead', { who, lead: lead.name }) : tr('groups.landing.desc', { who })) : failed ? tr('groups.error.read') : tr('groups.loading')}
        </p>
        {failed && !loaded ? <Button size="sm" className="mt-4" onClick={onRetry}>{tr('chat.failure.retry')}</Button> : null}
        {loaded && members.length ? (
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {suggestions.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onPick(t)}
                className="ab-press ab-pill squircle inline-flex h-control-lg items-center rounded-control bg-[color-mix(in_srgb,var(--ab-fg)_5%,var(--ab-content))] px-3.5 text-copy font-medium text-fg-2 shadow-edge hover:bg-[color-mix(in_srgb,var(--ab-fg)_9%,var(--ab-content))] hover:text-fg focus-visible:outline-none"
              >
                {t}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** where each room was being read when it was left away from its end */
const readingAt = new Map<string, number>();

export function GroupView() {
  const tr = useT();
  const group = useStore((s) => s.groups.find((g) => g.id === s.selectedGroupId));
  const chat = group ? currentGroupChat(group) : undefined;
  const chatId = chat?.id;
  const messages = useStore((s) => (chatId ? s.groupMessages[chatId] : undefined)) ?? [];
  const loaded = useStore((s) => (chatId ? !!s.groupLoaded[chatId] : false));
  const conn = useStore((s) => s.conn);
  const { animatedBackground, chatBackground } = useAppearancePrefs();
  const overPicture = chatBackground !== 'none';
  const wallpaper = useMessagesTheme() || overPicture;
  const allBots = useStore((s) => s.bots);
  const members = useMemo(() => (group ? group.botIds.map((b) => allBots.find((x) => x.id === b)).filter((b): b is Bot => !!b) : []), [group, allBots]);
  const more = useStore((s) => (chatId ? !!s.groupMore[chatId] : false));
  const scroller = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(true);
  const id = group?.id;
  /** the thread whose messages couldn't be read: the room says so, with Try again */
  const [failed, setFailed] = useState<string | null>(null);
  const read = useCallback((groupId: string, chat: string) => {
    void loadGroup(groupId, chat).then((ok) => setFailed((f) => (ok ? (f === chat ? null : f) : chat)));
  }, []);
  useEffect(() => { if (id && chatId && conn === 'connected') read(id, chatId); }, [id, chatId, conn, loaded, read]);
  // the members working in this thread (a computer from before threads doesn't say where: all of them)
  const working = group ? group.working.filter((b) => !group.workingIn?.[b] || group.workingIn[b] === chatId) : [];
  // the chat's date lines too: at the start and wherever the room picks up again after a while
  const rows = useMemo(() => {
    const list = messages.filter((m) => groupChatOf(m) === chatId);
    const labels = conversationSeparators(list);
    return list.map((m, i, l) => ({ m, prev: labels[i] ? undefined : l[i - 1], next: labels[i + 1] ? undefined : l[i + 1], label: labels[i] ?? null }));
  }, [messages, chatId]);
  // follow the end while new messages come, unless the user scrolled up; sending (or the arrow) goes back to it
  const count = rows.length;
  const busy = working.join(',');
  useLayoutEffect(() => { const el = scroller.current; if (el && stuck) el.scrollTop = el.scrollHeight; }, [count, busy, chatId, stuck]);
  /** when the reader left the end: the bots' messages after it are new to them, and the arrow counts them */
  const [leftAt, setLeftAt] = useState<number | null>(null);
  /** our own glide to the end: its scroll events aren't the reader leaving it */
  const gliding = useRef(0);
  // each room opens at its end, or where it was being read when it was left
  useLayoutEffect(() => {
    const el = scroller.current;
    const at = chatId ? readingAt.get(chatId) : undefined;
    setStuck(at === undefined);
    setLeftAt(null);
    if (el && at !== undefined) el.scrollTop = at;
  }, [chatId]);
  const latest = rows[rows.length - 1]?.m.createdAt ?? 0;
  const fresh = leftAt === null ? 0 : rows.reduce((n, r) => n + (r.m.from.kind === 'bot' && r.m.createdAt > leftAt ? 1 : 0), 0);
  // older messages, a page at a time, as the reader nears the top; where they were reading stays put
  const [paging, setPaging] = useState(false);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const firstId = rows[0]?.m.id;
  useLayoutEffect(() => {
    const el = scroller.current;
    const at = anchor.current;
    anchor.current = null;
    if (el && at && !stuck) el.scrollTop = at.top + (el.scrollHeight - at.height);
  }, [firstId]);
  /** the next older page, where the reader is staying put; whether any came */
  const older = async (): Promise<boolean> => {
    const el = scroller.current;
    if (!id || !chatId || !el) return false;
    setPaging(true);
    anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    try { return await loadOlderGroup(id, chatId); } finally { setPaging(false); }
  };
  const pageOlder = (el: HTMLElement) => {
    if (!more || paging || el.scrollTop > 200) return;
    void older();
  };
  const transcript = useRef<HTMLDivElement>(null);
  // a picture takes its own shape once it is here: the end stays in view for whoever is at it
  const drawn = rows.length > 0 || working.length > 0;
  useEffect(() => {
    const el = transcript.current;
    if (!el || !stuck) return;
    const grown = new ResizeObserver(() => { const s = scroller.current; if (s) s.scrollTop = s.scrollHeight; });
    grown.observe(el);
    return () => grown.disconnect();
  }, [stuck, chatId, drawn]);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (atEnd) gliding.current = 0;
    if (!atEnd && Date.now() < gliding.current) return;
    setStuck(atEnd);
    if (chatId && atEnd) readingAt.delete(chatId); else if (chatId) readingAt.set(chatId, el.scrollTop);
    setLeftAt((l) => (atEnd ? null : l ?? latest));
    pageOlder(el);
  };
  const toEnd = () => {
    const el = scroller.current;
    setStuck(true);
    setLeftAt(null);
    if (!el) return;
    gliding.current = Date.now() + 600;
    el.scrollTo({ top: el.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const send = useCallback(async (text: string, files?: File[]): Promise<boolean> => {
    if (!id || !chatId) return false;
    setStuck(true);
    setLeftAt(null);
    return sendGroupMessage(id, chatId, text, files);
  }, [id, chatId]);
  // your bubbles wear the group's colour (its lead's, else its first member's), as a chat's wear its bot's
  // your own messages in a room are a neutral grey a step lighter than the bots' bubbles, never a bot's colour: in a
  // room of several bots one bot's colour reads as that bot's (the owner's call, 2026-11-18)
  const mine = { fill: 'var(--ab-room-sent)', ink: 'var(--ab-room-sent-ink)' };
  const said = useSpot('chat', `group:${chatId ?? ''}`);
  if (!group || !chat || !chatId) return null;
  const empty = !rows.length && !working.length;
  // a tap on the field ripples in a member's colour, a different one at random each time
  const memberColours = members.map((b) => b.color);
  return (
    <div {...said.here} className={cn(CHAT_FRAME, 'chat-float chat-identity-frame')}>
    <GroupHeader group={group} chat={chat} members={members} />
    <div className={cn('page-panel chat-wallpaper room-accent relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', overPicture && 'chat-over-picture')}>
      <ChatBackground />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* the chat's landing: the dithered field fills an empty thread, continuous under the composer */}
        {empty && animatedBackground && chatBackground === 'none' ? <DitherBackground colours={memberColours} /> : null}
        {empty ? (
          <GroupLanding key={chatId} group={group} members={members} loaded={loaded} failed={failed === chatId} onRetry={() => read(group.id, chatId)} onPick={(text) => void send(text)} />
        ) : (
          // the transcript's own frame: a 20px gutter, the scrollbar's track outside the chat's column, its resting gap at the end
          <div className="relative flex min-h-0 flex-1 flex-col">
          <div ref={scroller} onScroll={onScroll} className={cn('min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-5 [overflow-anchor:none] [scrollbar-gutter:stable]', wallpaper && 'chat-top-mask')}>
            <div ref={transcript} className="chat-column chat-transcript flex flex-col pt-4">
              {failed === chatId && !loaded ? (
                <div className="flex items-center justify-center gap-3 pb-3.5">
                  <span className="text-ui text-muted">{tr('groups.error.read')}</span>
                  <Button size="sm" onClick={() => read(group.id, chatId)}>{tr('chat.failure.retry')}</Button>
                </div>
              ) : null}
              {paging ? <div className="flex justify-center pb-3 text-muted"><Spinner size={14} /></div> : null}
              {rows.map(({ m, prev, next, label }) => (
                <Fragment key={m.id}>
                  {label ? <Separator label={label} /> : null}
                  <RoomMessage m={m} prev={prev} next={next} members={members} mine={mine} />
                </Fragment>
              ))}
              <RoomAsks group={group} chatId={chatId} />
              {working.map((b) => <MemberWorkingRow key={b} groupId={group.id} botId={b} />)}
              <div aria-hidden className="chat-end-room h-11 shrink-0" />
            </div>
          </div>
          {/* the room's messages fade out under its floating header, as a bot's chat's do (chatIdentity.css) */}
          {wallpaper ? null : <div aria-hidden className="chat-top-fade pointer-events-none absolute inset-x-0 top-0 z-10" />}
          <JumpButton show={!stuck} fresh={fresh} onJump={toEnd} />
          <FindBar
            scope={chatId}
            root={() => transcript.current}
            hasMore={more}
            onJump={() => { setStuck(false); setLeftAt((l) => l ?? latest); }}
            loadOlder={(done) => void older().then((any) => done(any ? 1 : 0), () => done(0))}
          />
          </div>
        )}
        <RoomComposer group={group} chatId={chatId} working={working.length > 0} members={members} onSend={send} said={said} />
      </div>
    </div>
    </div>
  );
}
