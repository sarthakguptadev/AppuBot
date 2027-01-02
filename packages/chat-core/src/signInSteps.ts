/**
 * The numbered steps of connecting an AI plan, the same in every app: all of them are on screen from the moment Connect is
 * pressed, whether or not the maker's link is there yet.
 */
import { providerBase, type PlanId } from '@appubot/protocol';
import { t } from './i18n';

/**
 * `copy`: a code to take along · `enter`: open the maker's page and type it there · `open`: open it and approve ·
 * `go`: open it and sign in · `check`: the page shows this code already · `shown`: copy the code the page shows ·
 * `paste`: bring it back here · `wait`: nothing more to do here
 */
export type SignInStep = 'copy' | 'enter' | 'open' | 'go' | 'check' | 'shown' | 'paste' | 'wait';

const STEPS: Record<PlanId, readonly SignInStep[]> = {
  chatgpt: ['copy', 'enter', 'wait'],
  copilot: ['copy', 'enter', 'wait'],
  grok: ['go', 'check', 'wait'],
  claude: ['open', 'shown', 'paste'],
  cursor: ['open', 'wait'],
};
export const signInSteps = (plan: PlanId): readonly SignInStep[] => STEPS[plan];

const MAKERS: Record<PlanId, string> = { chatgpt: 'ChatGPT', claude: 'Claude', copilot: 'GitHub', grok: 'Grok', cursor: 'Cursor' };
/** whose page the person signs in on */
export const signInMaker = (plan: PlanId): string => MAKERS[plan];
export const signInStepText = (plan: PlanId, step: SignInStep): string => t(`brain.plan.step.${step}`, { name: MAKERS[plan] });

/** a link not there after this long is said to be still on its way */
export const LINK_SLOW_MS = 8_000;

const AGENTS: Record<string, PlanId> = { codex: 'chatgpt', 'claude-code': 'claude', copilot: 'copilot', grok: 'grok', cursor: 'cursor' };
/** the plan an agent signs in with (`claude-code@work` too); undefined: it isn't one of these makers' */
export const planOfAgentId = (id: string): PlanId | undefined => AGENTS[providerBase(id)];
