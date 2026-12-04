import { describe, expect, it } from 'vitest';
import { floorVerdict } from './floorHook';

describe('floorVerdict', () => {
  it('refuses a command no level allows', () => {
    const v = floorVerdict(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rm -rf ~' } }), '/Users/sam');
    expect(v).toMatch(/deletes your home folder/);
  });

  it('lets anything else through, and input it cannot read', () => {
    expect(floorVerdict(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rm -rf dist' } }), '/Users/sam')).toBeUndefined();
    expect(floorVerdict(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '/etc/hosts' } }), '/Users/sam')).toBeUndefined();
    expect(floorVerdict('not json', '/Users/sam')).toBeUndefined();
  });
});
