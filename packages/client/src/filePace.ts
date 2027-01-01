/**
 * The cloud's files, asked for at a pace: an address that asks the cloud more than 60 times in 10 seconds is shut out
 * for the next 10, and with its pictures goes everything else the app asks. A chat or a library of many pictures asks
 * for each of them on its own, so they wait here: a few at once, and no more in 10 seconds than leaves the rest of the
 * app its share. The last one asked goes first: it is what just came on screen. One the cloud turned away all the same
 * (another device at the same address) is asked again once the wait is over.
 */
export interface FilePaceOptions {
  /** how many at once */
  atOnce?: number;
  /** how many may start in any `windowMs` */
  most?: number;
  windowMs?: number;
  /** how long to wait after a refusal that doesn't say */
  blockedMs?: number;
  /** the longest wait after a refusal, whatever it says */
  longestMs?: number;
  /** how many times one is tried */
  tries?: number;
  now?: () => number;
}

/** Where the times of the last starts are kept for others at this address: a browser's other tabs, and the page after a reload. */
export interface SharedStarts { read(): number[]; write(starts: number[]): void }

/** An answer that says the address asked too often: how long to wait (0: it doesn't say), or null for any other answer. */
export type Refused<T> = (answer: { value: T } | { error: unknown }) => number | null | Promise<number | null>;

export class FilePace {
  private readonly atOnce: number;
  private readonly most: number;
  private readonly windowMs: number;
  private readonly blockedMs: number;
  private readonly longestMs: number;
  private readonly tries: number;
  private readonly now: () => number;
  private waiting: Array<() => void> = [];
  private starts: number[] = [];
  private going = 0;
  private blockedUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private shared: SharedStarts | null = null;

  constructor(o: FilePaceOptions = {}) {
    this.atOnce = o.atOnce ?? 6;
    this.most = o.most ?? 30;
    this.windowMs = o.windowMs ?? 10_000;
    this.blockedMs = o.blockedMs ?? 11_000;
    this.longestMs = o.longestMs ?? 15_000;
    this.tries = o.tries ?? 4;
    this.now = o.now ?? Date.now;
  }

  /** From here on the starts are counted together with the others that share them. */
  share(starts: SharedStarts): void { this.shared = starts; }

  async run<T>(ask: () => Promise<T>, refused: Refused<T>): Promise<T> {
    for (let left = this.tries; ; left--) {
      await this.turn();
      let answer: { value: T } | { error: unknown };
      try { answer = { value: await ask() }; } catch (error) { answer = { error }; }
      const wait = await refused(answer);
      this.going--;
      if (wait !== null) this.blockedUntil = Math.max(this.blockedUntil, this.now() + Math.min(wait || this.blockedMs, this.longestMs));
      this.next();
      if (wait !== null && left > 1) continue;
      if ('error' in answer) throw answer.error;
      return answer.value;
    }
  }

  private turn(): Promise<void> {
    return new Promise((go) => { this.waiting.push(go); this.next(); });
  }

  private next(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    while (this.waiting.length && this.going < this.atOnce) {
      const now = this.now();
      this.starts = (this.shared?.read() ?? this.starts).filter((at) => at <= now && now - at < this.windowMs);
      const wait = Math.max(this.blockedUntil - now, this.starts.length < this.most ? 0 : this.starts[0]! + this.windowMs - now);
      if (wait > 0) { this.timer = setTimeout(() => this.next(), wait); return; }
      this.starts.push(now);
      this.shared?.write(this.starts);
      this.going++;
      this.waiting.pop()!();
    }
  }
}

/** one for the whole app: the limit is the address's, whichever account's files are asked for */
export const filePace = new FilePace();

/**
 * A fetch's answer, as `FilePace.run` reads it. Only the address being shut out counts: a 429 of the cloud's own, such
 * as too many uploads this hour (`{ error: { code, message } }`), is for the person to read and holds nothing else up.
 */
export const refusedResponse: Refused<Response> = async (a) => {
  if (!('value' in a) || a.value.status !== 429) return null;
  const said = await a.value.clone().json().catch(() => null) as { error?: { code?: unknown } } | null;
  return typeof said?.error?.code === 'string' ? null : (Number(a.value.headers.get('retry-after')) || 0) * 1000;
};
