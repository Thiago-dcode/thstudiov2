import BaseBuilder from '..';
import { ColumnAttributesWithAfter, TableName ,ColumnAttributesWithForeignKey, ColumnDefinition} from '@repo/common-lib/types/database';
import { getClientConfig } from '../../client';
import { ColumnBuilder } from '../columnBuilder';
import { AlterBuilderException, AlterBuilderNoActionsException } from './exceptions';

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
  public  async columnExist(columnName: string) {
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
    foreignColumnName: string,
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

  public addColumn(columnName: string, columnDefinition: ColumnDefinition,options?: ColumnAttributesWithAfter) {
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

  private throwIfNotPostgres(action: string) {
    if (getClientConfig() !== 'postgres') {
      throw new AlterBuilderException(`${action} is only supported in Postgres`);
    }
  }
}

export default AlterBuilder;
