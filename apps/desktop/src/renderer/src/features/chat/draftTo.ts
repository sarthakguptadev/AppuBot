import { openBot } from '../../lib/actions';
import { getState } from '../../lib/store';
import { DRAFT_EVENT, drafts } from './drafts';

/** opens a bot's chat with `text` in the message box after what's already typed there (once, however often it's asked) */
export function draftTo(botId: string, text: string): void {
  openBot(botId);
  const thread = getState().selectedThreadId;
  const key = thread ? `thread:${thread}` : `bot:${botId}`;
  const typed = (drafts.get(key) ?? '').trimEnd();
  if (typed.endsWith(text)) return;
  drafts.set(key, typed ? `${typed}\n\n${text}` : text);
  window.dispatchEvent(new CustomEvent(DRAFT_EVENT, { detail: key }));
}
