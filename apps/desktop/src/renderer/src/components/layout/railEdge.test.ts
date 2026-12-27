/**
 * The line between the left bar and the bots' list on the web: the one a page has where it starts, in the same place.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(__dirname, f), 'utf8');
const rule = /^([^\n{}]*\.rail-edge::after) \{([^}]*)\}/m.exec(read('rail.css'));

describe('the line beside the left bar', () => {
  it('is the page\'s own line, on the page\'s colour', () => {
    const page = /\.content-card::before \{([^}]*)\}/.exec(read('../../index.css'))![1]!;
    const border = /border-left: [^;]+;/.exec(page)![0];
    expect(border).toBe('border-left: var(--ab-hair) solid var(--ab-hairline);');
    expect(rule![2]).toContain(border);
    expect(rule![2]).toContain('background: var(--ab-content);');
    expect(rule![2]).toContain('inset-block: 0; left: 100%;');
  });

  it('is only on the web, beside the list, and not in the Messages theme', () => {
    expect(rule![1]).toBe('html[data-platform="web"][data-glass="on"]:not([data-theme="messages"]) .app-shell:not([data-lead="rail"]) > .rail-edge::after');
    expect(read('MainLayout.tsx')).toContain("data-lead={isRailPage(mainPage) ? 'rail'");
  });

  it('is the wide window\'s left bar\'s, not the phone-size bar\'s', () => {
    const rail = read('Rail.tsx');
    expect(rail.match(/rail-edge/g)).toHaveLength(1);
    expect(rail).toMatch(/<div key="rail" className=\{cn\('rail-edge /);
  });
});
