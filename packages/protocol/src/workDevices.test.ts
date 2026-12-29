import { describe, expect, it } from 'vitest';
import { Events, Methods } from './wire';
import { workDevicePrice, WorkDevicesSchema } from './workDevices';

const rates = { cpu: 80 / 730, memoryGb: 70 / 730, diskGb: 8 / 730 };
const at = 1_800_000_000_000;

describe('the devices bots work on', () => {
  it('a list, as it is asked for and as it is told', () => {
    const devices = [
      { id: 'd1', kind: 'stays', name: 'Workshop', state: 'on', since: at, shape: { cpu: 2, memory: 4, disk: 12 }, asks: 'full', using: [], busy: false, sleepsAt: at + 300_000, createdAt: at },
      { id: 'd2', kind: 'stays', name: 'Archive', state: 'asleep', since: at, shape: { cpu: 4, memory: 8, disk: 20 }, asks: 'full', using: [], held: { why: 'credits', deletesAt: at + 7 * 86_400_000 }, createdAt: at },
      { id: 'd3', kind: 'something newer', name: 'Shed', linkId: 'link_1', state: 'on', since: at, asks: 'ask', using: [{ botId: 'bot_1', threadId: 'thr_1' }], busy: true, createdAt: at },
    ];
    const list = { devices, offers: [{ cpu: 2, memory: 4, disk: { min: 12, max: 12 } }], rates, max: 5 };
    expect(WorkDevicesSchema.parse(list)).toEqual(list);
    expect(Methods['workDevices.list'].result.parse(list)).toEqual(list);
    expect(Events['workDevices.updated'].parse({ devices })).toEqual({ devices });
  });

  it('awake it costs all of it, asleep its disk', () => {
    expect(workDevicePrice({ cpu: 2, memory: 4, disk: 12 }, rates)).toEqual({ awakePerHour: 0.73, asleepPerHour: 0.13 });
    expect(workDevicePrice({ cpu: 4, memory: 32, disk: 80 }, rates)).toEqual({ awakePerHour: 4.38, asleepPerHour: 0.88 });
  });

  it('one that is made has a name', () => {
    const make = Methods['workDevices.make'].params;
    const ask = { requestId: 'press-0001', name: '  Workshop ', shape: { cpu: 2, memory: 4, disk: 12 } };
    expect(make.parse(ask)).toMatchObject({ name: 'Workshop' });
    expect(make.safeParse({ ...ask, name: ' ' }).success).toBe(false);
  });
});
