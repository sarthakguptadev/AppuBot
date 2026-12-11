import { describe, expect, it } from 'vitest';
import { WORKFLOW_NODE_KINDS } from '@appubot/protocol';
import { TEMPLATE_THUMB, WORKFLOW_TEMPLATES, templateBoard, templateStartsItself, templateThumb, templatesOffered } from './workflowTemplates';

const byId = (id: string) => WORKFLOW_TEMPLATES.find((x) => x.id === id)!;

describe('workflow templates', () => {
  it('lists five, in order, each step joined as written', () => {
    expect(WORKFLOW_TEMPLATES.map((x) => x.id)).toEqual(['brief', 'issues', 'report', 'price', 'post']);
    expect(byId('brief').steps.map((s) => s.kind)).toEqual(['trigger', 'agent', 'output']);
    expect(byId('issues').steps.map((s) => s.kind)).toEqual(['trigger', 'agent', 'output', 'output']);
    expect(byId('report').steps.map((s) => s.kind)).toEqual(['trigger', 'agent', 'approval', 'output']);
    expect(byId('price').steps.map((s) => s.kind)).toEqual(['trigger', 'agent', 'condition', 'output']);
    expect(byId('post').steps.map((s) => s.kind)).toEqual(['prompt', 'llm', 'image']);
    for (const tpl of WORKFLOW_TEMPLATES) for (const l of tpl.links) expect(tpl.steps.some((s) => s.key === l.from) && tpl.steps.some((s) => s.key === l.to)).toBe(true);
  });

  it('lays a template out as a board with fresh ids, its schedule and its bot', () => {
    const board = templateBoard(byId('report'), { botId: 'bot_1' })!;
    expect(board.nodes.map((n) => n.kind)).toEqual(['trigger', 'agent', 'approval', 'output']);
    const [start, sum, check, send] = board.nodes;
    expect(start!.kind === 'trigger' && start!.trigger).toEqual({ type: 'schedule', cron: '0 16 * * 5' });
    expect(sum!.kind === 'agent' && sum!.botId).toBe('bot_1');
    expect(check!.kind === 'approval' && check!.question).toBeTruthy();
    expect(send!.kind === 'output' && send!.title).toBeTruthy();
    expect(board.edges.map((e) => [e.from, e.to])).toEqual([[start!.id, sum!.id], [sum!.id, check!.id], [check!.id, send!.id]]);
    const again = templateBoard(byId('report'), { botId: 'bot_1' })!;
    expect(again.nodes[0]!.id).not.toBe(start!.id);
    expect(templateBoard(byId('brief'), { botId: 'b' })!.nodes[0]).toMatchObject({ trigger: { type: 'schedule', cron: '0 8 * * *' } });
  });

  it('offers only templates whose steps this app can run, and none needing a bot without one', () => {
    const offered = templatesOffered(true).map((x) => x.id);
    for (const tpl of WORKFLOW_TEMPLATES) {
      const known = tpl.steps.every((s) => (WORKFLOW_NODE_KINDS as readonly string[]).includes(s.kind));
      if (!known) expect(offered).not.toContain(tpl.id);
    }
    expect(offered).toContain('brief');
    expect(offered).toContain('report');
    expect(templatesOffered(false)).toEqual([]);
    expect(templateBoard(byId('brief'))).toBeUndefined();
  });

  it('makes a workflow that starts on its own only from a template with a trigger', () => {
    expect(templateStartsItself(byId('brief'))).toBe(true);
    expect(templateStartsItself(byId('post'))).toBe(false);
  });

  it('fits a template\'s picture inside its margin, centred', () => {
    for (const tpl of WORKFLOW_TEMPLATES) {
      const { boxes, curves } = templateThumb(tpl);
      const l = Math.min(...boxes.map((b) => b.x)), r = Math.max(...boxes.map((b) => b.x + b.w));
      const tp = Math.min(...boxes.map((b) => b.y)), bt = Math.max(...boxes.map((b) => b.y + b.h));
      expect(l).toBeGreaterThanOrEqual(TEMPLATE_THUMB.margin - 1e-9);
      expect(tp).toBeGreaterThanOrEqual(TEMPLATE_THUMB.margin - 1e-9);
      expect(r).toBeLessThanOrEqual(TEMPLATE_THUMB.w - TEMPLATE_THUMB.margin + 1e-9);
      expect(bt).toBeLessThanOrEqual(TEMPLATE_THUMB.h - TEMPLATE_THUMB.margin + 1e-9);
      expect(Math.abs(l + r - TEMPLATE_THUMB.w)).toBeLessThan(1e-6);
      expect(Math.abs(tp + bt - TEMPLATE_THUMB.h)).toBeLessThan(1e-6);
      expect(curves).toHaveLength(tpl.links.length);
    }
    // steps count as 200 tall: three in a row fill the height, so the width is what's left
    const brief = templateThumb(byId('brief')).boxes;
    expect(brief[0]!.h / brief[0]!.w).toBeCloseTo(200 / 320);
  });
});
