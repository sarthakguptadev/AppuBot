import { describe, expect, it } from 'vitest';
import type { WorkDevice } from '@appubot/protocol';
import { deleteNote, deviceNote, devicePrice, deviceSize, diskChoices, newDeviceName, sortedDevices } from './workDevices';

const device = (d: Partial<WorkDevice>): WorkDevice => ({ id: 'd', kind: 'stays', name: 'Box', state: 'on', since: 0, asks: 'full', using: [], createdAt: 0, ...d });

describe('devices bots work on', () => {
  it('lists computers that stay first, each oldest first', () => {
    const list = [device({ id: 'l', kind: 'laptop', createdAt: 1 }), device({ id: 'b', createdAt: 3 }), device({ id: 'a', createdAt: 2 })];
    expect(sortedDevices(list).map((d) => d.id)).toEqual(['a', 'b', 'l']);
  });

  it('says a size, and a price an hour awake and asleep', () => {
    const shape = { cpu: 2, memory: 4, disk: 12 };
    expect(deviceSize(shape)).toBe('4 GB RAM · 2 vCPU · 12 GB disk');
    expect(devicePrice(shape, { cpu: 0.2, memoryGb: 0.05, diskGb: 0.011 }, 'en')).toEqual({ awake: '0.73', asleep: '0.13' });
  });

  it('offers the disks a size takes', () => {
    expect(diskChoices({ cpu: 2, memory: 4, disk: { min: 12, max: 12 } })).toEqual([12]);
    expect(diskChoices({ cpu: 4, memory: 32, disk: { min: 12, max: 80 } })).toEqual([12, 20, 40, 80]);
    expect(diskChoices({ cpu: 4, memory: 16, disk: { min: 12, max: 30 } })).toEqual([12, 20, 30]);
  });

  it('says when what is on one is deleted, over why it failed', () => {
    const at = Date.UTC(2026, 11, 28, 12);
    expect(deviceNote(device({}))).toBeUndefined();
    expect(deviceNote(device({ state: 'failed', error: { code: 'x', message: 'No room.' } }))).toBe('No room.');
    expect(deviceNote(device({ held: { why: 'credits', deletesAt: at }, error: { code: 'x', message: 'No room.' } }), at - 86_400_000)).toBe('Out of credits. Deleted with its files on Dec 28.');
    expect(deviceNote(device({ held: { why: 'credits' } }))).toBe('Out of credits. Its files are kept.');
  });

  it('says before it deletes one whether something is nowhere else', () => {
    expect(deleteNote(device({}))).toBe('Its files, programs and Chrome sign-ins are deleted for good.');
    expect(deleteNote(device({ onlyHere: true }))).toBe('Some of your older chats or files are only on this computer. Its files, programs and Chrome sign-ins are deleted for good.');
  });

  it('names a new one apart from the others', () => {
    expect(newDeviceName([])).toBe('My computer');
    expect(newDeviceName(['my computer ', 'My computer 2'])).toBe('My computer 3');
  });
});
