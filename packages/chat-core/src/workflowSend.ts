/**
 * Workflows and the bots' chat accounts: which messages a message trigger starts a run for, and what a send step that
 * goes out through an account needs (a reply or a reaction goes back where the run's message came in, so only a run a
 * message started has somewhere to send it).
 */
import { WORKFLOW_BRANDS, type WorkflowNode, type WorkflowService, type WorkflowTrigger } from '@appubot/protocol';
import { t } from './i18n';

type Output = Extract<WorkflowNode, { kind: 'output' }>;
type MessageTrigger = Extract<WorkflowTrigger, { type: 'message' | 'telegram' | 'slack' | 'discord' }>;

/** a trigger a message starts */
export const isMessageTrigger = (tr: WorkflowTrigger): tr is MessageTrigger => tr.type === 'message' || (WORKFLOW_BRANDS as readonly string[]).includes(tr.type);

/** the message a trigger sees: where it came in and what it says */
export interface IncomingMessage { service: WorkflowService; via: string; conv: string; text: string; roles?: readonly string[] }

/** Whether `tr` starts a run for `m`: its service (any, for `message`), its account, its conversation if it names one, the role the sender must have (Discord), and the text it looks for (any case). */
export function listensTo(tr: WorkflowTrigger, m: IncomingMessage): boolean {
  if (!isMessageTrigger(tr) || (tr.type !== 'message' && tr.type !== m.service)) return false;
  if (!tr.via || tr.via !== m.via || (tr.conv && tr.conv !== m.conv)) return false;
  if (tr.type === 'discord' && tr.role && !m.roles?.includes(tr.role)) return false;
  const want = tr.contains?.trim().toLowerCase();
  return !want || m.text.toLowerCase().includes(want);
}

/** a send step that goes out through one of the bots' chat accounts */
export const sendsOut = (n: Output): boolean => n.target === 'message' || (WORKFLOW_BRANDS as readonly string[]).includes(n.target);
/** it answers the run's message (a reply or a reaction) rather than posting somewhere of its own */
export const answersMessage = (n: Output): boolean => sendsOut(n) && (n.action === 'reply' || n.action === 'react');

/** a file path a send step may write to: a full one, or one in the home folder (`~/…`) */
export const isFullPath = (p: string): boolean => /^(\/|~\/|[A-Za-z]:[\\/])/.test(p.trim());

/** Why a send step can't send as it is (one short line), or null. */
export function sendProblem(n: Output, botName: (id: string) => string | undefined): string | null {
  switch (n.target) {
    case 'file':
      if (!n.path?.trim()) return t('shared.workflow.noPath');
      return isFullPath(n.path) ? null : t('shared.workflow.badPath');
    case 'chat':
      if (!n.botId) return t('shared.workflow.noBot');
      return botName(n.botId) === undefined ? t('shared.workflow.botGone') : null;
    case 'notify': return null;
    default:
      if (answersMessage(n)) return n.action === 'react' && !n.emoji ? t('shared.workflow.noEmoji') : null;
      if (!n.via) return t('shared.workflow.noAccount');
      return n.conv?.trim() ? null : t('shared.workflow.noPlace');
  }
}

/** A reply or a reaction with no message trigger of its service among the steps before it (`upstream`): nowhere to send it (one short line), else null. */
export function originProblem(nodes: readonly WorkflowNode[], id: string, upstream: ReadonlySet<string>): string | null {
  const n = nodes.find((x) => x.id === id);
  if (n?.kind !== 'output' || !answersMessage(n)) return null;
  const fed = nodes.some((x) => upstream.has(x.id) && x.kind === 'trigger' && isMessageTrigger(x.trigger) && (n.target === 'message' || x.trigger.type === 'message' || x.trigger.type === n.target));
  return fed ? null : t('shared.workflow.send.needsMessage');
}
