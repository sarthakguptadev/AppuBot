/**
 * How long the desktop keeps its socket to the cloud computer open (plan §5.8 item 4, revised 2026-11-06): a
 * connection holds the computer awake, so it stays only while the person is there. The window in front (visible and
 * focused) holds it as long as they touched it within AWAY_MS; visible behind another app, for IDLE_CLOSE_MS after
 * their last look; hidden, not at all, unless the connection holds nothing awake (`free`: the brain's in the web app).
 * The decision is pure so the rules are testable; `cloudClient.ts` applies it.
 */

/** the cloud on screen behind another app: its socket closes this long after the person last looked */
export const IDLE_CLOSE_MS = 5 * 60_000;
/** the window in front but untouched this long (a Mac left on): the socket closes, the computer may sleep */
export const AWAY_MS = 30 * 60_000;
/**
 * the cloud no longer on screen (another computer was picked, or All shows with another one on screen): its socket
 * stays this long after it left, for a quick switch back, then closes whatever the window does. Its bots stay live
 * in the list through a watch connection (watchList.ts), which holds nothing awake.
 */
export const OFF_SCREEN_MS = 60_000;

export interface HoldState {
  /** the window is visible (not hidden, not minimised) */
  visible: boolean;
  /** the window is the one in front (document.hasFocus()) */
  focused: boolean;
  /** since the person last looked: the cloud came on screen, a click, a key, the window coming to the front or leaving it */
  sinceLookMs: number;
  /** false: the cloud isn't on screen (it left: `sinceLookMs` counts from then); absent: it is */
  onScreen?: boolean;
  /** the connection keeps no computer awake: hidden, it stays IDLE_CLOSE_MS too, so a quick return opens nothing again */
  free?: true;
}

const limitOf = (s: HoldState): number => (s.onScreen === false ? OFF_SCREEN_MS : s.visible && s.focused ? AWAY_MS : IDLE_CLOSE_MS);

/** Whether the socket stays open now. */
export function holdsCloud(s: HoldState): boolean {
  if (!s.visible && !s.free) return false;
  return s.sinceLookMs < limitOf(s);
}

/** How long until the hold runs out as things stand (0 when it has); the caller looks again then. */
export function holdLeftMs(s: HoldState): number {
  if (!s.visible && !s.free) return 0;
  return Math.max(0, limitOf(s) - s.sinceLookMs);
}
