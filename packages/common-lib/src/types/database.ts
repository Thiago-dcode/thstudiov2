import { SQL_CLAUSES, SQL_FUNCTIONS, SQL_ORDER_DIRECTIONS } from '../constants/database';
import { AvailableEnums, EnumType ,TABLES_ENUM} from '../constants/enums';

export type DatabaseClient = 'postgres' | 'mysql' | 'sqlite' | 'mongodb';
export type DatabaseSettings = {
  allowUpdateWithoutWhere: boolean;
  allowDeleteWithoutWhere: boolean;
  allowTruncate: boolean;
  allowDrop: boolean;
  migrationsDirectory: string;
  seedDirectory: string;
};
export type DatabaseConfig = {
  /** Ignored: the database package only talks to Postgres. Still accepted so callers need no change. */
  client?: DatabaseClient;
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
  settings?: Partial<DatabaseSettings>;
};
export type FullDatabaseConfig = DatabaseConfig & {
  settings: Required<DatabaseSettings>;
};
export type SqlValue =
  | string
  | number
  | null
  | Date
  | boolean
  | undefined
  | EnumType<AvailableEnums>;
export type SqlClause =
  (typeof SQL_CLAUSES)[keyof typeof SQL_CLAUSES];

export type SqlOrderDirection = (typeof SQL_ORDER_DIRECTIONS)[number];


export type SqlOperation =
  | 'where'
  | 'join'
  | 'select'
  | 'limit'
  | 'orderBy'
  | 'groupBy'
  | 'having'
  | 'offset'
  | 'distinct';
export type SqlClauseWithoutIn = Exclude<SqlClause, 'IN' | 'NOT IN'>;
export type WhereType = 'where' | 'orWhere';

// Base interface
export type BaseWhere = {
  column: string;
  position: number;
  startWhereGroup?:boolean,
  endWhereGroup?:boolean
};

// Regular WHERE condition
export type WhereCondition = BaseWhere & {
  type: WhereType;
  operator: SqlClauseWithoutIn;
  value: SqlValue;

};

// WHERE IN condition
export type WhereInCondition = BaseWhere & {
  type: WhereType;
  operator: 'IN' | 'NOT IN';
  values: SqlValue[];
};

// Union type
export type Where = WhereCondition | WhereInCondition;

export type JoinType = 'INNER' | 'LEFT' | 'RIGHT' | 'FULL';
export type Join = {
  type: JoinType;
  localColumn: string;
  foreignTable: TableName;
  foreignColumn: string;
  /** Appended to the ON clause (e.g. `AND foreignTable.col = 'value'`). Caller must supply safe SQL. */
  onSuffix?: string;
};
export type SqlTypes =
  | 'INTEGER'
  | 'REAL'
  | 'DOUBLE PRECISION'
  | 'DECIMAL'
  | `DECIMAL(${number},${number})`
  | 'BIGINT'
  | 'BOOLEAN'
  | 'VARCHAR'
  | 'TEXT'
  | 'TIMESTAMP'
  | 'DATE'
  | 'TIME'
  | `${AvailableEnums}`;
export type TableName = (typeof TABLES_ENUM)[keyof typeof TABLES_ENUM];

export type SqlFunction = (typeof SQL_FUNCTIONS)[number];
export type SqlFunctionTimestamp =
  | Extract<
      SqlFunction,
      'NOW()' | 'CURRENT_TIMESTAMP' | 'CURRENT_DATE' | 'CURRENT_TIME'
    >
  | (string & {});


  export type OnAction = 'SET NULL' | 'CASCADE' | 'RESTRICT' | 'NO ACTION';

export type ColumnAttributes<
  T =  number | boolean | SqlFunction | EnumType<any>,
> = {
  nullable?: boolean;
  unique?: boolean;
  primaryKey?: boolean;
  default?: T | null;
};
export type ColumnAttributesOrAutoIncrement =
  | ColumnAttributes
  | {
      autoIncrement?: boolean;
      primaryKey?: boolean;
    };

export type ColumnAttributesWithType = ColumnAttributes & {
  type?: SqlTypes;
};
export type ColumnAttributesWithForeignKey = Exclude<
  ColumnAttributesWithType,
  'primaryKey'
> & {
  constraintName?: string;
  onDelete?: OnAction;
  onUpdate?: OnAction;
};

export type ColumnAttributesWithAfter = Exclude<ColumnAttributesWithType, 'primaryKey'> & {
  after?: string;
};

// Column Definition Types
export type ColumnDefinition = 
  // Basic SQL Types
  | 'INTEGER'
  | 'REAL'
  | 'DOUBLE PRECISION'
  | 'DECIMAL'
  | 'BIGINT'
  | 'BOOLEAN'
  | 'TEXT'
  | 'TIMESTAMP'
  | 'DATE'
  | 'TIME'
  // VARCHAR with length
  | `VARCHAR(${number})`
  // DECIMAL with precision
  | `DECIMAL(${number},${number})`
  // Auto-increment types
  | 'SERIAL'
  // Enum types
  | `${AvailableEnums}`
  | (string & {});


  export type  TableColumn<K extends readonly TableName[] ,T extends {[key:string]: any}> = `${K[number]}.${keyof T & string}` | `${K[number]}.${keyof T & string} as ${keyof T & string}`;

/**
 * Renames every key of `T` with a prefix: the row type of a table joined with `col AS prefix_col`.
 * Derive the aliased half of a join row from the table's own schema so the alias and its type
 * cannot drift apart (`PrefixKeys<Pick<TranslationSchema, 'id' | 'review'>, 't_'>`).
 */
export type PrefixKeys<T, P extends string> = {
  [K in keyof T & string as `${P}${K}`]: T[K];
};