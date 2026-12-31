import type { ProfileTraits } from '@appubot/chat-core/analytics';

export type HeardFrom = NonNullable<ProfileTraits['heard_from']>;

/** where they heard of AppuBot: the answers, brands by their own names (the others `onboarding.heard.<id>`) */
export const HEARD_CHOICES: { id: HeardFrom; label: string | null }[] = [
  { id: 'x', label: 'X' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'github', label: 'GitHub' },
  { id: 'friend', label: null },
  { id: 'search', label: null },
  { id: 'other', label: null },
];
