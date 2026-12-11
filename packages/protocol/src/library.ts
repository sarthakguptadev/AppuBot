/**
 * The Library: every picture, clip and file shared in the chats on a computer, by the person or by a bot (attached,
 * sent, spoken as a voice message, or linked to on the web), newest first
 * (`files.library`). The computer keeps them in its message index (services/messageSearch.ts) as it keeps the
 * messages' words, so a page of them is one indexed read however long the chats are. A picture pasted into a message
 * (kept in the message itself, not as a file) comes with its type only; its bytes are read one at a time
 * (`files.picture`). Methods only: `wire.ts` wires them in.
 */
import { z } from 'zod';
import { FileAttachmentSchema, Id, Timestamp } from './entities';

export const LibraryKind = z.enum(['image', 'video', 'audio', 'file']);
export type LibraryKind = z.infer<typeof LibraryKind>;

/** what a file is by its type, for the Library's type chips: a picture, a sound or clip, a document, code, a spreadsheet, else other (chat-core's `libraryType`) */
export const LibraryType = z.enum(['image', 'media', 'document', 'code', 'sheet', 'other']);
export type LibraryType = z.infer<typeof LibraryType>;

/** items in one page, at most */
export const LIBRARY_PAGE_MAX = 200;

export const LibraryItemSchema = z.object({
  /** `<messageId>:<part>`, and `:<n>` for a part's nth link: one item for good */
  key: z.string(),
  threadId: Id,
  /** the chat's bot */
  botId: Id,
  messageId: Id,
  /** its place among the message's parts */
  part: z.number().int().nonnegative(),
  /** who shared it: the person, or a bot (the chat's own, or another bot writing to it) */
  from: z.enum(['you', 'bot']),
  kind: LibraryKind,
  createdAt: Timestamp,
  /** a file the computer keeps (served from `file.url`) */
  file: FileAttachmentSchema.optional(),
  /** a picture kept in the message itself: its bytes from `files.picture` */
  picture: z.object({ mimeType: z.string() }).optional(),
  /** a file on the web the message links to (a PDF, a picture): its address, and its label or file name */
  link: z.object({ url: z.string(), name: z.string() }).optional(),
});
export type LibraryItem = z.infer<typeof LibraryItemSchema>;

export const LibraryQuerySchema = z.object({
  /** where the last page ended (its `cursor`) */
  cursor: z.string().max(100).optional(),
  limit: z.number().int().min(1).max(LIBRARY_PAGE_MAX).default(60),
  from: z.enum(['you', 'bot']).optional(),
  botId: Id.optional(),
  kinds: z.array(LibraryKind).max(4).optional(),
  types: z.array(LibraryType).max(6).optional(),
  /** shared at or after this time */
  since: Timestamp.optional(),
  /** shared before this time */
  until: Timestamp.optional(),
  /** words in its name, its caption or its message, each of them */
  query: z.string().trim().max(200).optional(),
});
export type LibraryQuery = z.input<typeof LibraryQuerySchema>;
/** a query as the computer reads it (the page size filled in) */
export type LibraryFilter = z.output<typeof LibraryQuerySchema>;

export const LibraryMethods = {
  /**
   * A page of the Library, newest first; `cursor` asks for the next one, absent at the end. `indexing`: older chats are
   * still being added, so more may turn up. `counts` (the first page only): how many match the other filters, by type.
   */
  'files.library': {
    params: LibraryQuerySchema,
    result: z.object({
      items: z.array(LibraryItemSchema),
      cursor: z.string().optional(),
      indexing: z.boolean(),
      counts: z.partialRecord(LibraryType, z.number().int().nonnegative()).optional(),
    }),
  },
  /**
   * The Library's places and how many files each holds, whatever the search: every file, the recent ones (shared at
   * or after `recentSince`), and each bot's, with when its newest came. A bot with none is left out.
   */
  'files.libraryPlaces': {
    params: z.object({ recentSince: Timestamp }),
    result: z.object({
      total: z.number().int().nonnegative(),
      recent: z.number().int().nonnegative(),
      bots: z.array(z.object({ botId: Id, count: z.number().int().nonnegative(), latest: Timestamp })),
    }),
  },
  /**
   * Deletes files the computer keeps (`LibraryItem.file`): each one's copy goes to the bin and the Library forgets it;
   * the messages it was shared in stay, without it. Each id is deleted or failed (unknown, or the disk refused).
   */
  'files.delete': {
    params: z.object({ ids: z.array(Id).min(1).max(LIBRARY_PAGE_MAX) }),
    result: z.object({ deleted: z.array(Id), failed: z.array(Id) }),
  },
  /** a copy of a file the computer keeps, in its Downloads folder under a free name: where it went */
  'files.saveToDownloads': {
    params: z.object({ id: Id }),
    result: z.object({ path: z.string() }),
  },
  /** a picture kept in a message (`LibraryItem.picture`): its bytes, base64 */
  'files.picture': {
    params: z.object({ messageId: Id, part: z.number().int().nonnegative() }),
    result: z.object({ mimeType: z.string(), data: z.string() }),
  },
} as const;
