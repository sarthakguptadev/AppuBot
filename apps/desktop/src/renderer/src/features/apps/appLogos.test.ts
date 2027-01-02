import { describe, expect, it } from 'vitest';
import { keptLogo } from './appLogos';

describe('an app’s logo', () => {
  it('is the app’s own copy for the ones most asked for', () => {
    for (const s of ['gmail', 'googlecalendar', 'slack', 'github']) expect(keptLogo(`https://logos.composio.dev/api/${s}`)).not.toContain('composio');
  });
  it('is the list’s address for any other', () => {
    for (const u of ['https://logos.composio.dev/api/some-app', 'https://example.com/gmail', 'data:image/png;base64,AA']) expect(keptLogo(u)).toBe(u);
  });
});
