import { describe, expect, it } from 'vitest';
import { TOOL_KEYS } from './annotations';
import { getToolStyle, toolForKey } from './toolStyle';

describe('tool keys', () => {
  it('picks a tool by its plain key; P, M and E pick what the draw tool draws with', () => {
    expect(Object.keys(TOOL_KEYS).sort()).toEqual(['e', 'h', 'm', 'n', 'p', 'r', 'v']);
    expect(toolForKey('m')).toBe('draw');
    expect(getToolStyle().draw).toBe('marker');
    expect(toolForKey('e')).toBe('draw');
    expect(getToolStyle().draw).toBe('eraser');
    expect(toolForKey('n')).toBe('note');
    expect(toolForKey('r')).toBe('shape');
    expect(toolForKey('v')).toBe('select');
    expect(toolForKey('x')).toBeNull();
  });
});
