/**
 * The empty Threads page's sample board: made-up errands that move through it, one step every `SAMPLE_STEP_MS`. Each
 * comes in under Waiting, moves to Working (saying what it is doing), then to Needs you, and fades out on the step
 * after; a new one comes in at every step. Each errand by key: its words are `threads.sample.*`.
 */
import type { MessageKey } from '@appubot/chat-core';

export const SAMPLE_STEP_MS = 2400;

export interface Sample { title: MessageKey; doing: MessageKey }

export const SAMPLES: readonly Sample[] = [
  { title: 'threads.sample.call', doing: 'threads.sample.call.doing' },
  { title: 'threads.sample.flights', doing: 'threads.sample.flights.doing' },
  { title: 'threads.sample.newsletter', doing: 'threads.sample.newsletter.doing' },
  { title: 'threads.sample.receipts', doing: 'threads.sample.receipts.doing' },
  { title: 'threads.sample.hiring', doing: 'threads.sample.hiring.doing' },
  { title: 'threads.sample.invoices', doing: 'threads.sample.invoices.doing' },
];

export type SampleSlot = 'needs' | 'working' | 'waiting';

/** At step `n`: the sample (by its number since the start, so a key stays its own) in each slot; none before it came in. */
export function sampleSlots(n: number): Record<SampleSlot, number | null> {
  const at = (k: number) => (k >= 0 ? k : null);
  return { waiting: at(n), working: at(n - 1), needs: at(n - 2) };
}

/** a sample's errand by its number */
export const sampleOf = (k: number): Sample => SAMPLES[((k % SAMPLES.length) + SAMPLES.length) % SAMPLES.length]!;

/** what the board starts at: every slot full, and where it stays with reduced motion */
export const SAMPLE_START = 2;
