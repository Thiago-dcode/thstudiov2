export class DbException extends Error {
  public code: number = 500;
  constructor(message: string, code: number = 500) {
    super(message);
    this.name = 'DbException';
    this.code = code;
  }
} 
export class DbWrongTableException extends DbException {
  constructor(message: string) {
    super(message);
    this.name = 'DbWrongTableException';
  }
}

/**
 * A write violated a unique constraint (PostgreSQL SQLSTATE 23505). Raised so callers can
 * recover — e.g. a slug allocator losing a race can retry — instead of the driver error
 * surfacing as an unhandled 500.
 */
export class DbUniqueViolationException extends DbException {
  /** Name of the violated constraint, when the driver reports one. */
  public readonly constraintName?: string;

  constructor(message: string, constraintName?: string) {
    super(message, 409);
    this.name = 'DbUniqueViolationException';
    this.constraintName = constraintName;
  }
}

/**
 * A transaction was rolled back because a statement inside it failed, even though the callback
 * caught that failure and returned normally. In Postgres one failed statement aborts the whole
 * transaction, so nothing the callback wrote was saved.
 */
export class DbTransactionAbortedException extends DbException {
  constructor(public readonly cause?: unknown) {
    super('Transaction rolled back: a statement inside it failed, so nothing was saved');
    this.name = 'DbTransactionAbortedException';
  }
}

/**
 * {@link PostgresClient.withAdvisoryLock} could not take its lock because another session holds it.
 * The callback did not run. Callers decide whether to wait, defer or give up.
 */
export class AdvisoryLockBusyError extends DbException {
  constructor(
    public readonly namespace: number,
    public readonly key: number,
  ) {
    super(`Advisory lock ${namespace}:${key} is held by another session`, 409);
    this.name = 'AdvisoryLockBusyError';
  }
}

/** PostgreSQL `unique_violation`. */
export const PG_UNIQUE_VIOLATION = '23505';

export default {
  DbException
};
