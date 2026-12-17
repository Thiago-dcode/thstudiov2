import { createHash } from 'node:crypto';
import BaseBuilder from '..';
import { ColumnAttributesWithAfter, TableName, ColumnAttributesWithForeignKey, ColumnDefinition } from '@repo/common-lib/types/database';
import { getClientConfig } from '../../client';
import { ColumnBuilder } from '../columnBuilder';
import { AlterBuilderException, AlterBuilderNoActionsException } from './exceptions';

/** Postgres silently truncates identifiers longer than this */
const MAX_IDENTIFIER_LENGTH = 63;

/**
 * Chainable `ALTER TABLE` builder. Action methods only queue SQL fragments; `run()` sends
 * them as a single `ALTER TABLE <table> a1, a2, ...;` statement.
 *
 * ```ts
 * await Alter.table('users')
 *   .addColumnIfNotExists('deleted_at', 'TIMESTAMP', { nullable: true })
 *   .dropColumnIfExists('legacy_flag')
 *   .run();
 * ```
 *
 * Nothing happens until `run()`: the builder is not thenable, so `await Alter.table(t).addColumn(...)`
 * without `.run()` is a silent no-op. `columnExist()` is the exception, it queries immediately.
 */
class AlterBuilder extends BaseBuilder {
  /** SQL fragments queued by the action methods, in call order */
  private actions: string[] = [];

  public static table(tableName: TableName) {
    this.throwIfTableNotExists(tableName);
    return new AlterBuilder(tableName);
  }
  public async columnExist(columnName: string) {
    const result = await this.getDb().query(`SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name = '${this.tableName}' AND column_name = '${columnName}')`);
    return result?.rows[0]?.exists;
  }
  /**
   * Add a column with a foreign key to the table
   * @param column - The column to add
   * @param foreignTableName - The referenced table
   * @param foreignColumnName - The referenced column
   * @param options - The options for the column
   */
  public foreignKeyAdd(
    column: string,
    foreignTableName: TableName,
    foreignColumnName: string = 'id',
    options?: ColumnAttributesWithForeignKey,
  ) {
    return this.push(
      `ADD COLUMN ${ColumnBuilder.foreignKey(column, foreignTableName, foreignColumnName, options)}`,
    );
  }

  public dropForeignKey(constraintName: string) {
    const name = ColumnBuilder.validateString(constraintName);
    // PostgreSQL, SQL Server, etc. drop it as a plain constraint
    return this.push(
      getClientConfig() === 'mysql' ? `DROP FOREIGN KEY ${name}` : `DROP CONSTRAINT ${name}`,
    );
  }

  public dropConstraint(constraintName: string) {
    return this.push(`DROP CONSTRAINT ${ColumnBuilder.validateString(constraintName)}`);
  }
  public dropConstraintIfExists(constraintName: string) {
    return this.push(`DROP CONSTRAINT IF EXISTS ${ColumnBuilder.validateString(constraintName)}`);
  }

  public addColumn(columnName: string, columnDefinition: ColumnDefinition, options?: ColumnAttributesWithAfter) {
    return this.push(
      `ADD COLUMN ${ColumnBuilder.validateString(columnName)} ${this.requireText(columnDefinition, 'Column definition')}${options ? ' ' + ColumnBuilder.buildOptions(options) : ''}`,
    );
  }
  public addColumnIfNotExists(
    columnName: string,
    columnDefinition: ColumnDefinition,
    options?: ColumnAttributesWithAfter,
  ) {
    return this.push(
      `ADD COLUMN IF NOT EXISTS ${ColumnBuilder.validateString(columnName)} ${this.requireText(columnDefinition, 'Column definition')}${options ? ' ' + ColumnBuilder.buildOptions(options) : ''}`,
    );
  }

  public dropColumn(columnName: string) {
    return this.push(`DROP COLUMN ${ColumnBuilder.validateString(columnName)}`);
  }
  public dropColumnIfExists(columnName: string) {
    return this.push(`DROP COLUMN IF EXISTS ${ColumnBuilder.validateString(columnName)}`);
  }

