/**
 * The Library: every picture, clip and file shared in the chats on a computer, by the person or by a bot (attached,
 * sent, spoken as a voice message, or linked to on the web), newest first
 * (`files.library`). The computer keeps them in its message index (services/messageSearch.ts) as it keeps the
 * messages' words, so a page of them is one indexed read however long the chats are. A picture pasted into a message
 * (kept in the message itself, not as a file) comes with its type only; its bytes are read one at a time
 * (`files.picture`). A bot's files can be put in its folders (`files.folders`, `files.folderChange`): the computer keeps the
 * folders and which file is in which, and never moves a file on disk for it. Methods only: `wire.ts` wires them in.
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
/** folders on a computer, at most */
export const LIBRARY_FOLDERS_MAX = 500;
/** a folder's name, at most this many characters */
export const LIBRARY_FOLDER_NAME_MAX = 80;
/** folders nest this deep, at most (a bot's own folders are the first level) */
export const LIBRARY_FOLDER_DEPTH = 5;
/** files put in folders on a computer, at most */
export const LIBRARY_PLACED_MAX = 20_000;
/** files moved in one `files.place`, at most (bigger moves go in batches) */
export const LIBRARY_MOVE_MAX = 2_000;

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
  /** the folder it is in */
  folderId: Id.optional(),
  /** a workflow's output (shared in one of its runs' chats): the workflow, and its name ('' for none) */
  workflow: z.object({ id: Id, name: z.string() }).optional(),
});
export type LibraryItem = z.infer<typeof LibraryItemSchema>;

/** A folder of a bot's files: inside another of its folders (`parentId`) or at the top. */
export const LibraryFolderSchema = z.object({
  id: Id,
  botId: Id,
  parentId: Id.nullable(),
  name: z.string().trim().min(1).max(LIBRARY_FOLDER_NAME_MAX),
  createdAt: Timestamp,
});
export type LibraryFolder = z.infer<typeof LibraryFolderSchema>;

/** a folder by its path from its bot's top, names joined by "/" ("Trips/Goa") */
const LibraryFolderPath = z.string().trim().min(1).max(LIBRARY_FOLDER_DEPTH * (LIBRARY_FOLDER_NAME_MAX + 1));

/** a file put in a folder (`folderId`), or taken out of any (null), by its item's `key` */
export const LibraryPlacementSchema = z.object({ key: z.string().min(1).max(100), folderId: Id.nullable() });
export type LibraryPlacement = z.infer<typeof LibraryPlacementSchema>;

const ItemKey = z.string().min(1).max(100);

/** a change to the folders: each is applied whole or refused (`changeFolders` in libraryFolders.ts) */
export const LibraryFolderChangeSchema = z.discriminatedUnion('type', [
  /** a new folder (its id made by the page), with files put in it at once */
  z.object({ type: z.literal('create'), folder: LibraryFolderSchema, keys: z.array(ItemKey).max(LIBRARY_MOVE_MAX).optional() }),
  z.object({ type: z.literal('rename'), id: Id, name: z.string().trim().min(1).max(LIBRARY_FOLDER_NAME_MAX) }),
  /** the folder and every folder in it; the files in them stay with the bot, in no folder */
  z.object({ type: z.literal('delete'), id: Id }),
  /** into another folder of its bot's (or its top: null), before a sibling or else last */
  z.object({ type: z.literal('move'), id: Id, parentId: Id.nullable(), before: Id.nullable().optional() }),
  /** files into a folder of the bot they came from, or out of any (null) */
  z.object({ type: z.literal('place'), keys: z.array(ItemKey).min(1).max(LIBRARY_MOVE_MAX), folderId: Id.nullable() }),
  /** deleted folders back where they were in the list (`at`), with the files they held */
  z.object({
    type: z.literal('restore'),
    folders: z.array(z.object({ folder: LibraryFolderSchema, at: z.number().int().nonnegative() })).min(1).max(LIBRARY_FOLDERS_MAX),
    placed: z.array(LibraryPlacementSchema).max(LIBRARY_PLACED_MAX),
  }),
]);
export type LibraryFolderChange = z.infer<typeof LibraryFolderChangeSchema>;

