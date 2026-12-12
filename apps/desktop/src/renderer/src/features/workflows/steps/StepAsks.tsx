// What a workflow's own thread waits on the person for (a question, a form, an approval), answered on the board: in
// the workflow chat's panel, or on the card of the agent step that asked. The thread itself is in none of the bot's
// lists, so this is the one place it is answered.
import { useEffect, useMemo } from 'react';
import type { Bot, Message, Part, PermissionRequest } from '@appubot/protocol';
import { loadConversation } from '../../../lib/actions';
import { useStore } from '../../../lib/store';
import { useT } from '../../../lib/i18n';
import { QuestionCard } from '../../chat/QuestionCard';
import { FormCard } from '../../chat/FormCard';
import { ApprovalBar } from '../../chat/ApprovalBar';

export type QuestionPart = Extract<Part, { type: 'question' }>;

const NONE: never[] = [];

/** a question still open in `m` (not answered, filled in or turned down) */
export const openQuestion = (p: Part): p is QuestionPart => p.type === 'question' && p.answer === undefined && p.values === undefined && !p.declined;

/** the questions the newest reply in a thread still waits on */
export function openQuestions(messages: readonly (Message | undefined)[]): QuestionPart[] {
  const last = [...messages].reverse().find((m) => m?.role === 'agent');
  return last ? last.parts.filter(openQuestion) : NONE;
}

/** the thread's questions still open and its approvals waiting, oldest first */
export function useThreadAsks(threadId: string | undefined): { questions: QuestionPart[]; approvals: PermissionRequest[] } {
  useEffect(() => { if (threadId) void loadConversation(threadId); }, [threadId]);
  const convo = useStore((s) => (threadId ? s.convo[threadId] : undefined));
  const pending = useStore((s) => s.pendingPermissions);
  const questions = useMemo(() => (convo ? openQuestions(convo.ids.map((id) => convo.byId[id])) : NONE), [convo]);
  const approvals = useMemo(() => (threadId ? pending.filter((p) => p.threadId === threadId).sort((a, b) => a.createdAt - b.createdAt) : NONE), [pending, threadId]);
  return { questions, approvals };
}

/** the thread's approvals waiting, one at a time, in the bar the bot's chat docks on its composer */
export function AskApprovals({ requests, bot }: { requests: PermissionRequest[]; bot?: Bot }) {
  const t = useT();
  return requests.length ? <ApprovalBar requests={requests} botName={bot?.name ?? t('groups.aBot')} keys={false} /> : null;
}

/** one question, in the card the bot's chat shows it in */
export function AskCard({ part, bot, expired = false }: { part: QuestionPart; bot?: Bot; expired?: boolean }) {
  const t = useT();
  const name = bot?.name ?? t('groups.aBot');
  return part.form
    ? <FormCard part={part} botName={name} botId={bot?.id} botColor={bot?.color} expired={expired} />
    : <QuestionCard part={part} botName={name} botColor={bot?.color} expired={expired} keys={false} />;
}
