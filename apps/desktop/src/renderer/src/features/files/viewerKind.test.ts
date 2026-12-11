import { describe, expect, it } from 'vitest';
import { viewerKind } from './viewerKind';

const f = (name: string, mimeType: string, size = 10_000) => ({ name, mimeType, size });

describe('viewerKind', () => {
  it('shows PDFs in the viewer, by type or by ending', () => {
    expect(viewerKind(f('invoice.pdf', 'application/pdf'))).toBe('pdf');
    expect(viewerKind(f('scan.PDF', 'application/octet-stream'))).toBe('pdf');
  });

  it('leaves a very big PDF to its own app', () => {
    expect(viewerKind(f('atlas.pdf', 'application/pdf', 200 * 1024 * 1024))).toBeNull();
  });

  it('keeps what the app showed before, and still sends a zip to its own app', () => {
    expect(viewerKind(f('notes.md', 'text/markdown'))).toBe('markdown');
    expect(viewerKind(f('photo.png', 'image/png'))).toBe('image');
    expect(viewerKind(f('receipts.zip', 'application/zip'))).toBeNull();
  });
});
