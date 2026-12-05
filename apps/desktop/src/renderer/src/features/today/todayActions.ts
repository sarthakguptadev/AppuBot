// What the Today page does in place, through the very calls the chat makes: a question's answer (`chat.answer`), an
// approval (`permissions.respond`, as the approval bar sends it), a message to the bot or the failed one once more
// (`chat.send` through the outbox), and Done, which also reads the reply.
import type { PermissionRequest } from '@appubot/protocol';

type PermissionOption = PermissionRequest['options'][number];
import { answerQuestion, openThread, sendMessage } from '../../lib/actions';
import { optimisticCall } from '../../lib/optimistic';
import { ui } from '../../lib/store';
import { t } from '../../lib/i18n';
import { markDone } from './todayFeed';

/** The approval bar's options: Allow once (else any allow) and Reject (else any reject). */
export function approvalOption(req: Pick<PermissionRequest, 'options'>, kind: 'allow' | 'reject'): PermissionOption | undefined {
  return req.options.find((o) => o.kind === `${kind}_once`) ?? req.options.find((o) => o.kind.startsWith(kind));
}

export function answer(questionId: string, text: string): boolean {
  const words = text.trim();
  if (!words) return false;
  void answerQuestion(questionId, words);
  return true;
}

export function respond(req: PermissionRequest, kind: 'allow' | 'reject'): boolean {
  const option = approvalOption(req, kind);
  if (!option) return false;
  void optimisticCall('permissions.respond', { id: req.id, optionId: option.optionId }, [{ kind: 'remove', coll: 'pendingPermissions', id: req.id }], { errorTitle: t('chat.approval.sendFailed') });
  return true;
}

export function reply(botId: string, threadId: string, text: string): boolean {
  const words = text.trim();
  if (!words) return false;
  ui.markRead(threadId);
  void sendMessage(botId, threadId, words);
  return true;
}

export function retry(botId: string, threadId: string, asked: string | undefined): boolean {
  if (!asked) return false;
  void sendMessage(botId, threadId, asked);
  return true;
}

export function done(threadId: string, at?: number): void {
  ui.markRead(threadId);
  markDone(threadId, at);
}

export function open(threadId: string): void {
  void openThread(threadId);
}
