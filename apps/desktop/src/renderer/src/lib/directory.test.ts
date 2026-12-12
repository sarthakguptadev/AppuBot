/**
 * The Marketplace's lists with the site out of reach (offline, or a site without its lists): the bots and skills
 * shipped with the app show and stay, a bot's file comes from them too, and the site's list takes over when it answers.
 */
import { describe, expect, it, vi } from 'vitest';

let siteDown = true;
const site = { updatedAt: '2999-01-01', categories: [{ id: 'design', name: 'Design' }], skills: [{ slug: 'only', name: 'Only' }] };
const directory = vi.fn(async (req: { kind: string }) => {
  if (siteDown) throw new TypeError('fetch failed');
  if (req.kind === 'skills') return site;
  throw new Error('not asked here');
});
vi.mock('./native', () => ({ native: () => ({ directory }) }));

const { directoryBot, refreshDirectory, refreshSkills, useDirectory, useSkillsIndex } = await import('./directory');

describe('the Marketplace with the network blocked', () => {
  it('shows the skills shipped with the app, and keeps them when the site fails', async () => {
    expect(useSkillsIndex.getState().index?.skills).toHaveLength(22);
    await refreshSkills();
    expect(directory).toHaveBeenCalledWith({ kind: 'skills' });
    expect(useSkillsIndex.getState()).toMatchObject({ failed: true, loading: false });
    expect(useSkillsIndex.getState().index?.skills.map((s) => s.slug)).toContain('pdf');
  });

  it('shows the bots shipped with the app, and opens one of them from its shipped file', async () => {
    expect(useDirectory.getState().index?.bots).toHaveLength(18);
    await refreshDirectory();
    expect(useDirectory.getState().failed).toBe(true);
    expect(useDirectory.getState().index?.bots).toHaveLength(18);
    expect((await directoryBot('news-brief')).name).toBe('News Brief');
    await expect(directoryBot('not-shipped')).rejects.toThrow('fetch failed');
  });

  it('takes the site’s list once it answers', async () => {
    siteDown = false;
    await refreshSkills();
    expect(useSkillsIndex.getState().index?.updatedAt).toBe('2999-01-01');
  });
});
