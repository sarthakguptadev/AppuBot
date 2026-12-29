import { applyDelta, groupChatOf, groupChats, messagePreview, ownThread, setPart, type EventName, type EventPayload, type Message, type Part, type Snapshot, type TeachSession } from '@appubot/protocol';
import { FRAME_RING, arriveMessage, byId, chatInFront, dropMessage, dropThreads, getState, groupThreadOf, hydrate, isChannelThread, isGroupThread, pushToast, dismissToast, seenOnScreen, setState, toastHere, ui, updateMessage, updateToast, upsertBy, upsertThread, type Toast } from './store';
import { absorbSent, isLocalId } from './outbox';
import { forgetBot } from './botRemoval';
import { layOverStore, noteServerEvent } from './optimistic';
import { activeComputer, rpc } from './gateway';
import { settingsFromServer } from './choices';
import { filesDeleted } from './deletedFiles';
import { remember } from './remembered';
import { workflowDeleted, workflowFolders, workflowRun, workflowUpdated, workflowVersions } from '../features/workflows/workflowsClient';
import { workflowChatEdited, workflowChatUpdated } from '../features/workflows/workflowChatClient';
import { boardSpotOf, openWorkflow, workflowOnScreen } from '../features/workflows/madeToast';
import { useRuns } from '../features/workflows/workflowsClient';
import { endsNothingNewRun } from '@appubot/chat-core';
import { t as tr } from './i18n';
import { LONG_TURN_MS, playBotAct } from './botActs';
import { pushNews } from './done';
import { IS_WEB } from './platform';
import { APP_SPOT } from './said';

type P<E extends EventName> = EventPayload<E>;

const liveCallListeners = new Set<(e: P<'liveCall.event'>) => void>();
/** A live call's words and end as they come (`features/voice/liveCall.ts`). */
export function onLiveCallEvent(fn: (e: P<'liveCall.event'>) => void): () => void {
  liveCallListeners.add(fn);
  return () => { liveCallListeners.delete(fn); };
}

const turnListeners = new Set<(threadId: string, botId: string | undefined, status: string) => void>();
/** A reply finished on this computer (the Usage page reads its numbers again). */
export function onTurnDone(fn: (threadId: string, botId: string | undefined, status: string) => void): () => void {
  turnListeners.add(fn);
  return () => { turnListeners.delete(fn); };
}

const folderListeners = new Set<() => void>();
/** The Library's folders changed on this computer, here or elsewhere (`features/library/useFolders.ts`). */
export function onLibraryFolders(fn: () => void): () => void {
  folderListeners.add(fn);
  return () => { folderListeners.delete(fn); };
}

function stub(threadId: string, messageId: string): () => Message {
  const now = Date.now();
  return () => ({ id: messageId, threadId, role: 'agent', parts: [], status: 'streaming', via: 'desktop', createdAt: now, updatedAt: now });
}

/**
 * A reply's first word (a delta, a part, a question) for a message not here yet: it comes in through `arriveMessage`,
 * so it takes the working row placed under a message sent from here instead of opening a second one.
 */
/** what a toast about `threadId` (a question, an approval, a failed reply) opens: a group's room, a workflow's board, or the chat */
/** a workflow's own thread whose workflow is on screen: what it asks shows on the board */
function onBoardNow(threadId: string): boolean {
  const s = getState();
  const spot = boardSpotOf(threadId, s.threads, useRuns.getState().byWorkflow);
  return !!spot && workflowOnScreen(s, spot.workflowId) && document.hasFocus();
}

function toastOpens(threadId: string): Pick<Toast, 'threadId' | 'groupId' | 'groupChatId' | 'workflowId' | 'workflowStep'> {
  const s = getState();
  const room = groupThreadOf(s, threadId);
  if (room) return { groupId: room.groupId, groupChatId: room.chatId };
  return boardSpotOf(threadId, s.threads, useRuns.getState().byWorkflow) ?? { threadId };
}

function ensureReply(threadId: string, messageId: string): void {
  const c = getState().convo[threadId];
  if (c && !c.byId[messageId]) arriveMessage(threadId, stub(threadId, messageId)());
}

function patchThreadPreview(threadId: string, msg: Message | undefined): void {
  if (!msg) return;
  const preview = messagePreview(msg);
  if (!preview) return;
  setState((s) => ({ threads: s.threads.map((t) => (t.id === threadId ? { ...t, lastMessagePreview: preview, updatedAt: Math.max(t.updatedAt, msg.updatedAt) } : t)) }));
}