/** what a folder holds, for its row and tile */
export const LibraryFolderStatsSchema = z.object({
  count: z.number().int().nonnegative(),
  latest: Timestamp.optional(),
  peek: z.array(LibraryItemSchema).max(3),
});
export type LibraryFolderStats = z.infer<typeof LibraryFolderStatsSchema>;

/** the folders in order, the change count, and what each holds */
export const LibraryFoldersSchema = z.object({
  rev: z.number().int().nonnegative(),
  folders: z.array(LibraryFolderSchema),
  stats: z.record(z.string(), LibraryFolderStatsSchema),
});
export type LibraryFolders = z.infer<typeof LibraryFoldersSchema>;

export const LibraryQuerySchema = z.object({
  /** where the last page ended (its `cursor`) */
  cursor: z.string().max(100).optional(),
  limit: z.number().int().min(1).max(LIBRARY_PAGE_MAX).default(60),
  from: z.enum(['you', 'bot']).optional(),
  /** the bot's: its chats' files, a workflow's outputs only once in one of its folders */
  botId: Id.optional(),
  /** a workflow's outputs */
  workflowId: Id.optional(),
  /** only the bots' files: a workflow's outputs in no bot's folder are left out */
  held: z.boolean().optional(),
  kinds: z.array(LibraryKind).max(4).optional(),
  types: z.array(LibraryType).max(6).optional(),
  /** shared at or after this time */
  since: Timestamp.optional(),
  /** shared before this time */
  until: Timestamp.optional(),
  /** words in its name, its caption or its message, each of them */
  query: z.string().trim().max(200).optional(),
  /** in this folder or any folder inside it */
  folderId: Id.optional(),
  /** in no folder */
  unsorted: z.boolean().optional(),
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
      /** the bots' files in no folder (a computer from before folders sends none) */
      unsorted: z.number().int().nonnegative().optional(),
      /** each workflow with outputs: how many, and its name ('' for none; a computer from before sends none) */
      workflows: z.array(z.object({ workflowId: Id, name: z.string(), count: z.number().int().nonnegative() })).optional(),
    }),
  },
  /**
   * The folders as the computer has them: in order (siblings show in this order), with `rev` going up at each change,
   * and for each folder how many files it holds (its subfolders' included), when the newest came and up to three of the
   * newest (for its tile). A removed bot's folders are left out.
   */
  'files.folders': {
    params: z.object({}),
    result: LibraryFoldersSchema,
  },
  /**
   * One change to the folders, made on the page first (`changeFolders`, the same rules) and then here: all of it, or
   * a refusal saying why. The folders as they are after it; a delete also gives the files it took out of folders.
   */
  'files.folderChange': {
    params: z.object({ change: LibraryFolderChangeSchema }),
    result: LibraryFoldersSchema.extend({ dropped: z.array(LibraryPlacementSchema).optional() }),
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
  /**
   * A bot's own Library folders, in words for it: each folder by its path ("Trips/Goa") with the files in it (key
   * and name), and its files in no folder. `folder`: that folder only.
   */
  'agent.library.folders': {
    params: z.object({ folder: LibraryFolderPath.optional() }),
    result: z.object({ text: z.string() }),
  },
  /**
   * A bot changes its own Library folders, by path and by file key (from `agent.library.folders`): `create` makes
   * `folder` (and any level missing) with `files` in it; `rename` names `folder` `name`; `move` puts `folder` in `to`
   * (or at the top); `delete` drops `folder` and the folders in it, the files in them staying in no folder; `place` puts
   * `files` in `to` (made if missing), or with no `to` takes them out. No file moves on disk. What changed, in words.
   */
  'agent.library.organize': {
    params: z.object({
      action: z.enum(['create', 'rename', 'move', 'delete', 'place']),
      folder: LibraryFolderPath.optional(),
      name: z.string().min(1).max(LIBRARY_FOLDER_NAME_MAX).optional(),
      to: LibraryFolderPath.optional(),
      files: z.array(ItemKey).min(1).max(LIBRARY_MOVE_MAX).optional(),
    }),
    result: z.object({ text: z.string() }),
  },
} as const;
