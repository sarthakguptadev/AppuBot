/**
 * Whether anything outside this computer may reach it or be answered by it: phones and browsers (the same Wi-Fi,
 * Tailscale, AppuBot Connect), scripts on other computers, and the chat apps (Telegram, Slack, Discord, WhatsApp,
 * iMessage). Once the account service has its rule on, that comes with a paid plan; the app on this computer, and
 * programs on it, never ask here.
 *
 * It goes by the relay pass (`ConnectService.relayPass`), which the service signs for this computer's room:
 *  - a pass with `k` (Unix seconds): the rule is on and the account has it, until then without another answer (7 days);
 *  - a slip, `n: 'plan'`: the rule is on and no plan covers this account;
 *  - a pass with neither: the rule is off.
 * Signed out there is no pass: the catalog's `reachPlan`, which is public, says whether the rule is on, and it counts as
 * no plan. Nothing saved goes: paired devices and chat apps stay, and work again with a plan.
 *
 * An AppuBot Cloud computer and a person's own server aren't asked: their own plan decides whether they run.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromBase64Url, readConnectTicket, roomIdForPublicKey, verifyConnectTicket } from '@appubot/protocol';
import { systemDirOf, type CoreCtx } from '../context';
import { writeFileAtomic } from '../store';
import { errMsg, RpcError } from '../util';
import { t } from '../i18n';

/** the account service's public key for passes (not a secret; the relay has the same) */
const PASS_KEY = 'EG_07e4IBsOkmG0thVSb6U2uuKcrV_evD4PHNGGYj4c';
/** how often it looks at the clock, and whether another pass is due */
const LOOK_MS = 10 * 60_000;

interface Kept { /** the last signed answer */ ticket?: string; /** the catalog's last word, for someone signed out */ ruled?: boolean }
type Said = { is: 'plan'; until: number } | { is: 'none' } | { is: 'free' };

/** what a signed answer for `room` says; null: it isn't one */
export function readReach(ticket: string, key: Uint8Array, room: string): Said | null {
  // its own expiry is the relay's affair: a computer that is offline goes by `k`
  if (!readConnectTicket(ticket) || !verifyConnectTicket(ticket, key, room, 0)) return null;
  const p = JSON.parse(new TextDecoder().decode(fromBase64Url(ticket.split('.')[1]!)!)) as { n?: unknown; k?: unknown };
  if (p.n === 'plan') return { is: 'none' };
  return typeof p.k === 'number' ? { is: 'plan', until: p.k * 1000 } : { is: 'free' };
}

export class ReachService {
  private kept: Kept = {};
  private said: Said | null = null;
  private was = true;
  private plan = '';
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(open: boolean) => void>();

  constructor(private ctx: CoreCtx) {
    if (ctx.deps.cloud) return;
    try { if (existsSync(this.file)) this.kept = JSON.parse(readFileSync(this.file, 'utf8')) as Kept; } catch (e) { ctx.log.warn('reach: reading the last answer failed', errMsg(e)); }
  }

  private get file(): string { return join(systemDirOf(this.ctx.paths), 'reach.json'); }
  private save(next: Kept): void {
    this.kept = next;
    try { writeFileAtomic(this.file, JSON.stringify(next), 0o600); } catch (e) { this.ctx.log.warn('reach: keeping the answer failed', errMsg(e)); }
  }
  private now(): number { return this.ctx.deps.reach?.now?.() ?? Date.now(); }
  private read(ticket: string): Said | null {
    return readReach(ticket, fromBase64Url(this.ctx.deps.reach?.passKey ?? PASS_KEY)!, roomIdForPublicKey(this.ctx.s.connect.identity().edPublic));
  }

  /** Whether phones, chat apps and other computers work with this one now. */
  open(): boolean {
    if (this.ctx.deps.cloud) return true;
    if (!this.ctx.s.cloudAccount.isSignedIn()) return !this.kept.ruled;
    if (!this.said && this.kept.ticket) this.said = this.read(this.kept.ticket);
    if (!this.said) return !this.kept.ruled;
    return this.said.is === 'free' || (this.said.is === 'plan' && this.now() < this.said.until);
  }
  /** Refused in words while it isn't. */
  require(): void { if (!this.open()) throw new RpcError('plan_required', t('main.reach.plan')); }

  start(): void {
    if (this.ctx.deps.cloud) return;
    this.was = this.open();
    this.timer = setInterval(() => void this.look(), this.ctx.deps.reach?.lookMs ?? LOOK_MS);
    this.timer.unref?.();
    void this.look(!this.was);
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }
  onChange(fn: (open: boolean) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Something here is for the outside: only then is the account service asked on this service's account. */
  private used(): boolean {
    const { s, store } = this.ctx;
    return s.devices.list().length > 0 || store.channels.get().some((c) => c.enabled) || store.messengers.get().some((m) => m.enabled);
  }
  /** The clock may have run out on the last answer; `relayPass` asks for another only when it is due. `fresh`: ask now. */
  async look(fresh = false): Promise<void> {
    if (this.ctx.s.cloudAccount.isSignedIn() && (fresh || this.used())) {
      if (fresh) this.ctx.s.connect.dropRelayPass();
      await this.ctx.s.connect.relayPass().catch(() => null);
    }
    this.follow();
  }

  /** The account service signed a pass or a slip (`ConnectService`). */
  got(ticket: string): void {
    if (this.ctx.deps.cloud) return;
    const said = this.read(ticket);
    if (!said) { this.ctx.log.warn('reach: that answer isn’t signed for this computer'); return; }
    this.said = said;
    this.save({ ticket, ruled: said.is !== 'free' });
    this.follow();
  }

  /** The account was read: `ruled`, the catalog's word when it came with it; `plan`, what it has, so a change is asked about at once. */
  accountRead(o: { ruled?: boolean; plan: string }): void {
    if (this.ctx.deps.cloud) return;
    const signedIn = this.ctx.s.cloudAccount.isSignedIn();
    const changed = this.plan !== '' && this.plan !== o.plan;
    this.plan = o.plan;
    // on since the last answer, or off again: signed in, only a signed answer counts
    const turned = o.ruled !== undefined && o.ruled !== !!this.kept.ruled;
    if (turned && !signedIn) this.save({ ...this.kept, ruled: o.ruled! });
    if (signedIn && (changed || turned)) void this.look(true);
    else this.follow();
  }

  /** Signed out: the last person's answer isn't the next one's. */
  signedOut(): void {
    this.said = null;
    this.plan = '';
    if (this.kept.ticket) this.save({ ruled: !!this.kept.ruled });
    this.follow();
  }

  private follow(): void {
    const open = this.open();
    if (open === this.was) return;
    this.was = open;
    this.ctx.log.info(open ? 'reach: phones, chat apps and other computers work with this one' : 'reach: locked, there is no plan');
    for (const fn of this.listeners) { try { fn(open); } catch (e) { this.ctx.log.warn('reach: following a change failed', errMsg(e)); } }
    this.ctx.bus.emit('system.updated', this.ctx.s.system.info());
  }
}
