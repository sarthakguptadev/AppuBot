/**
 * Where this core runs, as the questions its services ask. A computer with a window (a Mac, a PC, a Linux desktop)
 * has no `CoreDeps.cloud`; one without is either hosted by AppuBot (`CloudDeps.host` absent or `a37`) or a person's
 * own server (`self`). The two differ in how the world reaches them, and in nothing else:
 *
 *  - `headless`: either. No window of its own, so a paired device is its owner's hand, the backend's word decides
 *    whether it works, and its bots are told where they run.
 *  - `publicDoor`: hosted only. It has a public address (`https://<slug>.agent37.app`) behind the host's edge:
 *    the channel and Telegram's webhooks come in there, the edge's forwarded address tells peers apart, and the
 *    backend drives it over the control API (owner pairings, team members, repairs).
 *  - `relayReached`: a server only. Nothing listens beyond loopback; its devices come through AppuBot Connect, whose
 *    relay it always dials once claimed, and pair with a grant the account service signed. No control API reaches it.
 */
import type { CloudDeps, CoreDeps, ServerClaim } from './context';

type Deps = Pick<CoreDeps, 'cloud'>;

/** No window of its own: an AppuBot Cloud computer or a person's own server. */
export function headless(deps: Deps): boolean {
  return !!deps.cloud;
}

/** Hosted by AppuBot: reached at its public address, and driven by the backend's control API. */
export function publicDoor(deps: Deps): boolean {
  return !!deps.cloud && deps.cloud.host !== 'self';
}

/** A person's own server: reached through AppuBot Connect's relay and nothing else. */
export function relayReached(deps: Deps): boolean {
  return deps.cloud?.host === 'self';
}

/** The hosted computer's own wiring (its public address), for what only it has; undefined on a server and on a Mac. */
export function hosted(deps: Deps): CloudDeps | undefined {
  return publicDoor(deps) ? deps.cloud : undefined;
}

/** What a server was claimed with; undefined until it is, and on every other computer. */
export function serverClaim(deps: Deps): ServerClaim | undefined {
  const c = relayReached(deps) ? deps.cloud?.server : undefined;
  return c && c.computerId && c.ownerId && c.room && c.grantKeys.length ? c : undefined;
}
