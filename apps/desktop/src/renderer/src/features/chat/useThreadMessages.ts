import { useMemo } from 'react';
import type { Message } from '@appubot/protocol';
import { useStore } from '../../lib/store';

const NONE: Message[] = [];

/** A chat's loaded messages in order (the conversation on screen), the same array until it changes. */
export function useThreadMessages(threadId: string | undefined): Message[] {
  const convo = useStore((s) => (threadId ? s.convo[threadId] : undefined));
  return useMemo(() => (convo ? convo.ids.map((id) => convo.byId[id]).filter((m): m is Message => !!m) : NONE), [convo]);
}
