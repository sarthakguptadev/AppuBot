/** The word a bot was asked for in a group when it has nothing to add: read, and kept from everything a person sees. */

/**
 * The word as a model writes it: NO_REPLY or no-reply in any case, or NO REPLY in capitals. Never the plain words
 * "no reply", which a sentence may well say ("the bank sent no reply").
 */
const WORD = '(?:[Nn][Oo][_-][Rr][Ee][Pp][Ll][Yy]|NO ?REPLY)';
/** the word alone on a line, however it is dressed: `NO_REPLY`, **NO_REPLY**, "NO_REPLY.", (NO REPLY) */
const NO_REPLY_ALONE = new RegExp(`^\\W*${WORD}\\W*$`);
const NO_REPLY_LEADS = new RegExp(`^\\W*${WORD}\\b[\\s.:;,!\`*_"')\\]-]*`);
const NO_REPLY_ENDS = new RegExp(`[\\s\`*_"'(\\[-]*\\b${WORD}\\W*$`);
/**
 * A reply without the word: a line that is only it goes, and so does one that leads or ends the text. Nothing a
 * person reads may ever carry it (a model asked for it once keeps saying it, and dresses it differently each time).
 */
export function withoutNoReply(text: string): string {
  return text.split('\n').filter((line) => !NO_REPLY_ALONE.test(line)).join('\n')
    .replace(NO_REPLY_LEADS, '')
    .replace(NO_REPLY_ENDS, '')
    .trim();
}
/** The whole reply is the word, or nothing. */
export const isNoReply = (text: string): boolean => withoutNoReply(text) === '';
