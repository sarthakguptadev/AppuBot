import { describe, expect, it } from 'vitest';
import { CitationStream, hasCitations, stripCitations } from './citations';

const cite = (...turns: string[]) => `\uE200cite${turns.map((t) => `\uE202${t}`).join('')}\uE201`;

describe('stripCitations', () => {
  it('drops a mark and the space before it', () => {
    expect(stripCitations(`It will be sunny in Delhi today, around 24°C. ${cite('turn0forecast0')}`)).toBe('It will be sunny in Delhi today, around 24°C.');
    expect(stripCitations(`Sunny ${cite('turn0search0')}.`)).toBe('Sunny.');
    expect(stripCitations(`Prices rose ${cite('turn0search3', 'turn0news1')} last year.`)).toBe('Prices rose last year.');
    expect(stripCitations(`Two marks ${cite('turn0search0')} ${cite('turn1search2')}, then more.`)).toBe('Two marks, then more.');
  });

  it('drops the other marks of the same family', () => {
    expect(stripCitations('See the docs \uE200filecite\uE202turn0file0\uE201.')).toBe('See the docs.');
    expect(stripCitations('Read more \uE200navlist\uE202Latest\uE202turn0news0,turn0news4\uE201')).toBe('Read more');
    expect(stripCitations('\uE203A claim worth a source.\uE204\uE206 Done.')).toBe('A claim worth a source. Done.');
    expect(stripCitations('Ends mid-mark \uE200cite\uE202turn0sea')).toBe('Ends mid-mark');
  });

  it('keeps an entity’s name', () => {
    expect(stripCitations('Flights to \uE200entity\uE202["city","Paris","capital of France"]\uE201 are cheap.')).toBe('Flights to Paris are cheap.');
  });

  it('drops the bracket and bare forms', () => {
    expect(stripCitations('The rate is 6.5%【turn0search3†source】.')).toBe('The rate is 6.5%.');
    expect(stripCitations('As noted 【4:0†report.pdf】 earlier.')).toBe('As noted earlier.');
    expect(stripCitations('Lines 3 to 8 【12†L3-L8】')).toBe('Lines 3 to 8');
    expect(stripCitations('It rained citeturn0search0turn0news2.')).toBe('It rained.');
  });

  it('leaves ordinary text alone', () => {
    for (const text of [
      'Plain text, nothing to do.',
      'I cite three sources and recite a poem; excite the turn0 crowd.',
      '【重要】明日の会議は10時からです。',
      'مرحبا بالعالم، كيف حالك؟',
      'שלום עולם',
      'Private use elsewhere: \uE000 \uF8FF.',
      '```js\nconst a = 1;  \n\n\n```',
      '',
    ]) expect(stripCitations(text)).toBe(text);
    expect(hasCitations('Plain text')).toBe(false);
  });

  it('keeps Markdown whole', () => {
    const md = [
      '## Weather',
      '',
      `- **Delhi**: sunny ${cite('turn0forecast0')}`,
      `- [Mumbai](https://example.com/mumbai): rain ${cite('turn0forecast1')}`,
      '',
      `> Quoted line ${cite('turn0search0')}`,
      '',
      '| City | Temp |',
      '|---|---|',
      `| Delhi | 24°C ${cite('turn0forecast0')} |`,
    ].join('\n');
    expect(stripCitations(md)).toBe([
      '## Weather',
      '',
      '- **Delhi**: sunny',
      '- [Mumbai](https://example.com/mumbai): rain',
      '',
      '> Quoted line',
      '',
      '| City | Temp |',
      '|---|---|',
      '| Delhi | 24°C |',
    ].join('\n'));
  });

  it('takes away a line or list item that held only marks, and no blank lines pile up', () => {
    expect(stripCitations(`First paragraph.\n\n${cite('turn0search0')}\n\nSecond paragraph.`)).toBe('First paragraph.\n\nSecond paragraph.');
    expect(stripCitations(`- one\n- ${cite('turn0search0')}\n- two`)).toBe('- one\n- two');
    expect(stripCitations(`Answer.\n\n${cite('turn0search0')} ${cite('turn0search1')}\n`)).toBe('Answer.');
    expect(stripCitations(`${cite('turn0search0')}\n\nAnswer.`)).toBe('Answer.');
  });

  it('works in right-to-left text', () => {
    expect(stripCitations(`الطقس مشمس اليوم ${cite('turn0forecast0')}.`)).toBe('الطقس مشمس اليوم.');
    expect(stripCitations(`הטמפרטורה 24 מעלות ${cite('turn0forecast0')}، ושמשי`)).toBe('הטמפרטורה 24 מעלות، ושמשי');
    expect(stripCitations(`مرحبا ${cite('turn0search0')} بالعالم`)).toBe('مرحبا بالعالم');
  });
});

describe('CitationStream', () => {
  const run = (pieces: string[]) => {
    const s = new CitationStream();
    return pieces.map((p) => s.push(p)).join('') + s.end();
  };

  it('takes out a mark split over many pieces', () => {
    const text = `It will be sunny today. ${cite('turn0forecast0')}\n\nTomorrow rain ${cite('turn0forecast1')}.`;
    const whole = stripCitations(text);
    expect(whole).toBe('It will be sunny today.\n\nTomorrow rain.');
    for (const size of [1, 2, 3, 5, 7, 11]) {
      const pieces: string[] = [];
      for (let i = 0; i < text.length; i += size) pieces.push(text.slice(i, i + size));
      expect(run(pieces)).toBe(whole);
    }
  });

  it('ends as the whole text would, however it is cut', () => {
    const texts = [
      `## Weather\n\n- **Delhi**: sunny ${cite('turn0forecast0')}\n- ${cite('turn0search0')}\n- two\n\n> Quoted ${cite('turn0search0')}\n\n| a | b ${cite('turn0search1')} |`,
      `First paragraph.\n\n${cite('turn0search0')}\n\nSecond 【turn0search3†source】 paragraph citeturn0news1.`,
      `الطقس مشمس اليوم ${cite('turn0forecast0')}. Flights to entity["city","Paris"] are cheap.`,
    ];
    for (const text of texts) {
      for (const size of [1, 2, 4, 6, 9, 13]) {
        const pieces: string[] = [];
        for (let i = 0; i < text.length; i += size) pieces.push(text.slice(i, i + size));
        expect(run(pieces)).toBe(stripCitations(text));
      }
    }
  });

  it('never shows part of a mark', () => {
    const s = new CitationStream();
    const shown = [s.push('Sunny '), s.push('\uE200ci'), s.push('te\uE202turn0'), s.push('forecast0\uE201'), s.push('. Next')];
    expect(shown.join('')).not.toMatch(/[\uE200-\uE206]|cite|turn0/);
    expect(shown.join('') + s.end()).toBe('Sunny. Next');
  });

  it('passes ordinary text through, holding at most a word', () => {
    const s = new CitationStream();
    expect(s.push('Hello there, ')).toBe('Hello there,');
    expect(s.push('friend. I ci')).toBe(' friend. I');
    expect(s.push('te you.')).toBe(' cite you.');
    expect(s.end()).toBe('');
    expect(run(['【重要】', '明日の会議です。'])).toBe('【重要】明日の会議です。');
  });
});
