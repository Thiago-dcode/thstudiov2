/**
 * First key of every two-int Postgres advisory lock this codebase takes; the second key is the
 * entity id. One place, so two features can never pick the same namespace by accident.
 *
 * - `STORAGE`: per user, transaction-scoped, around the storage quota check (`withStorageLock`).
 * - `MEDIA`: per media, session-scoped, around every worker media job (`withMediaLock`).
 *
 * A media lock may be held while a storage lock is taken (process-media does), never the reverse.
 */
export const ADVISORY_LOCK_NAMESPACE = {
  STORAGE: 7001,
  MEDIA: 7002,
} as const;

export type AdvisoryLockNamespace = (typeof ADVISORY_LOCK_NAMESPACE)[keyof typeof ADVISORY_LOCK_NAMESPACE];
