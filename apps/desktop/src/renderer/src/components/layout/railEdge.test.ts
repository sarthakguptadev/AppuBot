/**
 * The row of tabs over the page, and the bots' list: inside the page's card, which starts where the left bar ends on
 * every page.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(__dirname, f), 'utf8');
const row = read('tabRow.css');
const block = (selector: string) => row.slice(row.indexOf(`${selector} {`)).split('}')[0]!.split('{')[1]!;
const CARD = "html:not([data-theme='messages']) .app-tabbed";

describe('the row of tabs', () => {
  it('is as high as the rail is wide, and as the strip the window buttons are centred in', () => {
    const high = Number(/height: (\d+)px;/.exec(block('.tab-row'))![1]);
    expect(read('../../lib/store.ts')).toContain(`export const RAIL_WIDTH = ${high};`);
    expect(read('../../../../main/electron/window.ts')).toContain(`const TOP_STRIP = ${high};`);
    expect(read('../../web/start.js')).toContain(`inset: 0 0 auto; height: ${high}px; -webkit-app-region: drag;`);
  });
});

describe('the logo in a Mac window', () => {
  it('heads the rail in a button\'s place under the traffic lights, and is in the corner in full screen', () => {
    const mac = "html[data-platform='darwin']:not([data-fullscreen])";
    const px = (css: string, name: string) => Number(new RegExp(`${name}: (\\d+)px`).exec(css)![1]);
    const logo = block(`${mac} .tab-row-logo`);
    const high = px(block('.tab-row'), 'height'), top = px(logo, 'inset-block'), size = px(logo, 'height');
    const rail = read('Rail.tsx');
    // the rail starts under the row, 8px (pt-2) before its first button; its buttons are 36px, 6px apart
    expect(rail).toMatch(/className="rail-edge [^"]* pt-2 /);
    expect(rail).toContain('grid size-[36px]');
    expect([top - high, size]).toEqual([8, 36]);
    expect(high + px(block(`${mac} .app-tabbed .rail-edge`), 'padding-top')).toBe(top + size + 6);
    expect(block(`${mac} .tab-row-start[data-folded]`)).toContain('padding-left: var(--page-lights-end);');
    expect(block('.tab-row-logo')).toContain('inset-block: 0; left: 0;');
    expect(row.match(/^.*data-platform='darwin'.*\{/gm)!.every((x) => x.startsWith(mac))).toBe(true);
  });
});

describe('the folded list', () => {
  it('has its button clear of macOS\'s traffic lights at any zoom: three of 14, 23 apart, from 16 in', () => {
    const [, end] = /html\[data-platform='darwin'\] \{ --page-lights-end: calc\((\d+)px \/ var\(--ab-zoom, 1\)\); \}/.exec(read('page.css'))!;
    const x = Number(/return \{ x: (\d+),/.exec(read('../../../../main/electron/window.ts'))![1]);
    expect(Number(end)).toBeGreaterThanOrEqual(x + 2 * 23 + 14);
    expect(block('.tab-row-start[data-folded]')).toContain('min-width: max-content;');
  });

  it('has its first bot as far from the card\'s top as from its sides', () => {
    const sidebar = read('Sidebar.tsx');
    const bot = Number(/const STRIP_BOT = '[^']*\bsize-\[?(\d+)/.exec(sidebar)![1]);
    const wide = Number(/export const FOLDED_WIDTH = (\d+);/.exec(read('sidebarFold.ts'))![1]);
    const top = Number(/data-list="folded"[^]*?<nav [^>]*? pt-([\d.]+) /.exec(sidebar)![1]) * 4;
    expect(top).toBe((wide - (bot > 20 ? bot : bot * 4)) / 2);
  });
});

describe('the list in the page\'s card', () => {
  it('is on the page\'s colour, in the page\'s own edge and corners', () => {
    const page = block('.app-tabbed > .app-shell > .app-main');
    const edge = /border: [^;]+;/.exec(block('.app-tabbed > .app-shell > .app-main::after'))![0];
    const list = block(`${CARD} [data-list]::before`);
    expect(page).toContain('margin: 0 8px 8px 0; border-radius: var(--ab-page-r, 14px);');
    expect(list).toContain(edge);
    expect(list).toContain('border-radius: var(--ab-page-r, 14px) 0 0 var(--ab-page-r, 14px);');
    expect(list).toContain('background: var(--ab-content);');
    expect(block(`${CARD} [data-list]`)).toContain('height: calc(100% - 8px);');
    expect(block(`${CARD} > .app-shell > .app-main`)).toContain('border-top-left-radius: 0; border-bottom-left-radius: 0;');
  });

  it('is under the list, open or folded, and not in the Messages theme', () => {
    expect(row.match(/^.*\[data-list.*\{/gm)!.every((x) => x.startsWith(CARD))).toBe(true);
    expect(read('Sidebar.tsx').match(/data-list="(open|folded)"/g)).toEqual(['data-list="folded"', 'data-list="open"']);
  });

  it('has the list\'s column as far from the card\'s edge as from the line at the list\'s end', () => {
    expect(read('rail.css')).toContain('html:not([data-theme="messages"]) .rail-beside { padding-inline-start: calc(8px + var(--ab-hair)); }');
    const sidebar = read('Sidebar.tsx');
    expect(sidebar.match(/rail-beside/g)).toHaveLength(1);
    expect(sidebar).toContain("narrow ? 'min-h-0 w-full flex-1' : 'rail-beside h-full shrink-0'");
    expect(sidebar).toMatch(/<nav ref=\{scroller\} data-drag-scroll className="[^"]* px-2 /);
  });

  it('is the wide window\'s left bar\'s, not the phone-size bar\'s', () => {
    const rail = read('Rail.tsx');
    expect(rail.match(/rail-edge/g)).toHaveLength(1);
    expect(rail).toMatch(/<div key="rail" className="rail-edge /);
  });
});
