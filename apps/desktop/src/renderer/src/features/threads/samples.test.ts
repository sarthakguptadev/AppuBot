import { describe, expect, it } from 'vitest';
import { en } from '@appubot/chat-core';
import { SAMPLES, SAMPLE_START, sampleOf, sampleSlots } from './samples';

describe('the empty page\'s sample board', () => {
  it('moves each errand from Waiting to Working to Needs you, one step at a time', () => {
    expect(sampleSlots(SAMPLE_START)).toEqual({ waiting: 2, working: 1, needs: 0 });
    expect(sampleSlots(SAMPLE_START + 1)).toEqual({ waiting: 3, working: 2, needs: 1 });
  });

  it('starts with every slot full', () => {
    expect(Object.values(sampleSlots(SAMPLE_START)).every((k) => k !== null)).toBe(true);
    expect(sampleSlots(0)).toEqual({ waiting: 0, working: null, needs: null });
  });

  it('goes round its six errands, each with words in English', () => {
    expect(SAMPLES).toHaveLength(6);
    expect(sampleOf(6)).toBe(SAMPLES[0]);
    for (const s of SAMPLES) {
      expect(en[s.title]).toBeTruthy();
      expect(en[s.doing]).toBeTruthy();
    }
  });
});