/**
 * Single reducer for every gateway event (wired through client.onAny).
 * `hello` carries the snapshot (emitted by GatewayClient after a successful connect).
 */
export function applyEvent(event: EventName | 'hello', payload: unknown): void {
  // changes made here and still on their way stay shown over what the computer says meanwhile (lib/optimistic.ts)
  noteServerEvent(event, payload);
  applyServerEvent(event, payload);
  layOverStore();
}

const teachLive = (t: TeachSession | null | undefined): t is TeachSession => !!t && (t.status === 'recording' || t.status === 'summarizing');

/**
 * A teach session the computer is still running shows again after the window reloads, the connection comes back or
 * the computer comes back on screen (the hello carries none): its banner, with Stop.
 */
function readTeach(): void {
  const from = activeComputer();
  // (a window with no connection yet skips it: the next hello asks)
  Promise.resolve().then(() => rpc('teach.status')).then(
    (t) => {
      if (activeComputer() !== from) return;
      setState((s) => (teachLive(t) ? { teach: t } : teachLive(s.teach) ? { teach: null } : {}));
    },
    () => undefined,
  );
}

/** The bot whose chat a thread is. */
const botOfThread = (threadId: string): string | undefined => getState().threads.find((t) => t.id === threadId)?.botId;

/** the last warning said over the page on the web */
let warned: { id: string; ts: number } | null = null;

