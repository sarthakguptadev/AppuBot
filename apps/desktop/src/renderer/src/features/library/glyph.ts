// A file's type as a glyph, for a file shown without a picture: a PDF, a sound (a voice note too), a clip, a picture, a
// sheet, slides, Markdown, plain text, code or a page, another document, an archive, else a plain file.
import type { LibraryKind } from '@appubot/protocol';
import { fileExtLabel, libraryType } from '@appubot/chat-core';
import { File, FileArchive, FileCode, FileImage, FileLines, FileMarkdown, FileMusic, FilePdf, FileSlides, FileSpreadsheet, FileText, FileVideo, type IconComponent } from '../../components/ui/icons';

const AUDIO_ENDINGS = new Set(['aac', 'flac', 'm4a', 'mp3', 'oga', 'ogg', 'opus', 'wav']);
const SLIDE_ENDINGS = new Set(['key', 'odp', 'ppt', 'pptx']);
const ARCHIVE_ENDINGS = new Set(['7z', 'bz2', 'gz', 'rar', 'tar', 'tgz', 'xz', 'zip']);

export function typeGlyph(f: { kind: LibraryKind; name: string; mimeType?: string }): IconComponent {
  const ending = fileExtLabel(f.name).toLowerCase();
  const mime = (f.mimeType ?? '').toLowerCase();
  const type = libraryType(f);
  if (ending === 'pdf' || mime === 'application/pdf') return FilePdf;
  if (type === 'media') return f.kind === 'audio' || mime.startsWith('audio/') || AUDIO_ENDINGS.has(ending) ? FileMusic : FileVideo;
  if (type === 'image') return FileImage;
  if (type === 'sheet') return FileSpreadsheet;
  if (SLIDE_ENDINGS.has(ending)) return FileSlides;
  if (ending === 'md' || ending === 'markdown') return FileMarkdown;
  if (ending === 'txt' || ending === 'log') return FileLines;
  if (type === 'code' || ending === 'htm' || ending === 'html') return FileCode;
  if (type === 'document') return FileText;
  if (ARCHIVE_ENDINGS.has(ending)) return FileArchive;
  return File;
}