  /** Postgres only: `ALTER COLUMN c TYPE type[ USING expr]` */
  public alterColumnType(columnName: string, type: ColumnDefinition, options?: { using?: string }) {
    this.throwIfNotPostgres('alterColumnType');
    const using = options?.using !== undefined ? ` USING ${this.requireText(options.using, 'USING expression')}` : '';
    return this.push(
      `ALTER COLUMN ${ColumnBuilder.validateString(columnName)} TYPE ${this.requireText(type, 'Column type')}${using}`,
    );
  }
  /** Postgres only */
  public setNotNull(columnName: string) {
    this.throwIfNotPostgres('setNotNull');
    return this.push(`ALTER COLUMN ${ColumnBuilder.validateString(columnName)} SET NOT NULL`);
  }
  /** Postgres only */
  public dropNotNull(columnName: string) {
    this.throwIfNotPostgres('dropNotNull');
    return this.push(`ALTER COLUMN ${ColumnBuilder.validateString(columnName)} DROP NOT NULL`);
  }

  public addCheckConstraint(constraintName: string, expression: string) {
    return this.push(
      `ADD CONSTRAINT ${ColumnBuilder.validateString(constraintName)} CHECK (${this.requireText(expression, 'CHECK expression')})`,
    );
  }

  /**
   * The index name `createIndex` generates: `idx_<table>_<cols>` (`uq_` when unique). Postgres
   * truncates identifiers past 63 bytes silently, which could make two long names collide, so a
   * longer name is cut and suffixed with a short hash of the full name.
   */
  public indexName(columns: string | string[], unique: boolean = false) {
    const cols = this.identifiers(columns, 'Index column');
    const full = `${unique ? 'uq' : 'idx'}_${this.tableName}_${cols.join('_')}`;
    if (full.length <= MAX_IDENTIFIER_LENGTH) return full;
    const hash = createHash('sha1').update(full).digest('hex').slice(0, 8);
    return `${full.slice(0, MAX_IDENTIFIER_LENGTH - hash.length - 1)}_${hash}`;
  }

  /**
   * `CREATE [UNIQUE] INDEX [IF NOT EXISTS] name ON table (cols) [WHERE ...]`. Runs immediately
   * (like `columnExist`): Postgres cannot create an index inside `ALTER TABLE`, so it is never
   * queued for `run()`, and the queued actions are left untouched.
   *
   * Throws if actions are still queued: they would never run, so `run()` them first.
   *
   * The name is generated by `indexName()` unless `options.name` is given (max 63 chars). `where` makes it a
   * partial index (Postgres only). `ifNotExists` defaults to true (ignored on MySQL, which has no
   * such clause).
   */
  public async createIndex(
    columns: string | string[],
    options: { name?: string; unique?: boolean; where?: string; ifNotExists?: boolean } = {},
  ) {
    this.throwIfActionsQueued('createIndex');
    const cols = this.identifiers(columns, 'Index column');
    const name = options.name !== undefined ? this.customIndexName(options.name) : this.indexName(cols, options.unique);
    if (options.where !== undefined) this.throwIfNotPostgres('createIndex with where');
    const where = options.where !== undefined ? ` WHERE ${this.requireText(options.where, 'WHERE expression')}` : '';
    const ifNotExists = options.ifNotExists !== false && getClientConfig() !== 'mysql' ? 'IF NOT EXISTS ' : '';
    return await this.getDb().query(
      `CREATE ${options.unique ? 'UNIQUE ' : ''}INDEX ${ifNotExists}${name} ON ${this.tableName} (${cols.join(', ')})${where}`,
    );
  }

