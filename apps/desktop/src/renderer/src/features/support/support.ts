/**
 * "Chat with Sarthak", the support chat: Chatwoot's chat in a panel at the bottom left of the window (`SupportWidget`;
 * Chatwoot's chat page is main's own view laid over the panel, electron/supportChat.ts, so Chatwoot's script never runs
 * in this window, which holds the gateway's owner token). Opened from the rail's Chat with us, the account menu's Support, the quick switcher,
 * Settings › About, the Help menu and the tray.
 */
import type { SupportUser } from '@appubot/protocol';
import { setState } from '../../lib/store';
import { native } from '../../lib/native';
import { useCloud } from '../cloud/cloudAccount';
import { hasPersonalPlan } from '../cloud/cloudView';

/** for those who'd rather write an email */
export const SUPPORT_EMAIL = 'sarthak@appubot.com';

/** the email left in an older support chat, passed on when no account is signed in so it isn't asked for again */
const OLD_EMAIL_KEY = 'appubot:supportEmail';

/**
 * Who is writing, as far as this app knows: the signed-in account (its id, email and name), else an email left in an
 * older support chat; and the plan ("pro", a team's "team"; "free" without one) for the team to see beside the chat.
 */
export function supportUser(): { user: SupportUser; plan?: string } {
  const v = useCloud.getState().view;
  if (v?.signedIn && v.account) {
    const a = v.account;
    const own = hasPersonalPlan(v) ? (a.subscription?.plan ?? a.plan) : undefined;
    const team = (v.teams ?? []).find((t) => t.team.plan)?.team.plan;
    return { user: { id: a.id, email: a.email, ...(a.name ? { name: a.name } : {}) }, plan: own ?? team ?? 'free' };
  }
  try {
    const email = localStorage.getItem(OLD_EMAIL_KEY);
    return { user: email ? { email } : {} };
  } catch { return { user: {} }; }
}

export function openSupport(): void { setState({ supportOpen: true }); }
export function closeSupport(): void { setState({ supportOpen: false }); }

export function emailSupport(): void {
  void native().openExternal(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('AppuBot support')}`);
}
