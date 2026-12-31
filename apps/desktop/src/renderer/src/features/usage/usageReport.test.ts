// @vitest-environment happy-dom
/** The Usage report on the account's cloud, whose use is counted in Usage Credits: tokens, and no money anywhere. */
import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { mockUsageSummary } = await import('../../dev/mockUsage');
const { UsageReport } = await import('./UsageReport');

const draw = (costs: boolean): string => renderToStaticMarkup(createElement(UsageReport, { data: mockUsageSummary({ range: '30d', scope: 'bots' }), metric: costs ? 'cost' : 'tokens', costs, updatedAt: 0 })).replace(/<[^>]+>/g, ' ');
const MONEY = /[$]|USD|\bcost|price/i;

it('says costs on a computer', () => { expect(draw(true)).toMatch(MONEY); });
it('says none on the cloud', () => { expect(draw(false)).toMatch(/tokens/i); expect(draw(false).match(MONEY)).toBeNull(); });
