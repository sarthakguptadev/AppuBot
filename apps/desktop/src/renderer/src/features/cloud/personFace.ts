import { Avatar, Style, type StyleDefinition } from '@dicebear/core/lite';
import lorelei from '@dicebear/styles/lorelei.json';

/** The style and DiceBear's code (52 kB compressed): a chunk of its own, loaded by personPicture.ts after the first screen. */
const style = new Style(lorelei as StyleDefinition);

/** The face of `seed` as a `data:` address, its ground left clear. */
export const drawFace = (seed: string): string => new Avatar(style, { seed, scale: 1.12, translateY: 3 }).toDataUri();
