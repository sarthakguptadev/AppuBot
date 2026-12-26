import { sentBubble } from '@appubot/chat-core';
import { botFill } from '@appubot/theme';
import { useMessagesTheme } from './appearance';

/** Your bubble and the round buttons in a bot's chat: the chat's one fill (theme `botFill`), or the Messages theme's softer one, with white on it. */
export function useBotFill(color: string | undefined): { fill: string; ink: string } {
  const themed = useMessagesTheme();
  const c = color ?? '#8e8e93';
  return themed ? sentBubble(c) : { fill: botFill(c), ink: '#ffffff' };
}
