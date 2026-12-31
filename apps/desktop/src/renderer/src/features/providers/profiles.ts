import { ONE_ACCOUNT_FEATURE, PROFILE_HOME_ENV, type Provider } from '@appubot/protocol';
import { serverHas } from '../../lib/gateway';

/** The agent can have more accounts than its own (profiles) on the computer on screen. */
export const takesProfiles = (p: Pick<Provider, 'id' | 'profile'>): boolean => !p.profile && !!PROFILE_HOME_ENV[p.id] && !serverHas(ONE_ACCOUNT_FEATURE);