function applyServerEvent(event: EventName | 'hello', payload: unknown): void {
  switch (event) {
    case 'hello':
      hydrate(payload as Snapshot);
      // settings picks still on their way stay on top (lib/choices.ts)
      settingsFromServer((payload as Snapshot).settings);
      readTeach();
      return;

    /* ---------- bots ---------- */
    case 'bot.updated': {
      const bot = payload as P<'bot.updated'>;
      const made = getState().hydrated && !getState().bots.some((b) => b.id === bot.id);
      setState((s) => ({ bots: upsertBy(s.bots, bot, byId), selectedBotId: s.selectedBotId ?? bot.id }));
      if (made) playBotAct(bot.id, 'appear');
      return;
    }
    case 'character.updated': {
      const c = payload as P<'character.updated'>;
      setState((s) => ({ characters: upsertBy(s.characters, c, byId), charactersSupported: true }));
      return;
    }
    case 'character.removed': {
      const { id } = payload as P<'character.removed'>;
      setState((s) => ({ characters: s.characters.filter((c) => c.id !== id) }));
      return;
    }
    case 'bot.deleted': {
      const { id } = payload as P<'bot.deleted'>;
      forgetBot(id);
      return;
    }

    /* ---------- threads ---------- */
    case 'thread.updated': {
      upsertThread(payload as P<'thread.updated'>);
      ui.syncSelection();
      return;
    }
    case 'thread.deleted': {
      const { id } = payload as P<'thread.deleted'>;
      // the thread on screen goes back to the bot's current one
      dropThreads([id]);
      ui.syncSelection();
      return;
    }

    /* ---------- messages ---------- */
    case 'message.created': {
      const m = payload as P<'message.created'>;
      // a message sent from here: its copy gives way (same row) and nothing more goes out for it; the bot's reply takes
      // the working row under it (lib/outbox.ts)
      if (m.role === 'user' && m.clientId && isLocalId(m.clientId)) absorbSent(m.clientId);
      arriveMessage(m.threadId, m);
      // (a routine's prompt never is the preview: its reply is, unless that had nothing to say)
      if (m.role === 'user' && m.via !== 'routine') patchThreadPreview(m.threadId, m);
      return;
    }
    case 'message.delta': {
      const d = payload as P<'message.delta'>;
      ensureReply(d.threadId, d.messageId);
      updateMessage(d.threadId, d.messageId, (m) => {
        const existing = m.parts[d.partIndex];
        if (existing) m.parts[d.partIndex] = { ...existing } as Part; // never mutate the previous snapshot's part
        applyDelta(m, d.partIndex, d.partType, d.delta);
        if (m.status !== 'streaming') m.status = 'streaming';
      }, stub(d.threadId, d.messageId));
      return;
    }
    case 'message.part': {
      const d = payload as P<'message.part'>;
      ensureReply(d.threadId, d.messageId);
      updateMessage(d.threadId, d.messageId, (m) => { setPart(m, d.partIndex, d.part); }, stub(d.threadId, d.messageId));
      return;
    }
    case 'message.reactions': {
      const d = payload as P<'message.reactions'>;
      const was = getState().convo[d.threadId]?.byId[d.messageId];
      const before = was?.reactions?.find((r) => r.by === 'user')?.emoji;
      const now = d.reactions.find((r) => r.by === 'user')?.emoji;
      updateMessage(d.threadId, d.messageId, (m) => { m.reactions = d.reactions; });
      const botId = was?.role === 'agent' ? (was.from?.botId ?? botOfThread(d.threadId)) : undefined;
      if (botId && now && now !== before) playBotAct(botId, /❤|♥|😍|🥰|💕|💖|💗|💘|💞|😘/u.test(now) ? 'love' : 'nod');
      return;
    }
    case 'message.deleted': {
      const d = payload as P<'message.deleted'>;
      dropMessage(d.threadId, d.messageId);
      return;
    }
    case 'message.completed': {
      const d = payload as P<'message.completed'>;
      updateMessage(d.threadId, d.messageId, (m) => {
        m.status = d.status;
        m.stopReason = d.stopReason;
        m.error = d.error;
        // what the bot offered as your next step with this reply (the pills under it: features/chat/Suggestions.tsx)
        if (d.followUps) m.followUps = d.followUps;
        m.updatedAt = Date.now();
      });
      const s = getState();
      // a routine's run with nothing to say ("✓") folds away in the chat: not the preview, not unread (the computer says
      // so; one from before `nothingNew` is read here from what the chat holds)
      const conv = s.convo[d.threadId];
      const nothingNew = d.status === 'complete' && (d.nothingNew ?? (!!conv && endsNothingNewRun(conv.ids.map((id) => conv.byId[id]!).filter(Boolean), d.messageId)));
      if (!nothingNew) patchThreadPreview(d.threadId, conv?.byId[d.messageId]);
      // a reply you haven't looked at yet: a dot on the thread and its bot (Telegram chats are read in Telegram)
      const seen = chatInFront(s, document.hasFocus()) === d.threadId;
      // a workflow's own thread (its chat, a step's) is read on its board: never unread in the bot's lists
      const known = s.threads.some((t) => t.id === d.threadId && ownThread(t));
      if (known && !isChannelThread(s, d.threadId) && !isGroupThread(s, d.threadId) && d.status !== 'cancelled' && !seen && !nothingNew) ui.markUnread(d.threadId, d.messageId);
      const reply = conv?.byId[d.messageId];
      const botId = reply?.from?.botId ?? botOfThread(d.threadId);
      for (const fn of turnListeners) fn(d.threadId, botId, d.status);
      if (botId && d.status === 'error') playBotAct(botId, 'sad');
      else if (botId && d.status === 'complete' && reply && Date.now() - reply.createdAt >= LONG_TURN_MS) playBotAct(botId, 'proud');
      if (d.status === 'error' && !seenOnScreen(s, d.threadId) && toastHere(s)) {
        // the computer's own notice of it, right after, takes this one's place (below)
        pushNews({ id: `failed:${d.threadId}`, title: tr('app.toast.runFailed'), body: d.error ?? tr('app.toast.runFailed.body'), level: 'error', ...toastOpens(d.threadId) });
      }
      return;
    }
    case 'question.asked': {
      const q = payload as P<'question.asked'>;
      ensureReply(q.threadId, q.messageId);
      updateMessage(q.threadId, q.messageId, (m) => {
        if (!m.parts.some((p) => p.type === 'question' && p.questionId === q.questionId)) {
          m.parts.push({ type: 'question', questionId: q.questionId, question: q.question, options: q.options });
        }
      }, stub(q.threadId, q.messageId));
      if (!seenOnScreen(getState(), q.threadId) && !onBoardNow(q.threadId) && toastHere(getState())) {
        // a member's question in a group opens the room, and a workflow's its board, never the hidden thread
        pushNews({ title: tr('app.toast.question'), body: q.question, level: 'info', ...toastOpens(q.threadId) });
      }
      return;
    }

    /* ---------- permissions ---------- */
    case 'permission.requested': {
      const p = payload as P<'permission.requested'>;
      setState((s) => ({ pendingPermissions: upsertBy(s.pendingPermissions, p, byId) }));
      if (!seenOnScreen(getState(), p.threadId) && !onBoardNow(p.threadId) && toastHere(getState())) {
        pushNews({ title: tr('app.toast.approval'), body: p.title, level: 'warning', ...toastOpens(p.threadId) });
      }
      return;
    }
    case 'permission.resolved': {
      const { id } = payload as P<'permission.resolved'>;
      setState((s) => ({ pendingPermissions: s.pendingPermissions.filter((p) => p.id !== id) }));
      return;
    }

    /* ---------- computer ---------- */
    // live view's pictures go to a phone watching the screen; this window is on that screen already
    case 'computer.live':
    case 'computer.liveVideo':
    case 'computer.liveState':
      return;
    // a bot's browser's live view: its own session listens (features/browser/browserSession.ts)
    case 'browser.frame':
    case 'browser.state':
      return;
    case 'computer.status':
      setState({ computer: payload as P<'computer.status'> });
      return;
    case 'computer.frame': {
      const f = payload as P<'computer.frame'>;
      setState((s) => ({
        frame: f,
        actionFrames: f.action || f.threadId ? [...s.actionFrames.filter((x) => x.id !== f.id), f].slice(-FRAME_RING) : s.actionFrames,
      }));
      return;
    }
    case 'computer.action': {
      const a = payload as P<'computer.action'>;
      setState((s) => ({ lastAction: a, actions: [...s.actions, a].slice(-FRAME_RING) }));
      return;
    }

    /* ---------- providers ---------- */
    case 'provider.updated': {
      const p = payload as P<'provider.updated'>;
      setState((s) => ({ providers: upsertBy(s.providers, p, byId) }));
      return;
    }
    case 'providers.updated':
      setState({ providers: payload as P<'providers.updated'> });
      return;
    case 'providers.limits':
      setState({ limits: payload as P<'providers.limits'>, limitsSupported: true });
      return;
    case 'providers.catalog': {
      const list = payload as P<'providers.catalog'>;
      setState((s) => ({ catalogs: { ...s.catalogs, ...Object.fromEntries(list.map((c) => [c.providerId, c])) } }));
      return;
    }

    /* ---------- skills & teach ---------- */
    case 'skill.updated': {
      const k = payload as P<'skill.updated'>;
      setState((s) => ({ skills: upsertBy(s.skills, k, (x) => `${x.botId ?? ''}/${x.name}`) }));
      return;
    }
    case 'skill.deleted': {
      const d = payload as P<'skill.deleted'>;
      setState((s) => ({ skills: s.skills.filter((k) => !(k.name === d.name && (k.botId ?? '') === d.botId)) }));
      return;
    }
    case 'teach.updated': {
      const t = payload as P<'teach.updated'>;
      const prev = getState().teach;
      setState({ teach: t.status === 'cancelled' ? null : t });
      // the skill is saved: said, never navigated to (the person may be busy with another bot); the banner keeps its
      // Open chat until dismissed
      if (t.status === 'done' && prev?.status !== 'done') {
        pushNews({ title: tr('app.toast.skillSaved'), body: t.skillName ? tr('app.toast.skillSaved.named', { name: t.skillName }) : tr('app.toast.skillSaved.body'), level: 'success', threadId: t.threadId });
      } else if (t.status === 'error') {
        pushNews({ title: tr('app.toast.teachFailed'), body: t.error ?? tr('app.toast.teachFailed.body'), level: 'error' });
      }
      return;
    }

    case 'library.folders': {
      for (const l of folderListeners) l();
      return;
    }

    /* ---------- routines, channels ---------- */
    case 'routine.updated': {
      const r = payload as P<'routine.updated'>;
      setState((s) => ({ routines: upsertBy(s.routines, r, byId) }));
      return;
    }
    case 'routine.deleted': {
      const { id } = payload as P<'routine.deleted'>;
      setState((s) => ({ routines: s.routines.filter((r) => r.id !== id) }));
      return;
    }
    case 'group.updated': {
      const g = payload as P<'group.updated'>;
      setState((s) => ({ groups: upsertBy(s.groups, g, byId), groupsSupported: true }));
      return;
    }
    case 'group.removed': {
      const { id } = payload as P<'group.removed'>;
      setState((s) => {
        const gone = s.groups.find((g) => g.id === id);
        const keys = gone ? groupChats(gone).map((c) => c.id) : [id];
        const groupMessages = { ...s.groupMessages }; const groupLoaded = { ...s.groupLoaded }; const groupMore = { ...s.groupMore };
        for (const k of keys) { delete groupMessages[k]; delete groupLoaded[k]; delete groupMore[k]; }
        return { groups: s.groups.filter((g) => g.id !== id), groupMessages, groupLoaded, groupMore, ...(s.selectedGroupId === id ? { selectedGroupId: null } : {}) };
      });
      return;
    }
    case 'group.message': {
      const m = payload as P<'group.message'>;
      setState((s) => {
        const key = groupChatOf(m);
        const list = s.groupMessages[key] ?? [];
        // a message sent from here: its copy (same clientId) gives way
        const rest = list.filter((x) => x.id !== m.id && !(m.clientId && x.clientId === m.clientId));
        return { groupMessages: { ...s.groupMessages, [key]: [...rest, m].sort((a, b) => a.createdAt - b.createdAt) } };
      });
      // (its toast, when one is due, comes from the computer's own notice: the `notification` event)
      return;
    }
    case 'group.messageDeleted': {
      const d = payload as P<'group.messageDeleted'>;
      const key = d.chatId ?? d.groupId;
      setState((s) => (s.groupMessages[key]?.some((m) => m.id === d.messageId) ? { groupMessages: { ...s.groupMessages, [key]: s.groupMessages[key]!.filter((m) => m.id !== d.messageId) } } : {}));
      return;
    }
    case 'channel.updated': {
      const c = payload as P<'channel.updated'>;
      setState((s) => ({ channels: upsertBy(s.channels, c, (x) => x.id) }));
      return;
    }
    case 'channel.removed': {
      const { id } = payload as P<'channel.removed'>;
      setState((s) => ({ channels: s.channels.filter((c) => c.id !== id) }));
      return;
    }
    case 'messenger.updated': {
      const m = payload as P<'messenger.updated'>;
      setState((s) => ({ messengers: upsertBy(s.messengers, m, (x) => x.id) }));
      return;
    }
    case 'messenger.removed': {
      const { id } = payload as P<'messenger.removed'>;
      setState((s) => ({ messengers: s.messengers.filter((m) => m.id !== id) }));
      return;
    }
    case 'apps.updated':
      setState({ apps: payload as P<'apps.updated'> });
      return;
    /* custom connectors: Settings › Apps keeps them while it shows them (features/apps/connectorsData) */
    case 'connectors.updated':
      return;

    /* ---------- devices & pairing ---------- */
    case 'device.updated': {
      const d = payload as P<'device.updated'>;
      setState((s) => ({ devices: upsertBy(s.devices, d, byId) }));
      return;
    }
    case 'device.deleted': {
      const { id } = payload as P<'device.deleted'>;
      setState((s) => ({ devices: s.devices.filter((d) => d.id !== id) }));
      return;
    }
    case 'pairing.updated':
      setState({ pairing: payload as P<'pairing.updated'> });
      return;
    case 'connect.status':
      // AppuBot Connect's state also rides system.updated; this keeps the Devices row fresh between those
      setState((s) => (s.system ? { system: { ...s.system, connect: payload as P<'connect.status'> } } : {}));
      return;

    /* ---------- files, settings, system ---------- */
    case 'file.created': {
      const { botId, ...f } = payload as P<'file.created'>;
      // the Files tab lists one bot's files: another bot's, or a file of no chat, isn't one of them
      setState((s) => (botId && botId === s.filesBot ? { files: [f, ...s.files.filter((x) => x.id !== f.id)].slice(0, 100) } : {}));
      return;
    }
    case 'files.deleted':
      filesDeleted((payload as P<'files.deleted'>).ids);
      return;
    case 'settings.updated':
      settingsFromServer(payload as P<'settings.updated'>);
      return;
    case 'system.updated':
      setState({ system: payload as P<'system.updated'> });
      return;
    case 'voice.status':
      setState({ voice: payload as P<'voice.status'> });
      return;
    case 'liveCall.event':
      for (const fn of liveCallListeners) fn(payload as P<'liveCall.event'>);
      return;
    case 'backup.status':
      remember('backup', payload);
      return;
    case 'dashboard.updated':
      remember('dashboard', payload);
      return;
    case 'workflow.updated':
      workflowUpdated(payload as P<'workflow.updated'>);
      return;
    case 'workflow.deleted':
      workflowDeleted((payload as P<'workflow.deleted'>).id);
      return;
    case 'workflow.run':
      workflowRun(payload as P<'workflow.run'>);
      return;
    case 'workflow.folders':
      workflowFolders(payload);
      return;
    case 'workflow.versions':
      workflowVersions(payload as P<'workflow.versions'>);
      return;
    case 'workflow.chat':
      workflowChatUpdated(payload);
      return;
    case 'workflow.chat.edit':
      workflowChatEdited(payload as P<'workflow.chat.edit'>);
      return;
    case 'notification': {
      const n = payload as P<'notification'>;
      // main sends a notice here only while the app is in front, or when its OS notification couldn't go out. A
      // question or an approval has its own toast (above) then, unless that one stayed away for an OS notification
      // that failed
      // A notice about the thread on screen (a reply that just finished there) needs none
      const s = getState();
      if (n.threadId && seenOnScreen(s, n.threadId) && document.hasFocus()) return;
      if (n.kind && toastHere(s)) return;
      // a failed reply already has a toast (above): it becomes this notice, which names the bot
      if (n.level === 'error' && n.threadId && updateToast(`failed:${n.threadId}`, { title: n.title, body: n.body })) return;
      // a group's notice (a member's report, its goal done or stuck): the room on screen needs none
      if (n.groupId && s.selectedGroupId === n.groupId && s.settingsSection === null) return;
      // a workflow's (an approval waiting, a run that failed, one of its threads asking): it opens the workflow, at the
      // step when it names one, never the thread it may carry (that is for a phone)
      const wf = n.workflowId;
      // on the web its chat, its room or its workflow has it, with the marks on their rows and tabs; a warning that belongs
      // to none of them is the strip over the page
      if (IS_WEB) {
        if (!wf && !n.threadId && !n.groupId && (n.level === 'error' || n.level === 'warning')) { pushToast({ id: n.id, title: n.title, body: n.body, level: n.level, at: APP_SPOT }); warned = { id: n.id, ts: n.ts }; }
        return;
      }
      const id = pushToast({ id: n.id, title: n.title, body: n.body, level: n.level, ...(wf ? { workflowId: wf, ...(n.workflowStep ? { workflowStep: n.workflowStep } : {}) } : { threadId: n.threadId }), ...(n.groupId ? { groupId: n.groupId } : {}), ...(wf ? { actions: [{ label: tr('workflows.open'), primary: true, onClick: () => { dismissToast(id); openWorkflow(wf, n.workflowStep); } }] } : {}) });
      return;
    }
    /* ---------- AppuBot Cloud: the Mac's account (features/cloud keeps it; main raises the notices) ---------- */
    case 'cloudAccount.updated':
    case 'cloudAccount.notice':
      return;
    /* the account's cloud brain, through the Mac: features/brain keeps it */
    case 'brain.updated':
    case 'brain.entry':
    case 'brain.live':
    case 'brain.resync':
      return;
    case 'brain.notice': {
      // a limit, storage or the free week also comes as the plain notice just before it: on the web the chat's own notice
      // and Usage say those
      const n = payload as P<'brain.notice'>;
      if (IS_WEB && warned?.ts === n.at && n.code !== 'plan_reconnect') dismissToast(warned.id);
      return;
    }
    /* a sign-in run on this computer for a device elsewhere: its dialog follows it (features/cloud/CloudAgentLogin) */
    case 'provider.login':
      return;
    /* bots on a linked computer using this one: Settings › Transfer and the bar read it themselves */
    case 'macLink.control':
      return;
    /* Hey Appu: the island and the draw layer read these themselves (features/floating) */
    case 'heyAppu.state':
    case 'heyAppu.safety':
    case 'heyAppu.draw':
      return;
    /* a cloud account's computer on demand: its own screen reads these */
    case 'sandbox.status':
    case 'sandbox.presence':
    case 'sandbox.computers':
      return;
    /* a cloud account's Usage Credits: the pages that show them read these */
    case 'credits.updated':
      return;
    /* the devices a cloud account's bots can work on: Settings › Devices reads these */
    case 'workDevices.updated':
      return;

    default: {
      const exhaustive: never = event;
      void exhaustive;
    }
  }
}
