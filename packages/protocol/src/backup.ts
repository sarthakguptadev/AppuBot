/**
 * Backups of everything on a computer (Settings › Backups): its bots, chats, memory, skills, routines, settings and the
 * Vault, in one file sealed with a password the person chooses (AES-256-GCM, a key made from the password with scrypt),
 * made when asked and on a schedule, kept in a folder (the last `keep`), and put back from one (`backup.restore`,
 * which restarts the computer's AppuBot to take it in). Methods and events only: `wire.ts` wires them in.
 */
import { z } from 'zod';
import { FileAttachmentSchema, Timestamp } from './entities';

/** a backup file's ending */
export const BACKUP_EXT = '.appubot-backup';
/** the shortest password a backup takes */
export const BACKUP_PASSWORD_MIN = 8;
/** how many backups the folder may keep (the oldest go first) */
export const BACKUP_KEEP_CHOICES = [3, 5, 10, 20] as const;
export const BACKUP_KEEP_DEFAULT = 5;

export const BackupEvery = z.enum(['off', 'day', 'week']);
export type BackupEvery = z.infer<typeof BackupEvery>;

/** one backup in the folder, as its unencrypted head says (nothing in it needs the password) */
export const BackupFileSchema = z.object({
  /** its file name in the folder */
  id: z.string(),
  size: z.number().int().nonnegative(),
  createdAt: Timestamp,
  /** made by the schedule, not by Back up now */
  auto: z.boolean().default(false),
  /** the computer it was made on */
  computer: z.string().optional(),
});
export type BackupFile = z.infer<typeof BackupFileSchema>;

export const BackupStatusSchema = z.object({
  every: BackupEvery,
  keep: z.number().int().min(1).max(100),
  /** where the backups are kept */
  folder: z.string(),
  /** a password is saved, so the schedule (and Back up now) can run */
  hasPassword: z.boolean(),
  running: z.boolean(),
  /** the last backup that was made */
  lastAt: Timestamp.optional(),
  /** the last try failed, and why (cleared by the next one that works) */
  lastError: z.string().optional(),
  /** when the schedule makes the next one */
  nextAt: Timestamp.optional(),
  /** this computer can put a backup back (it can restart its AppuBot to take it in) */
  canRestore: z.boolean(),
  backups: z.array(BackupFileSchema),
});
export type BackupStatus = z.infer<typeof BackupStatusSchema>;

export const BackupMethods = {
  'backup.status': { params: z.object({}), result: BackupStatusSchema },
  /** the schedule, how many to keep, the folder (the computer's own window only) and the password */
  'backup.configure': {
    params: z.object({
      every: BackupEvery.optional(),
      keep: z.number().int().min(1).max(100).optional(),
      folder: z.string().min(1).max(4096).optional(),
      password: z.string().min(BACKUP_PASSWORD_MIN).max(1024).optional(),
    }),
    result: BackupStatusSchema,
  },
  /** makes a backup now (with the saved password) and answers once it is written */
  'backup.run': { params: z.object({}), result: BackupStatusSchema },
  'backup.delete': { params: z.object({ id: z.string().min(1) }), result: BackupStatusSchema },
  /** a backup as a file of this computer, to download from another one */
  'backup.download': { params: z.object({ id: z.string().min(1) }), result: FileAttachmentSchema },
  /**
   * Puts a backup back: one in the folder (`id`), a file uploaded to this computer (`fileId`) or, from the computer's
   * own window, a file on it (`path`). Checked and unpacked first; then AppuBot restarts and takes it in, keeping what
   * it replaces aside. A wrong password changes nothing.
   */
  'backup.restore': {
    params: z.object({ id: z.string().min(1).optional(), fileId: z.string().min(1).optional(), path: z.string().min(1).optional(), password: z.string().min(1).max(1024) }),
    result: z.object({ restarting: z.boolean() }),
  },
} as const;

export const BackupEvents = {
  /** a backup started, finished or failed, or the settings changed */
  'backup.status': BackupStatusSchema,
} as const;
