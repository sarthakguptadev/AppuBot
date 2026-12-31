import type { OnboardingStep } from './setupFlow';

/**
 * Where setup was: granting Screen Recording makes macOS offer to reopen AppuBot, and a checkout in the browser may
 * outlast a quit; setup carries on from the same step. Cleared when setup finishes.
 */
export const STEP_KEY = 'appubot:onboardingStep';
/** setup opens on this step */
export function startSetupAt(step: OnboardingStep): void { try { localStorage.setItem(STEP_KEY, step); } catch { /* no storage */ } }