  /**
   * Drop an index immediately. A string is the exact index name (NOT a column, unlike
   * `createIndex`); an array is the column list, and the name is regenerated like `createIndex`
   * does (pass `unique` if it was created unique). On Postgres index names are schema-wide, so the
   * table is not part of the lookup; MySQL scopes the name to the table.
   * Throws if actions are still queued, like `createIndex`.
   */
  public async dropIndex(nameOrColumns: string | string[], options: { unique?: boolean } = {}) {
    this.throwIfActionsQueued('dropIndex');
    const name = Array.isArray(nameOrColumns)
      ? this.indexName(nameOrColumns, options.unique)
      : this.customIndexName(nameOrColumns);
    return await this.getDb().query(
      getClientConfig() === 'mysql' ? `DROP INDEX ${name} ON ${this.tableName}` : `DROP INDEX IF EXISTS ${name}`,
    );
  }

  /**
   * `ALTER TABLE table RENAME COLUMN from TO to;`. Runs immediately (like `createIndex`/`dropIndex`):
   * Postgres cannot combine `RENAME COLUMN` with other `ALTER TABLE` actions in one statement, so it
   * throws if actions are still queued (`run()` them first).
   *
   * Safe and idempotent: checks `columnExist(from)` and `!columnExist(to)` before renaming, returning
   * `true` when the rename ran and `false` when skipped (already renamed or source missing).
   */
  public async renameCol(from: string, to: string): Promise<boolean> {
    this.throwIfActionsQueued('renameCol');
    const [fromCol] = this.identifiers(from, 'Source column');
    const [toCol] = this.identifiers(to, 'Target column');
    if (fromCol === toCol) {
      throw new AlterBuilderException(`Cannot rename column "${fromCol}" to itself`);
    }
    if ((await this.columnExist(fromCol)) && !(await this.columnExist(toCol))) {
      const sql = `ALTER TABLE ${this.tableName} RENAME COLUMN ${fromCol} TO ${toCol};`;
      this.query = sql;
      await this.getDb().query(sql);
      return true;
    }
    return false;
  }

  /**
   * The statement `run()` would send. No DB call, and the queue is kept.
   * @throws {AlterBuilderNoActionsException} When no action was chained
   */
  public toSQL() {
    if (this.actions.length === 0) {
      throw new AlterBuilderNoActionsException(this.tableName);
    }
    return `ALTER TABLE ${this.tableName} ${this.actions.join(', ')};`;
  }

  /**
   * Send every queued action as one ALTER TABLE. The queue is cleared before the query is
   * awaited, so the builder is reusable whether the query resolves or rejects.
   */
  public async run() {
    const sql = this.toSQL();
    this.reset();
    this.query = sql;
    return await this.getDb().query(sql);
  }

  protected reset() {
    this.actions = [];
    this.query = '';
  }

  private push(fragment: string) {
    this.actions.push(fragment);
    return this;
  }

  private requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || !value.trim()) {
      throw new AlterBuilderException(`${label} must be a non-empty string`);
    }
    return value;
  }

  /** Plain SQL identifiers only: these are interpolated into DDL. */
  private identifiers(value: string | string[], label: string): string[] {
    const list = Array.isArray(value) ? value : [value];
    if (list.length === 0) throw new AlterBuilderException(`${label} list must not be empty`);
    return list.map((v) => {
      if (typeof v !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) {
        throw new AlterBuilderException(`${label} must be a plain identifier, got ${JSON.stringify(v)}`);
      }
      return v;
    });
  }

  private customIndexName(name: string) {
    const [ident] = this.identifiers(name, 'Index name') as [string];
    if (ident.length > MAX_IDENTIFIER_LENGTH) {
      throw new AlterBuilderException(`Index name "${ident}" is longer than ${MAX_IDENTIFIER_LENGTH} characters`);
    }
    return ident;
  }

  private throwIfActionsQueued(method: string) {
    if (this.actions.length > 0) {
      throw new AlterBuilderException(`${method} runs immediately: call run() on the queued actions first`);
    }
  }

  private throwIfNotPostgres(action: string) {
    if (getClientConfig() !== 'postgres') {
      throw new AlterBuilderException(`${action} is only supported in Postgres`);
    }
  }
}

export default AlterBuilder;
