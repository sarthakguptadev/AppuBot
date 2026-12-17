/**
 * A planner on an agent the person is signed in to (Grok, OpenCode, Cursor, Copilot and the rest), through the
 * agent's own session as a chat runs it: a new session each turn in an empty folder, the instructions and the request
 * as one message (with the screen's pictures when the agent takes pictures), and the text of its reply as the plan.
 * It is no chat's session, so whatever the agent asks to do is refused. The next turn's session is opened as one ends
 * (and on the talk key), so a turn doesn't wait for the agent to start; one unused for a minute is closed. Marked Slow.
 */
import { mkdirSync } from 'node:fs';
import type { HeyAppuPlanRequest, HeyAppuUsage } from '@appubot/protocol';
import { PlannerError, type PlannerModel } from '../contracts';
import { IDLE_EXIT_MS, IdleTimer, MessageQueue } from './process';

const TURN_MS = 90_000;

export type AgentBlock = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };

/** One session of an agent, opened for one turn. */
export interface AgentTurn {
  /** the agent takes pictures in a message */
  readonly images: boolean;
  /** send the message; `onText` hears the reply's text as it comes; settles when the turn ends */
  ask(blocks: AgentBlock[], onText: (text: string) => void, signal: AbortSignal): Promise<{ stopReason: string; usage?: HeyAppuUsage }>;
  close(): void;
}

/** Open a session of the agent on the model (absent: the agent's own) in `cwd`; rejects with `code: 'needs_auth'` signed out. */
export type AgentTurns = (providerId: string, modelId: string | undefined, cwd: string) => Promise<AgentTurn>;

export interface AgentSessionOptions {
  providerId: string;
  modelId?: string;
  /** the agent's name, as the island shows it */
  label: string;
  company: string;
  open: AgentTurns;
  cwd: string;
  idleMs?: number;
  turnMs?: number;
}

/** the instructions and the request as one message: an agent has its own system prompt, so ours comes first in it */
export function agentMessage(request: Pick<HeyAppuPlanRequest, 'system' | 'text'>): string {
  return `For this one reply, follow these instructions instead of your usual work. Use no tools and change no files: answer in text only.\n\n<instructions>\n${request.system}\n</instructions>\n\n${request.text}`;
}

function openError(e: unknown, label: string): PlannerError {
  if (e instanceof PlannerError) return e;
  const code = (e as { code?: unknown })?.code;
  if (code === 'needs_auth') return new PlannerError('auth', `Sign in to ${label} first.`);
  return new PlannerError('unavailable', `${label} couldn’t start.`);
}

export class AgentSessionPlanner implements PlannerModel {
  readonly id: string;
  readonly label: string;
  readonly company: string;
  readonly space = 'pixels' as const;
  readonly slow = true;
  private next: Promise<AgentTurn> | undefined;
  private last: HeyAppuUsage | undefined;
  private readonly idle: IdleTimer;

  constructor(private opts: AgentSessionOptions) {
    this.id = `agent:${opts.providerId}${opts.modelId ? `:${opts.modelId}` : ''}`;
    this.label = opts.label;
    this.company = opts.company;
    this.idle = new IdleTimer(opts.idleMs ?? IDLE_EXIT_MS, () => this.close());
  }

  private open(): Promise<AgentTurn> {
    mkdirSync(this.opts.cwd, { recursive: true });
    const p = this.opts.open(this.opts.providerId, this.opts.modelId, this.opts.cwd);
    p.catch(() => undefined);
    return p;
  }

  /** a session ready for the next turn */
  async warm(): Promise<void> {
    this.idle.touch();
    if (!this.next) this.next = this.open();
  }

  usage(): HeyAppuUsage | undefined { return this.last; }

  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string> {
    this.last = undefined;
    this.idle.hold();
    const opening = this.next ?? this.open();
    this.next = undefined;
    let turn: AgentTurn | undefined;
    let ended = false;
    try {
      try { turn = await opening; } catch (e) { throw openError(e, this.opts.label); }
      if (signal.aborted) throw signal.reason;
      const blocks: AgentBlock[] = [{ type: 'text', text: agentMessage(request) }];
      if (turn.images) for (const i of request.images) blocks.push({ type: 'image', mimeType: i.mime, data: i.data });
      const pieces = new MessageQueue<string>();
      let failed: unknown;
      let stopReason = '';
      const asked = turn.ask(blocks, (t) => { if (t) pieces.push(t); }, signal).then((r) => {
        stopReason = r.stopReason;
        if (r.usage) this.last = r.usage;
      }, (e: unknown) => { failed = e; }).finally(() => pieces.end());
      const deadline = Date.now() + (this.opts.turnMs ?? TURN_MS);
      for (;;) {
        let piece: string | null;
        try { piece = await pieces.next(deadline, signal); } catch (e) {
          if (signal.aborted) throw signal.reason;
          throw new PlannerError('timeout', `${this.opts.label} took too long.`);
        }
        if (piece === null) break;
        yield piece;
      }
      await asked;
      if (signal.aborted) throw signal.reason;
      if (failed !== undefined) throw new PlannerError('unavailable', `${this.opts.label} stopped before it answered.`);
      if (stopReason === 'refusal') throw new PlannerError('refused', `${this.opts.label} refused.`);
      ended = true;
    } finally {
      turn?.close();
      this.idle.release();
      if (ended && !signal.aborted && !this.next) this.next = this.open();
    }
  }

  close(): void {
    this.idle.stop();
    const next = this.next;
    this.next = undefined;
    void next?.then((t) => t.close(), () => undefined);
  }
}
