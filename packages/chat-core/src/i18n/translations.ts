/**
 * The interface in every language but English, joined from the areas (`areas/<area>/<code>.ts`; `en.ts` is the
 * source, `i18n.test.ts` checks each language has every key of every area with its parameters). The apps load one
 * language at a time instead (`locale.ts`).
 */
import { joinAreas } from './join';
import type { AreaTranslations } from './types';
import { core } from './areas/core';
import { shared } from './areas/shared';
import { prefs } from './areas/prefs';
import { cloud } from './areas/cloud';
import { chat } from './areas/chat';
import { shell } from './areas/shell';
import { main } from './areas/main';

/** each area's translations, by area */
export const TRANSLATION_AREAS = { core, shared, prefs, cloud, chat, shell, main } as const satisfies Record<string, AreaTranslations>;

export const TRANSLATIONS = joinAreas(Object.values(TRANSLATION_AREAS));
