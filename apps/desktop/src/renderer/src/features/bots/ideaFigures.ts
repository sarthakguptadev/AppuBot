/** Generate's ideas, each drawn as the kind of bot it gives: a built-in cat, and a cactus and a teapot of our own. */
import { normalizeCharacter, type BotFigure } from '@appubot/chat-core';

const CACTUS = 'M29 29C29 17 38 8 50 8C62 8 71 17 71 29L71 82C71 90 67 94 60 94L40 94C33 94 29 90 29 82Z'
  + 'M33 66L20 66C11 66 5 60 5 51L5 42C5 37 8.500 34 12.500 34C16.500 34 20 37 20 42L20 47C20 50 21.500 51 24 51L33 51Z'
  + 'M67 41L76 41C78.500 41 80 40 80 37L80 32C80 27 83.500 24 87.500 24C91.500 24 95 27 95 32L95 41C95 50 89 56 80 56L67 56Z';
const TEAPOT = 'M50 30C71 30 82 43 82 60C82 77 70 89 50 89C30 89 18 77 18 60C18 43 29 30 50 30Z'
  + 'M31 38C33 27 41 24 50 24C59 24 67 27 69 38Z'
  + 'M50 11C54.500 11 57.500 14 57.500 18C57.500 22 54.500 25 50 25C45.500 25 42.500 22 42.500 18C42.500 14 45.500 11 50 11Z'
  + 'M74 50C84 50 84 43 87 36C88.500 32.500 98 33 98 38C98 54 93 70 74 76Z'
  + 'M20 50C14 50 11 53 11 58C11 63 15 67 22 68L22 77C9 76 2 68 2 58C2 49 8 41 20 41Z';

function figure(body: string, face: { x?: number; y: number; s: number }): BotFigure {
  const made = normalizeCharacter({ body, face });
  return made.ok ? { body: made.body, face: made.face } : 'circle';
}

export const IDEA_FIGURES = {
  cat: 'cat' as BotFigure,
  cactus: figure(CACTUS, { y: 42, s: 0.7 }),
  teapot: figure(TEAPOT, { y: 58, s: 0.85 }),
};
