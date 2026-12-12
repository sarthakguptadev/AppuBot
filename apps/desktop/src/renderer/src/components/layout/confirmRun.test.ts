import { describe, expect, it } from 'vitest';
import { runConfirm } from './confirmRun';

describe('the confirm dialog\'s action', () => {
  it('is done when the action is', async () => {
    let ran = 0;
    expect(await runConfirm(async () => { ran += 1; }, 'Something went wrong')).toEqual({ ok: true });
    expect(await runConfirm(() => { ran += 1; }, 'Something went wrong')).toEqual({ ok: true });
    expect(ran).toBe(2);
  });

  it('keeps the reason when it fails', async () => {
    expect(await runConfirm(async () => { throw new Error('The folder is in use'); }, 'Something went wrong')).toEqual({ ok: false, error: 'The folder is in use' });
    expect(await runConfirm(() => { throw 'Offline'; }, 'Something went wrong')).toEqual({ ok: false, error: 'Offline' });
    expect(await runConfirm(async () => { throw new Error(' '); }, 'Something went wrong')).toEqual({ ok: false, error: 'Something went wrong' });
    expect(await runConfirm(async () => { throw { code: 1 }; }, 'Something went wrong')).toEqual({ ok: false, error: 'Something went wrong' });
  });
});
