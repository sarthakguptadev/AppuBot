import { describe, expect, it } from 'vitest';
import { File, FileArchive, FileCode, FileImage, FileLines, FileMarkdown, FileMusic, FilePdf, FileSlides, FileSpreadsheet, FileText, FileVideo } from '../../components/ui/icons';
import { typeGlyph } from './glyph';

const g = (name: string, mimeType?: string, kind: 'file' | 'audio' | 'video' | 'image' = 'file') => typeGlyph({ kind, name, ...(mimeType ? { mimeType } : {}) });

describe('a file type glyph', () => {
  it('picks a glyph for each kind of file', () => {
    expect(g('report.pdf')).toBe(FilePdf);
    expect(g('scan', 'application/pdf')).toBe(FilePdf);
    expect(g('song.mp3')).toBe(FileMusic);
    expect(g('voice-note.webm', 'audio/webm')).toBe(FileMusic);
    expect(g('voice-note.webm', undefined, 'audio')).toBe(FileMusic);
    expect(g('clip.webm', 'video/webm')).toBe(FileVideo);
    expect(g('demo.mov')).toBe(FileVideo);
    expect(g('photo.heic', 'image/heic')).toBe(FileImage);
    expect(g('budget.xlsx')).toBe(FileSpreadsheet);
    expect(g('data.csv')).toBe(FileSpreadsheet);
    expect(g('pitch.pptx')).toBe(FileSlides);
    expect(g('pitch.key')).toBe(FileSlides);
    expect(g('notes.md')).toBe(FileMarkdown);
    expect(g('server.log')).toBe(FileLines);
    expect(g('todo.txt')).toBe(FileLines);
    expect(g('page.html')).toBe(FileCode);
    expect(g('app.tsx')).toBe(FileCode);
    expect(g('letter.docx')).toBe(FileText);
    expect(g('backup.zip')).toBe(FileArchive);
    expect(g('model.bin')).toBe(File);
    expect(g('')).toBe(File);
  });
});
