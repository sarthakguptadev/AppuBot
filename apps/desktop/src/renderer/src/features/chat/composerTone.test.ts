import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOT_COLORS } from '@appubot/protocol';
import { botFill, contrast } from '@appubot/theme';

const composer = readFileSync(join(__dirname, 'Composer.tsx'), 'utf8');

describe('the composer\'s round button', () => {
  it('takes the bot\'s colour on send, voice mode and stop, with white ink', () => {
    expect(composer).toMatch(/const filled = useBotFill\(bot\?\.color\);\s*const tone = bot \? filled : null;/);
    expect(composer).toMatch(/const roundStyle = tone \? \{ backgroundColor: tone\.fill, color: tone\.ink \} : undefined;/);
    expect(composer.match(/className=\{(?:ROUND|cn\(ROUND, 'chat-round'\))\}\s*style=\{roundStyle\}/g)).toHaveLength(5);
    for (const c of BOT_COLORS) expect(contrast(botFill(c), '#ffffff'), c).toBeGreaterThanOrEqual(3.4);
  });

  it('draws voice mode, the mic and stop with the app\'s own set', () => {
    expect(composer).toContain('<Icon icon={AudioLines} size={16} />');
    expect(composer.match(/<Icon icon=\{Stop\} size=\{12\} className="fill-current" \/>/g)).toHaveLength(2);
    const dictation = readFileSync(join(__dirname, '../voice/Dictation.tsx'), 'utf8');
    expect(dictation).toContain('<Icon icon={round ? AudioLines : Mic} size={16} />');
  });
});
