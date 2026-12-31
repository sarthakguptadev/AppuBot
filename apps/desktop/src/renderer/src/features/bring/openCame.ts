/** Opens a bot that has just come to the computer on screen, once its list has it. */
import { openBot } from '../../lib/actions';
import { getState, useStore } from '../../lib/store';

const LISTED_MS = 5_000;
export async function openCame(id: string): Promise<void> {
  const listed = (): boolean => getState().bots.some((b) => b.id === id);
  if (!listed()) await new Promise<void>((done) => {
    const end = (): void => { off(); clearTimeout(timer); done(); };
    const off = useStore.subscribe(() => { if (listed()) end(); });
    const timer = setTimeout(end, LISTED_MS);
  });
  if (listed()) openBot(id);
}
