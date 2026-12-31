/**
 * What is said of a cloud that doesn't answer, refuses or is being asked for something: in a computer's words, or, where
 * the person's bots run in the cloud itself (`itself`), in ones that name no computer. It loads nothing of the cloud's
 * own code, so what says one sentence doesn't bring it along: cloudClient.ts tells which kind is on screen.
 */
import { t } from '../../lib/i18n';

/** a computer's words, and the same for the cloud itself */
const ITSELF = {
  'cloud.pane.unreachable': 'cloud.itself.unreachable',
  'cloud.view.openFailed': 'cloud.itself.unreachable',
  'cloud.files.notConnected': 'cloud.itself.unreachable',
  'cloud.strip.error': 'cloud.itself.unreachableWhy',
  'cloud.strip.late': 'cloud.itself.trying',
  'nav.conn.stillTryingCloud': 'cloud.itself.trying',
  'app.error.cloudNoAnswer': 'cloud.itself.noAnswer',
  'app.outbox.noAnswerCloud': 'cloud.itself.noAnswer',
  'cloud.view.wakeTimeout': 'cloud.itself.noAnswer',
  'apps.cloud.noAnswer': 'cloud.itself.noAnswer',
  'chat.send.waitingCloud': 'cloud.itself.waiting',
  'cloud.view.refusedMessage': 'cloud.itself.refused',
  'cloud.view.refusedThis': 'cloud.itself.refused',
  'apps.cloud.refused': 'cloud.itself.refused',
  'chat.composer.tooBigBody': 'cloud.itself.fileLimit',
  'cloud.screen.noLink': 'cloud.screen.didntOpen',
  'cloud.screen.closed': 'cloud.itself.screenDropped',
  'cloud.screen.dropped': 'cloud.itself.screenDropped',
  'cloud.screen.refused': 'cloud.itself.screenRefused',
  'cloud.screen.refusedRetry': 'cloud.screen.didntOpen',
  'skills.teach.desc.screen': 'cloud.itself.teach',
  'apps.cloud.finishFailed.body': 'apps.cloud.notFinished.body',
  'apps.cloud.ready.body': 'cloud.itself.appsReady',
  'cloud.agents.signedInCloud': 'cloud.agents.signedInHere',
  'cloud.agents.doneCloud': 'cloud.agents.doneHere',
  'cloud.agents.claudeDesc': 'cloud.itself.claudeToken',
  'cloud.agents.desc.browser': 'cloud.itself.browserSignIn',
  'cloud.agents.finishing': 'cloud.itself.finishing',
} as const;

export type CloudWordsKey = keyof typeof ITSELF;
export const cloudSays = (itself: boolean, key: CloudWordsKey, params?: Record<string, string | number>): string => t(itself ? ITSELF[key] : key, params);

let itselfAt: (team?: string | null) => boolean = () => false;
export function setCloudItself(fn: typeof itselfAt): void { itselfAt = fn; }
/** For the cloud on screen, unless `team` names another (`null`: the person's own). */
export const cloudWords = (key: CloudWordsKey, params?: Record<string, string | number>, team?: string | null): string => cloudSays(itselfAt(team), key, params);
