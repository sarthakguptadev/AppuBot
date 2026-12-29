import { afterEach, describe, expect, it } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { phaseWords } from './cloudView';
import { cloudWords } from './cloudWords';

const base: CloudAccountView = { signedIn: true, paired: false };
const itself: CloudAccountView = { ...base, brain: true, brainWire: true };
const show = (view: CloudAccountView, team?: string) => { useCloud.setState({ view }); useCloudLink.setState({ computer: 'cloud', team }); };
afterEach(() => { useCloud.setState({ view: null }); useCloudLink.setState({ computer: 'local', team: undefined }); });

describe('what is said of a cloud', () => {
  it('names no computer where the bots run in the cloud itself', () => {
    show(itself);
    expect(cloudWords('cloud.pane.unreachable')).toBe('Can’t reach AppuBot Cloud');
    expect(cloudWords('cloud.strip.error', { error: 'offline' })).toBe('Can’t reach AppuBot Cloud: offline');
    expect(cloudWords('skills.teach.desc.screen', { name: 'Ada' })).not.toMatch(/computer/i);
    expect(phaseWords('on-hold', itself).line).toMatch(/^AppuBot Cloud is paused/);
    expect(phaseWords('suspended', itself).line).toMatch(/^AppuBot Cloud was stopped/);
  });

  it('keeps a computer’s words for a cloud computer', () => {
    show(base);
    expect(cloudWords('cloud.pane.unreachable')).toBe('Can’t reach your AppuBot computer');
    expect(phaseWords('on-hold', base).line).toMatch(/^Your AppuBot computer is paused/);
  });

  it('goes by the cloud on screen, or the one asked about', () => {
    show(itself, 'team_1');
    expect(cloudWords('app.error.cloudNoAnswer')).toMatch(/^Your AppuBot computer/);
    expect(cloudWords('app.error.cloudNoAnswer', undefined, null)).toMatch(/^AppuBot Cloud/);
  });
});
