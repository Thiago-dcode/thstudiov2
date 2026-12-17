import {
  DatabaseClient,
  DatabaseConfig,
  FullDatabaseConfig,
  TableName,
} from '@repo/common-lib/types/database';
import { DEFAULT_DATABASE_SETTINGS } from '@repo/common-lib/constants/database';
import AlterBuilder from '../builder/alterBuilder';
import {
  AlterBuilderException,
  AlterBuilderNoActionsException,
} from '../builder/alterBuilder/exceptions';
import { ColumnBuilder } from '../builder/columnBuilder';
import { DbException, DbWrongTableException } from '../exceptions';
import { Alter } from '../facades';
import { ColumnAttributesWithForeignKey } from '@repo/common-lib/types/database';

vi.mock('../client', () => {
  const Client = (config: FullDatabaseConfig) => {
    return {
      _config: config,
      connect: vi.fn().mockResolvedValue(undefined),
      query: vi.fn().mockResolvedValue([]),
      set config(config: FullDatabaseConfig) {
        this._config = config;
      },
      get config() {
        return this._config;
      },
    };
  };
  let mockClient: any = null;
  let currentClientType: DatabaseClient | null = null;

  return {
    __esModule: true,
    initClient: vi.fn(async (config: DatabaseConfig) => {
      config.settings = {
        ...DEFAULT_DATABASE_SETTINGS,
        ...config?.settings,
      };
      const fullConfig: FullDatabaseConfig = {
        ...config,
        settings: {
          ...DEFAULT_DATABASE_SETTINGS,
          ...config?.settings,
        },
      };
      if (mockClient && mockClient.config.client === config.client) {
        mockClient.config = fullConfig;
        return mockClient;
      }
      switch (config.client) {
        case 'postgres':
          mockClient = Client(fullConfig);
          currentClientType = 'postgres';
          break;
        case 'mysql':
          mockClient = Client(fullConfig);
          currentClientType = 'mysql';
          break;
      }
      return mockClient;
    }),
    getClient: vi.fn(() => {
      return mockClient;
    }),
    getClientConfig: vi.fn(() => {
      return currentClientType;
    }),
    connect: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue([]),
    killClient: vi.fn(async () => {
      mockClient = null;
      currentClientType = null;
    }),
  };
});

describe('AlterBuilder', () => {
  let mockClient: any;
  let testConfig: DatabaseConfig;
  const TABLE_NAME = 'users';

  /** Switch the mocked client to MySQL. Returns the new client (initClient builds a fresh one). */
  const useMysql = async () => {
    const { initClient, getClient } = (await import('../client'));
    await initClient({ ...testConfig, client: 'mysql', port: 3306 });
    mockClient = getClient();
    return mockClient;
  };

  beforeEach(async () => {
    // Setup test configuration
    testConfig = {
      host: 'localhost',
      port: 5432,
      username: 'testuser',
      password: 'testpass',
      database: 'testdb',
      client: 'postgres',
    };

    // Get the mocked client
    const { initClient, getClient } = (await import('../client'));
    await initClient(testConfig);
    mockClient = getClient();
  });

  afterEach(async () => {
    vi.clearAllMocks();
    // Clean up after each test
    const { killClient } = (await import('../client'));
    await killClient();
  });

  // ==========================================================================
  // Ported from the pre-chaining suite (every case kept, now via .run())
  // ==========================================================================

  describe('Static Methods', () => {
    it('should create instance using static table method', () => {
      // Act
      const alterBuilder = AlterBuilder.table(TABLE_NAME);

      // Assert
      expect(alterBuilder).toBeInstanceOf(AlterBuilder);
      expect(alterBuilder['tableName']).toBe(TABLE_NAME);
    });

    it('should create multiple instances with different table names', () => {
      // Act
      const builder1 = AlterBuilder.table('users');
      const builder2 = AlterBuilder.table('collection_translations');

      // Assert
      expect(builder1['tableName']).toBe('users');
      expect(builder2['tableName']).toBe('collection_translations');
      expect(builder1).not.toBe(builder2);
    });

    it('AC-1: the Alter facade returns an AlterBuilder', () => {
      const builder = Alter.table('users');
      expect(builder).toBeInstanceOf(AlterBuilder);
    });

    it('AC-1: two builders on the same table do not share a queue', () => {
      const a = Alter.table('users').addColumn('a', 'INTEGER');
      const b = Alter.table('users').addColumn('b', 'INTEGER');
      expect(a.toSQL()).toBe('ALTER TABLE users ADD COLUMN a INTEGER;');
      expect(b.toSQL()).toBe('ALTER TABLE users ADD COLUMN b INTEGER;');
    });
  });

  describe('Constructor and Initialization', () => {
    it('should initialize with a valid client and call connect', () => {
      // Act & Assert
      expect(() => new AlterBuilder(TABLE_NAME)).not.toThrow();
      expect(mockClient.connect).toHaveBeenCalledTimes(0);
    });

    it('should initialize with empty query string', () => {
      // Act
      const alterBuilder = new AlterBuilder(TABLE_NAME);

      // Assert
      expect(alterBuilder['query']).toBe('');
      expect(alterBuilder.getQuery()).toBe('');
    });

    it('should set tableName correctly', () => {
      // Act
      const alterBuilder = new AlterBuilder(TABLE_NAME);

      // Assert
      expect(alterBuilder['tableName']).toBe(TABLE_NAME);
    });
  });

  describe('foreignKeyAdd Method', () => {
    let alterBuilder: AlterBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      alterBuilder = new AlterBuilder(TABLE_NAME);
    });

    it('should add foreign key with basic parameters', async () => {
      // Arrange
      const column = 'user_id';
      const foreignTableName = 'users' as any;
      const foreignColumnName = 'id';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder
        .foreignKeyAdd(column, foreignTableName, foreignColumnName)
        .run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey(column, foreignTableName, foreignColumnName)};`,
      );
      // Hand-written too, so a ColumnBuilder drift shows up here
      expect(alterBuilder.getQuery()).toBe(
        'ALTER TABLE users ADD COLUMN user_id INTEGER REFERENCES users (id) NOT NULL;',
      );
      expect(mockClient.query).toHaveBeenCalledTimes(1);
      expect(mockClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('should add foreign key with options', async () => {
      // Arrange
      const column = 'role_id';
      const foreignTableName = 'roles' as any;
      const foreignColumnName = 'id';
      const options: ColumnAttributesWithForeignKey = {
        onDelete: 'CASCADE',
        onUpdate: 'SET NULL',
      };
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder
        .foreignKeyAdd(column, foreignTableName, foreignColumnName, options)
        .run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey(column, foreignTableName, foreignColumnName, options)};`,
      );
      expect(alterBuilder.getQuery()).toBe(
        'ALTER TABLE users ADD COLUMN role_id INTEGER REFERENCES roles (id) ON DELETE CASCADE ON UPDATE SET NULL NULL;',
      );
      expect(mockClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('should handle database query errors', async () => {
      // Arrange
      const column = 'user_id';
      const foreignTableName = 'users' as any;
      const foreignColumnName = 'id';
      const error = new Error('Foreign key constraint failed');
      mockClient.query.mockRejectedValue(error);

      // Act & Assert
      await expect(
        alterBuilder.foreignKeyAdd(column, foreignTableName, foreignColumnName).run(),
      ).rejects.toThrow('Foreign key constraint failed');
    });

    it('should work with different table names', async () => {
      // Arrange
      const tableNames: TableName[] = ['users', 'plans', 'admin_users_roles'];
      const column = 'ref_id';
      const foreignTableName: TableName = 'client_media';
      const foreignColumnName = 'id';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      for (const tableName of tableNames) {
        // Act
        const builder = AlterBuilder.table(tableName);
        await builder.foreignKeyAdd(column, foreignTableName, foreignColumnName).run();

        // Assert
        expect(builder['tableName']).toBe(tableName);
        expect(builder.getQuery()).toBe(
          `ALTER TABLE ${tableName} ADD COLUMN ${ColumnBuilder.foreignKey(column, foreignTableName, foreignColumnName)};`,
        );
      }
      expect(mockClient.query).toHaveBeenCalledTimes(tableNames.length);
    });

    it('should handle multiple foreign key additions on same instance', async () => {
      // Arrange
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act: two separate runs on one instance, each emits only its own action
      await alterBuilder.foreignKeyAdd('user_id', 'users', 'id').run();
      const firstQuery = alterBuilder.getQuery();
      await alterBuilder.foreignKeyAdd('role_id', 'admin_users_roles', 'id').run();
      const secondQuery = alterBuilder.getQuery();

      // Assert
      expect(firstQuery).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey('user_id', 'users', 'id')};`,
      );
      expect(secondQuery).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey('role_id', 'admin_users_roles', 'id')};`,
      );
      expect(mockClient.query.mock.calls).toEqual([[firstQuery], [secondQuery]]);
    });

    it('AC-8: chaining two foreign keys emits one statement with both, in call order', async () => {
      await alterBuilder
        .foreignKeyAdd('user_id', 'users', 'id')
        .foreignKeyAdd('role_id', 'admin_users_roles', 'id')
        .run();

      expect(mockClient.query).toHaveBeenCalledTimes(1);
      expect(mockClient.query).toHaveBeenCalledWith(
        'ALTER TABLE users ADD COLUMN user_id INTEGER REFERENCES users (id) NOT NULL, ADD COLUMN role_id INTEGER REFERENCES admin_users_roles (id) NOT NULL;',
      );
    });

    it('AC-8: foreign key text has no newline (uniform ADD COLUMN form)', () => {
      const sql = alterBuilder.foreignKeyAdd('user_id', 'users', 'id').toSQL();
      expect(sql).not.toContain('\n');
      expect(sql).toMatch(/^ALTER TABLE users ADD COLUMN user_id /);
    });
  });

  describe('Reset Method', () => {
    let alterBuilder: AlterBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      alterBuilder = new AlterBuilder(TABLE_NAME);
    });

    it('should reset query to empty string', () => {
      // Arrange
      alterBuilder['query'] = 'ALTER TABLE test ADD CONSTRAINT fk_test;';

      // Act
      alterBuilder['reset']();

      // Assert
      expect(alterBuilder['query']).toBe('');
    });

    it('should handle reset when already empty', () => {
      // Arrange
      alterBuilder['query'] = '';

      // Act
      alterBuilder['reset']();

      // Assert
      expect(alterBuilder['query']).toBe('');
    });

    it('AC-4: reset also clears the queued actions', () => {
      alterBuilder.addColumn('a', 'INTEGER').dropColumn('b');

      alterBuilder['reset']();

      expect(() => alterBuilder.toSQL()).toThrow(AlterBuilderNoActionsException);
    });
  });

  describe('Integration Tests', () => {
    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
    });

    it('should work with different database clients', async () => {
      // Test PostgreSQL
      const postgresBuilder = new AlterBuilder(TABLE_NAME);
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      await postgresBuilder.foreignKeyAdd('user_id', 'users' as any, 'id').run();
      expect(postgresBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey('user_id', 'users', 'id')};`,
      );
      expect(mockClient.query).toHaveBeenCalledWith(postgresBuilder.getQuery());

      // Test MySQL
      const mysqlClient = await useMysql();
      const mysqlBuilder = new AlterBuilder(TABLE_NAME);
      await mysqlBuilder.foreignKeyAdd('user_id', 'users' as any, 'id').run();
      expect(mysqlBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey('user_id', 'users', 'id')};`,
      );
      // The statement goes through whichever client is current at run()
      expect(mysqlClient.query).toHaveBeenCalledWith(mysqlBuilder.getQuery());
    });

    it('should work with static table method and instance methods', async () => {
      // Arrange
      const column = 'user_id';
      const foreignTableName = 'users' as any;
      const foreignColumnName = 'id';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const builder = AlterBuilder.table(TABLE_NAME);
      const result = await builder
        .foreignKeyAdd(column, foreignTableName, foreignColumnName)
        .run();

      // Assert
      expect(builder['tableName']).toBe(TABLE_NAME);
      expect(builder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey(column, foreignTableName, foreignColumnName)};`,
      );
      expect(mockClient.query).toHaveBeenCalledWith(builder.getQuery());
      expect(result).toBeDefined();
    });
  });

  describe('dropForeignKey Method', () => {
    let alterBuilder: AlterBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      alterBuilder = new AlterBuilder(TABLE_NAME);
    });

    it('AC-9: should drop foreign key with MySQL syntax', async () => {
      // Arrange
      const constraintName = 'fk_user_id';
      const mysqlClient = await useMysql();
      mysqlClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder.dropForeignKey(constraintName).run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} DROP FOREIGN KEY ${constraintName};`,
      );
      expect(mysqlClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('should drop foreign key with PostgreSQL syntax', async () => {
      // Arrange
      const constraintName = 'fk_user_id';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder.dropForeignKey(constraintName).run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} DROP CONSTRAINT ${constraintName};`,
      );
      expect(mockClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('should handle database query errors', async () => {
      // Arrange
      const constraintName = 'fk_user_id';
      const error = new Error('Constraint does not exist');
      mockClient.query.mockRejectedValue(error);

      // Act & Assert
      await expect(alterBuilder.dropForeignKey(constraintName).run()).rejects.toThrow(
        'Constraint does not exist',
      );
    });

    it('AC-9: the client branch is decided at chain time, not at run()', async () => {
      // Queued while postgres was current
      alterBuilder.dropForeignKey('fk_pg');
      await useMysql();
      alterBuilder.dropForeignKey('fk_my');

      expect(alterBuilder.toSQL()).toBe(
        'ALTER TABLE users DROP CONSTRAINT fk_pg, DROP FOREIGN KEY fk_my;',
      );
    });
  });

  describe('dropConstraint Method', () => {
    let alterBuilder: AlterBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      alterBuilder = new AlterBuilder(TABLE_NAME);
    });

    it('should drop constraint with universal syntax', async () => {
      // Arrange
      const constraintName = 'fk_user_id';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder.dropConstraint(constraintName).run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} DROP CONSTRAINT ${constraintName};`,
      );
      expect(mockClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('should work with different constraint names', async () => {
      // Arrange
      const constraintNames = ['fk_user_id', 'fk_role_id', 'unique_email'];
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      for (const constraintName of constraintNames) {
        // Act
        const builder = AlterBuilder.table(TABLE_NAME);
        await builder.dropConstraint(constraintName).run();

        // Assert
        expect(builder.getQuery()).toBe(
          `ALTER TABLE ${TABLE_NAME} DROP CONSTRAINT ${constraintName};`,
        );
      }
    });

    it('AC-9: dropConstraint stays DROP CONSTRAINT on MySQL', async () => {
      await useMysql();
      expect(alterBuilder.dropConstraint('chk_x').dropConstraintIfExists('chk_y').toSQL()).toBe(
        'ALTER TABLE users DROP CONSTRAINT chk_x, DROP CONSTRAINT IF EXISTS chk_y;',
      );
    });
  });

  describe('addColumn Method', () => {
    let alterBuilder: AlterBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      alterBuilder = new AlterBuilder(TABLE_NAME);
    });

    it('should add column with basic definition', async () => {
      // Arrange
      const columnName = 'new_column';
      const columnDefinition = 'VARCHAR(255) NOT NULL';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder.addColumn(columnName, columnDefinition as any).run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${columnName} ${columnDefinition};`,
      );
      expect(mockClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('should handle different column types', async () => {
      // Arrange
      const columns = [
        { name: 'email', definition: 'VARCHAR(255) UNIQUE' },
        { name: 'age', definition: 'INTEGER' },
        { name: 'is_active', definition: 'BOOLEAN DEFAULT true' },
      ];
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      for (const { name, definition } of columns) {
        // Act
        const builder = AlterBuilder.table(TABLE_NAME);
        await builder.addColumn(name, definition as any).run();

        // Assert
        expect(builder.getQuery()).toBe(
          `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${name} ${definition};`,
        );
      }
    });

    it('AC-9: should add column with options (PostgreSQL - no AFTER)', async () => {
      // Arrange
      const columnName = 'email';
      const columnDefinition = 'VARCHAR(255)';
      const options = {
        nullable: false,
        unique: true,
        default: 'test@example.com',
        after: 'id',
      };
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder
        .addColumn(columnName, columnDefinition, options)
        .run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${columnName} ${columnDefinition} NOT NULL DEFAULT 'test@example.com' UNIQUE;`,
      );
      expect(mockClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('AC-9: should add column with options (MySQL - includes AFTER)', async () => {
      // Arrange
      const columnName = 'email';
      const columnDefinition = 'VARCHAR(255)';
      const options = {
        nullable: false,
        unique: true,
        default: 'test@example.com',
        after: 'id',
      };
      const mysqlClient = await useMysql();
      mysqlClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder
        .addColumn(columnName, columnDefinition, options)
        .run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${columnName} ${columnDefinition} NOT NULL DEFAULT 'test@example.com' UNIQUE AFTER id;`,
      );
      expect(mysqlClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('AC-9: addColumnIfNotExists honours AFTER on MySQL and drops it on Postgres', async () => {
      expect(
        alterBuilder.addColumnIfNotExists('a', 'INTEGER', { nullable: true, after: 'id' }).toSQL(),
      ).toBe('ALTER TABLE users ADD COLUMN IF NOT EXISTS a INTEGER NULL;');

      await useMysql();
      const mysqlBuilder = new AlterBuilder(TABLE_NAME);
      expect(
        mysqlBuilder.addColumnIfNotExists('a', 'INTEGER', { nullable: true, after: 'id' }).toSQL(),
      ).toBe('ALTER TABLE users ADD COLUMN IF NOT EXISTS a INTEGER NULL AFTER id;');
    });
  });

  describe('dropColumn Method', () => {
    let alterBuilder: AlterBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      alterBuilder = new AlterBuilder(TABLE_NAME);
    });

    it('should drop column', async () => {
      // Arrange
      const columnName = 'old_column';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      const result = await alterBuilder.dropColumn(columnName).run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} DROP COLUMN ${columnName};`,
      );
      expect(mockClient.query).toHaveBeenCalledWith(alterBuilder.getQuery());
      expect(result).toEqual([{ result: 'success' }]);
    });

    it('should work with different column names', async () => {
      // Arrange
      const columnNames = ['email', 'phone', 'address'];
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      for (const columnName of columnNames) {
        // Act
        const builder = AlterBuilder.table(TABLE_NAME);
        await builder.dropColumn(columnName).run();

        // Assert
        expect(builder.getQuery()).toBe(
          `ALTER TABLE ${TABLE_NAME} DROP COLUMN ${columnName};`,
        );
      }
    });

    it('AC-8: dropping several columns emits one statement', async () => {
      await alterBuilder.dropColumn('email').dropColumn('phone').dropColumn('address').run();
      expect(mockClient.query.mock.calls).toEqual([
        ['ALTER TABLE users DROP COLUMN email, DROP COLUMN phone, DROP COLUMN address;'],
      ]);
    });
  });

  describe('Edge Cases and Error Handling', () => {
    let alterBuilder: AlterBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      alterBuilder = new AlterBuilder(TABLE_NAME);
    });

    it('should handle special characters in column names', async () => {
      // Arrange
      const column = 'user_profile_id';
      const foreignTableName = 'user_profiles' as any;
      const foreignColumnName = 'profile_id';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      await alterBuilder.foreignKeyAdd(column, foreignTableName, foreignColumnName).run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey(column, foreignTableName, foreignColumnName)};`,
      );
    });

    it('should handle very long column and table names', async () => {
      // Arrange
      const column = 'very_long_column_name_that_exceeds_normal_length';
      const foreignTableName = 'very_long_table_name_that_exceeds_normal_length' as any;
      const foreignColumnName = 'very_long_foreign_column_name';
      mockClient.query.mockResolvedValue([{ result: 'success' }]);

      // Act
      await alterBuilder.foreignKeyAdd(column, foreignTableName, foreignColumnName).run();

      // Assert
      expect(alterBuilder.getQuery()).toBe(
        `ALTER TABLE ${TABLE_NAME} ADD COLUMN ${ColumnBuilder.foreignKey(column, foreignTableName, foreignColumnName)};`,
      );
    });

    it('should handle database connection errors', async () => {
      // Arrange
      const column = 'user_id';
      const foreignTableName = 'users' as any;
      const foreignColumnName = 'id';
      const error = new Error('Connection lost');
      mockClient.query.mockRejectedValue(error);

      // Act & Assert
      await expect(
        alterBuilder.foreignKeyAdd(column, foreignTableName, foreignColumnName).run(),
      ).rejects.toThrow('Connection lost');
    });
  });

  // ==========================================================================
  // New contract (AC-1 .. AC-12)
  // ==========================================================================

  describe('AC-1: chaining', () => {
    it('AC-1: every action method returns the same instance', () => {
      const b = Alter.table('users');
      expect(b.addColumn('a', 'INTEGER')).toBe(b);
      expect(b.addColumnIfNotExists('b', 'INTEGER')).toBe(b);
      expect(b.foreignKeyAdd('c', 'plans', 'id')).toBe(b);
      expect(b.dropColumn('d')).toBe(b);
      expect(b.dropColumnIfExists('e')).toBe(b);
      expect(b.dropForeignKey('f')).toBe(b);
      expect(b.dropConstraint('g')).toBe(b);
      expect(b.dropConstraintIfExists('h')).toBe(b);
      expect(b.alterColumnType('i', 'VARCHAR(10)')).toBe(b);
      expect(b.setNotNull('j')).toBe(b);
      expect(b.dropNotNull('k')).toBe(b);
      expect(b.addCheckConstraint('l', 'x > 0')).toBe(b);
    });

    it('AC-1: action methods make no DB call and do not touch the client', async () => {
      const { getClient } = (await import('../client'));
      vi.mocked(getClient).mockClear();

      Alter.table('users')
        .addColumn('a', 'INTEGER', { nullable: true })
        .addColumnIfNotExists('b', 'INTEGER')
        .foreignKeyAdd('c', 'plans', 'id', { onDelete: 'CASCADE' })
        .dropColumn('d')
        .dropColumnIfExists('e')
        .dropForeignKey('f')
        .dropConstraint('g')
        .dropConstraintIfExists('h')
        .alterColumnType('i', 'VARCHAR(10)', { using: 'i::varchar' })
        .setNotNull('j')
        .dropNotNull('k')
        .addCheckConstraint('l', 'x > 0')
        .toSQL();

      expect(getClient).not.toHaveBeenCalled();
      expect(mockClient.query).not.toHaveBeenCalled();
      expect(mockClient.connect).not.toHaveBeenCalled();
    });

    it('AC-1: actions return synchronously (not a Promise)', () => {
      const ret = Alter.table('users').addColumn('a', 'INTEGER');
      expect(ret).not.toBeInstanceOf(Promise);
    });
  });

  describe('AC-2: run() sends one statement', () => {
    it('AC-2: two actions on wait_list → exactly one query with the exact statement', async () => {
      await Alter.table('wait_list')
        .addColumnIfNotExists('a', 'TIMESTAMP', { nullable: true })
        .dropColumnIfExists('b')
        .run();

      expect(mockClient.query).toHaveBeenCalledTimes(1);
      expect(mockClient.query.mock.calls[0]).toEqual([
        'ALTER TABLE wait_list ADD COLUMN IF NOT EXISTS a TIMESTAMP NULL, DROP COLUMN IF EXISTS b;',
      ]);
      // single argument: no bind values
      expect(mockClient.query.mock.calls[0]).toHaveLength(1);
    });

    it('AC-2: the statement is single-line with exactly one trailing semicolon', async () => {
      await Alter.table('wait_list')
        .addColumnIfNotExists('a', 'TIMESTAMP', { nullable: true })
        .addColumnIfNotExists('c', 'SMALLINT', { default: 0 })
        .dropColumnIfExists('b')
        .run();

      const [sql] = mockClient.query.mock.calls[0];
      expect(sql).not.toMatch(/[\r\n]/);
      expect(sql.endsWith(';')).toBe(true);
      expect(sql.match(/;/g)).toHaveLength(1);
      expect(sql).not.toMatch(/,\s*;$/);
      expect(sql).not.toMatch(/ {2}/);
    });

    it('AC-2: run() resolves to the client return value unchanged (same reference)', async () => {
      const ret = { rows: [], rowCount: 0, command: 'ALTER' };
      mockClient.query.mockResolvedValueOnce(ret);

      await expect(Alter.table('users').dropColumn('x').run()).resolves.toBe(ret);
    });

    it('AC-2: run() uses the client current at run() time', async () => {
      const b = Alter.table('users').dropColumn('x');
      const pgClient = mockClient;
      const { initClient, getClient } = (await import('../client'));
      await initClient({ ...testConfig, client: 'mysql' });
      const myClient = getClient();

      await b.run();

      expect(pgClient.query).not.toHaveBeenCalled();
      expect(myClient.query).toHaveBeenCalledWith('ALTER TABLE users DROP COLUMN x;');
    });

    it('AC-8: a 5-action chain keeps call order', async () => {
      await Alter.table('media')
        .dropConstraintIfExists('c1')
        .addColumnIfNotExists('a', 'INTEGER', { nullable: true })
        .setNotNull('b')
        .dropColumn('d')
        .addCheckConstraint('c1', 'a > 0')
        .run();

      expect(mockClient.query.mock.calls).toEqual([
        [
          'ALTER TABLE media DROP CONSTRAINT IF EXISTS c1, ADD COLUMN IF NOT EXISTS a INTEGER NULL, ALTER COLUMN b SET NOT NULL, DROP COLUMN d, ADD CONSTRAINT c1 CHECK (a > 0);',
        ],
      ]);
    });
  });

  describe('AC-3: empty builder', () => {
    it('AC-3: run() with no actions rejects with AlterBuilderNoActionsException and makes no DB call', async () => {
      const { getClient } = (await import('../client'));
      vi.mocked(getClient).mockClear();
      const b = Alter.table('users');

      const err = await b.run().then(
        () => {
          throw new Error('expected run() to reject');
        },
        (e: unknown) => e,
      );

      expect(err).toBeInstanceOf(AlterBuilderNoActionsException);
      expect(err).toBeInstanceOf(AlterBuilderException);
      expect(err).toBeInstanceOf(DbException);
      expect((err as Error).message).toContain('users');
      expect((err as Error).message).toContain('run()');
      expect((err as Error).message).toMatch(/chain an action/i);
      expect(mockClient.query).not.toHaveBeenCalled();
      expect(getClient).not.toHaveBeenCalled();
    });

    it('AC-3: run() returns a rejected promise rather than throwing synchronously', () => {
      const b = Alter.table('users');
      let p: Promise<unknown> | undefined;
      expect(() => {
        p = b.run();
      }).not.toThrow();
      return expect(p).rejects.toBeInstanceOf(AlterBuilderNoActionsException);
    });

    it('AC-3: the message names the table it was built for', async () => {
      await expect(Alter.table('wait_list').run()).rejects.toThrow(/wait_list/);
    });

    it('AC-3: toSQL() on an empty builder throws the same exception synchronously', () => {
      const b = Alter.table('media');
      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
      expect(() => b.toSQL()).toThrow(/media/);
      expect(mockClient.query).not.toHaveBeenCalled();
    });

    it('AC-3: AlterBuilderNoActionsException has its own name', () => {
      const e = new AlterBuilderNoActionsException('users');
      expect(e.name).toBe('AlterBuilderNoActionsException');
    });
  });

  describe('AC-4: reset on success', () => {
    it('AC-4: a second run() after a resolved run() rejects with AlterBuilderNoActionsException', async () => {
      const b = Alter.table('users').dropColumn('x');
      await b.run();

      await expect(b.run()).rejects.toBeInstanceOf(AlterBuilderNoActionsException);
      expect(mockClient.query).toHaveBeenCalledTimes(1);
    });

    it('AC-4: a fresh chain on the same instance emits only the new actions', async () => {
      const b = Alter.table('users');
      await b.addColumn('a', 'INTEGER').dropColumn('b').run();
      await b.dropColumnIfExists('c').run();

      expect(mockClient.query.mock.calls).toEqual([
        ['ALTER TABLE users ADD COLUMN a INTEGER, DROP COLUMN b;'],
        ['ALTER TABLE users DROP COLUMN IF EXISTS c;'],
      ]);
    });

    it('AC-4: getQuery() returns the last executed statement', async () => {
      const b = Alter.table('users');
      await b.addColumn('a', 'INTEGER').run();
      expect(b.getQuery()).toBe('ALTER TABLE users ADD COLUMN a INTEGER;');
      await b.dropColumn('a').run();
      expect(b.getQuery()).toBe('ALTER TABLE users DROP COLUMN a;');
    });

    it('AC-4: getQuery() survives a following rejected empty run()', async () => {
      const b = Alter.table('users');
      await b.addColumn('a', 'INTEGER').run();
      await expect(b.run()).rejects.toBeInstanceOf(AlterBuilderNoActionsException);
      expect(b.getQuery()).toBe('ALTER TABLE users ADD COLUMN a INTEGER;');
    });

    it('AC-4: toSQL() after a run() throws (queue was cleared)', async () => {
      const b = Alter.table('users').dropColumn('x');
      await b.run();
      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
    });
  });

  describe('AC-5: reset on failure', () => {
    it('AC-5: run() rejects with the very same error instance the client rejected with', async () => {
      const error = new Error('relation "users" does not exist');
      (error as any).code = '42P01';
      mockClient.query.mockRejectedValueOnce(error);

      await expect(Alter.table('users').dropColumn('x').run()).rejects.toBe(error);
    });

    it('AC-5: non-Error rejection values pass through unchanged', async () => {
      const reason = { code: '23505', detail: 'not an Error' };
      mockClient.query.mockRejectedValueOnce(reason);

      await expect(Alter.table('users').dropColumn('x').run()).rejects.toBe(reason);
    });

    it('AC-5: the queue is empty after a failed run()', async () => {
      mockClient.query.mockRejectedValueOnce(new Error('boom'));
      const b = Alter.table('users').addColumn('a', 'INTEGER').dropColumn('b');

      await expect(b.run()).rejects.toThrow('boom');

      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
      await expect(b.run()).rejects.toBeInstanceOf(AlterBuilderNoActionsException);
      expect(mockClient.query).toHaveBeenCalledTimes(1);
    });

    it('AC-5: getQuery() holds the failed statement (stored before awaiting)', async () => {
      mockClient.query.mockRejectedValueOnce(new Error('boom'));
      const b = Alter.table('users').addColumn('a', 'INTEGER');

      await expect(b.run()).rejects.toThrow('boom');

      expect(b.getQuery()).toBe('ALTER TABLE users ADD COLUMN a INTEGER;');
    });

    it('AC-5: the builder is reusable after a failure and emits only the new actions', async () => {
      mockClient.query.mockRejectedValueOnce(new Error('boom'));
      const b = Alter.table('users').addColumn('a', 'INTEGER');
      await expect(b.run()).rejects.toThrow('boom');

      await b.dropColumn('z').run();

      expect(mockClient.query.mock.calls).toEqual([
        ['ALTER TABLE users ADD COLUMN a INTEGER;'],
        ['ALTER TABLE users DROP COLUMN z;'],
      ]);
    });

    it('AC-5: the queue is cleared before the client is awaited (observed from inside query)', async () => {
      const b = Alter.table('users').addColumn('a', 'INTEGER');
      let sqlSeenInside: string | undefined;
      let toSqlInside: unknown;
      mockClient.query.mockImplementationOnce(async () => {
        sqlSeenInside = b.getQuery();
        try {
          b.toSQL();
        } catch (e) {
          toSqlInside = e;
        }
        throw new Error('boom');
      });

      await expect(b.run()).rejects.toThrow('boom');

      expect(sqlSeenInside).toBe('ALTER TABLE users ADD COLUMN a INTEGER;');
      expect(toSqlInside).toBeInstanceOf(AlterBuilderNoActionsException);
    });

    it('AC-5: a synchronous throw from the client also clears the queue and rejects', async () => {
      const error = new TypeError('client exploded synchronously');
      mockClient.query.mockImplementationOnce(() => {
        throw error;
      });
      const b = Alter.table('users').dropColumn('x');

      await expect(b.run()).rejects.toBe(error);
      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
    });

    it('AC-5: an uninitialised client rejects run() and still clears the queue', async () => {
      const b = Alter.table('users').dropColumn('x');
      const { killClient } = (await import('../client'));
      await killClient();

      await expect(b.run()).rejects.toThrow();
      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
    });

    it('AC-5: a second run() fired without awaiting the first gets the empty exception', async () => {
      let release!: (v: unknown) => void;
      mockClient.query.mockImplementationOnce(
        () => new Promise((resolve) => (release = resolve)),
      );
      const b = Alter.table('users').addColumn('a', 'INTEGER');

      const first = b.run();
      const second = b.run();

      await expect(second).rejects.toBeInstanceOf(AlterBuilderNoActionsException);
      release({ ok: true });
      await expect(first).resolves.toEqual({ ok: true });
      expect(mockClient.query).toHaveBeenCalledTimes(1);
      expect(mockClient.query).toHaveBeenCalledWith('ALTER TABLE users ADD COLUMN a INTEGER;');
    });

    it('AC-5: actions chained while a run() is in flight go to the next run(), not the in-flight one', async () => {
      let release!: (v: unknown) => void;
      mockClient.query.mockImplementationOnce(
        () => new Promise((resolve) => (release = resolve)),
      );
      const b = Alter.table('users').addColumn('a', 'INTEGER');

      const first = b.run();
      b.dropColumn('late');
      release(undefined);
      await first;
      await b.run();

      expect(mockClient.query.mock.calls).toEqual([
        ['ALTER TABLE users ADD COLUMN a INTEGER;'],
        ['ALTER TABLE users DROP COLUMN late;'],
      ]);
    });
  });

  describe('AC-6: toSQL()', () => {
    it('AC-6: returns the exact statement run() sends', async () => {
      const b = Alter.table('users')
        .addColumnIfNotExists('a', 'TIMESTAMP', { nullable: true })
        .dropColumnIfExists('b');
      const sql = b.toSQL();

      await b.run();

      expect(sql).toBe('ALTER TABLE users ADD COLUMN IF NOT EXISTS a TIMESTAMP NULL, DROP COLUMN IF EXISTS b;');
      expect(mockClient.query).toHaveBeenCalledWith(sql);
    });

    it('AC-6: is idempotent, makes no DB call and keeps the queue', () => {
      const b = Alter.table('users').addColumn('a', 'INTEGER');
      const s1 = b.toSQL();
      const s2 = b.toSQL();

      expect(s1).toBe(s2);
      expect(mockClient.query).not.toHaveBeenCalled();
      // queue kept: more actions append
      expect(b.dropColumn('b').toSQL()).toBe('ALTER TABLE users ADD COLUMN a INTEGER, DROP COLUMN b;');
    });

    it('AC-6: does not change getQuery()', () => {
      const b = Alter.table('users').addColumn('a', 'INTEGER');
      b.toSQL();
      expect(b.getQuery()).toBe('');
    });
  });

  describe('AC-7: not thenable', () => {
    it("AC-7: 'then' in builder is false (and not on the prototype chain)", () => {
      const b = Alter.table('users');
      expect('then' in b).toBe(false);
      expect((b as any).then).toBeUndefined();
      expect('then' in b.addColumn('x', 'INTEGER')).toBe(false);
      expect('catch' in b).toBe(false);
      expect('finally' in b).toBe(false);
    });

    it('AC-7: await on a chain without .run() issues no query and yields the builder itself', async () => {
      const b = Alter.table('users');
      const awaited = await b.addColumn('x', 'INTEGER');

      expect(awaited).toBe(b);
      expect(mockClient.query).not.toHaveBeenCalled();
      // the action is still queued, waiting for run()
      expect(b.toSQL()).toBe('ALTER TABLE users ADD COLUMN x INTEGER;');
    });

    it('AC-7: Promise.all over chains without .run() issues no query', async () => {
      await Promise.all(
        (['portfolios', 'collections'] as TableName[]).map((t) =>
          Alter.table(t).addColumnIfNotExists('position', 'INTEGER', { default: 999 }),
        ),
      );
      expect(mockClient.query).not.toHaveBeenCalled();
    });
  });

  describe('AC-8: exact fragments', () => {
    const sql = (build: (b: AlterBuilder) => AlterBuilder, table: TableName = 'users') =>
      build(Alter.table(table)).toSQL();

    it.each<[string, (b: AlterBuilder) => AlterBuilder, string]>([
      ['addColumn without options', (b) => b.addColumn('a', 'INTEGER'), 'ADD COLUMN a INTEGER'],
      ['addColumn with {} options', (b) => b.addColumn('a', 'INTEGER', {}), 'ADD COLUMN a INTEGER NOT NULL'],
      ['addColumn nullable', (b) => b.addColumn('a', 'TIMESTAMP', { nullable: true }), 'ADD COLUMN a TIMESTAMP NULL'],
      ['addColumnIfNotExists without options', (b) => b.addColumnIfNotExists('a', 'INTEGER'), 'ADD COLUMN IF NOT EXISTS a INTEGER'],
      ['addColumnIfNotExists nullable', (b) => b.addColumnIfNotExists('a', 'TIMESTAMP', { nullable: true }), 'ADD COLUMN IF NOT EXISTS a TIMESTAMP NULL'],
      ['dropColumn', (b) => b.dropColumn('a'), 'DROP COLUMN a'],
      ['dropColumnIfExists', (b) => b.dropColumnIfExists('a'), 'DROP COLUMN IF EXISTS a'],
      ['dropConstraint', (b) => b.dropConstraint('c'), 'DROP CONSTRAINT c'],
      ['dropConstraintIfExists', (b) => b.dropConstraintIfExists('c'), 'DROP CONSTRAINT IF EXISTS c'],
      ['dropForeignKey (postgres)', (b) => b.dropForeignKey('fk'), 'DROP CONSTRAINT fk'],
      ['alterColumnType', (b) => b.alterColumnType('profession', 'VARCHAR(150)'), 'ALTER COLUMN profession TYPE VARCHAR(150)'],
      ['alterColumnType with USING', (b) => b.alterColumnType('n', 'INTEGER', { using: 'n::integer' }), 'ALTER COLUMN n TYPE INTEGER USING n::integer'],
      ['alterColumnType with empty options object', (b) => b.alterColumnType('n', 'INTEGER', {}), 'ALTER COLUMN n TYPE INTEGER'],
      ['setNotNull', (b) => b.setNotNull('slug'), 'ALTER COLUMN slug SET NOT NULL'],
      ['dropNotNull', (b) => b.dropNotNull('state_id'), 'ALTER COLUMN state_id DROP NOT NULL'],
      ['addCheckConstraint', (b) => b.addCheckConstraint('chk', "status <> 'FAILED' OR completed_at IS NULL"), "ADD CONSTRAINT chk CHECK (status <> 'FAILED' OR completed_at IS NULL)"],
    ])('AC-8: %s', (_label, build, fragment) => {
      expect(sql(build)).toBe(`ALTER TABLE users ${fragment};`);
    });

    it.each<[string, Record<string, unknown>, string]>([
      ['nullable:true', { nullable: true }, 'NULL'],
      ['nullable:false', { nullable: false }, 'NOT NULL'],
      ['default:false', { default: false }, 'NOT NULL DEFAULT false'],
      ['default:true', { default: true }, 'NOT NULL DEFAULT true'],
      ['default:0', { default: 0 }, 'NOT NULL DEFAULT 0'],
      ['default:999', { default: 999 }, 'NOT NULL DEFAULT 999'],
      ['default string', { default: 'COMPLETED' }, "NOT NULL DEFAULT 'COMPLETED'"],
      ['default NOW()', { default: 'NOW()' }, 'NOT NULL DEFAULT NOW()'],
      ['default CURRENT_TIMESTAMP', { default: 'CURRENT_TIMESTAMP' }, 'NOT NULL DEFAULT CURRENT_TIMESTAMP'],
      ['default LOCALTIMESTAMP (AC-17)', { default: 'LOCALTIMESTAMP' }, 'NOT NULL DEFAULT LOCALTIMESTAMP'],
      ['default null', { nullable: true, default: null }, 'NULL DEFAULT NULL'],
      ['unique', { unique: true }, 'NOT NULL UNIQUE'],
      ['after on postgres is ignored', { nullable: true, after: 'id' }, 'NULL'],
    ])('AC-8: options passthrough %s', (_label, opts, suffix) => {
      expect(sql((b) => b.addColumnIfNotExists('a', 'TIMESTAMP', opts as any))).toBe(
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS a TIMESTAMP ${suffix};`,
      );
      expect(sql((b) => b.addColumn('a', 'TIMESTAMP', opts as any))).toBe(
        `ALTER TABLE users ADD COLUMN a TIMESTAMP ${suffix};`,
      );
    });

    it('AC-8: options are the same string ColumnBuilder.buildOptions produces', () => {
      const opts = { nullable: false, default: 'LOCALTIMESTAMP', unique: true } as const;
      expect(sql((b) => b.addColumn('a', 'TIMESTAMP', opts))).toBe(
        `ALTER TABLE users ADD COLUMN a TIMESTAMP ${ColumnBuilder.buildOptions(opts)};`,
      );
    });

    it('AC-8: LOCALTIMESTAMP default is not quoted (AC-17)', () => {
      const out = sql((b) => b.addColumnIfNotExists('t', 'TIMESTAMP', { default: 'LOCALTIMESTAMP' }));
      expect(out).toBe('ALTER TABLE users ADD COLUMN IF NOT EXISTS t TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP;');
      expect(out).not.toContain("'LOCALTIMESTAMP'");
    });

    it('AC-8: foreignKeyAdd nullable:true', () => {
      expect(sql((b) => b.foreignKeyAdd('parent_id', 'categories', 'id', { nullable: true }), 'categories')).toBe(
        'ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories (id) NULL;',
      );
    });

    it('AC-8: foreignKeyAdd onDelete SET NULL forces NULL after the action', () => {
      expect(sql((b) => b.foreignKeyAdd('benefit_id', 'benefits', 'id', { onDelete: 'SET NULL', nullable: true }))).toBe(
        'ALTER TABLE users ADD COLUMN benefit_id INTEGER REFERENCES benefits (id) ON DELETE SET NULL NULL;',
      );
      // even an explicit nullable:false is overridden by SET NULL
      expect(sql((b) => b.foreignKeyAdd('benefit_id', 'benefits', 'id', { onDelete: 'SET NULL', nullable: false }))).toBe(
        'ALTER TABLE users ADD COLUMN benefit_id INTEGER REFERENCES benefits (id) ON DELETE SET NULL NULL;',
      );
    });

    it('AC-8: foreignKeyAdd onDelete CASCADE keeps an explicit NOT NULL', () => {
      expect(sql((b) => b.foreignKeyAdd('user_id', 'users', 'id', { onDelete: 'CASCADE', nullable: false }))).toBe(
        'ALTER TABLE users ADD COLUMN user_id INTEGER REFERENCES users (id) ON DELETE CASCADE NOT NULL;',
      );
    });

    it('AC-8: foreignKeyAdd with constraintName', () => {
      expect(
        sql(
          (b) => b.foreignKeyAdd('location_id', 'locations', 'id', { onDelete: 'SET NULL', constraintName: 'fk_media_location_id' }),
          'media',
        ),
      ).toBe(
        'ALTER TABLE media ADD COLUMN location_id INTEGER CONSTRAINT fk_media_location_id REFERENCES locations (id) ON DELETE SET NULL NULL;',
      );
    });

    it('AC-8: foreignKeyAdd without options', () => {
      expect(sql((b) => b.foreignKeyAdd('plan_id', 'plans', 'id'))).toBe(
        'ALTER TABLE users ADD COLUMN plan_id INTEGER REFERENCES plans (id) NOT NULL;',
      );
    });

    it('AC-8: a merged drop + add of the same constraint keeps both, drop first', () => {
      expect(
        sql(
          (b) =>
            b
              .dropConstraintIfExists('chk_user_auth_devices_owner')
              .addCheckConstraint('chk_user_auth_devices_owner', 'user_id IS NOT NULL OR email IS NOT NULL'),
          'user_auth_devices',
        ),
      ).toBe(
        'ALTER TABLE user_auth_devices DROP CONSTRAINT IF EXISTS chk_user_auth_devices_owner, ADD CONSTRAINT chk_user_auth_devices_owner CHECK (user_id IS NOT NULL OR email IS NOT NULL);',
      );
    });

    it('AC-8: duplicate actions are not de-duplicated (emitted verbatim)', () => {
      expect(sql((b) => b.dropColumnIfExists('a').dropColumnIfExists('a'))).toBe(
        'ALTER TABLE users DROP COLUMN IF EXISTS a, DROP COLUMN IF EXISTS a;',
      );
    });
  });

  describe('AC-9: MySQL branch', () => {
    beforeEach(async () => {
      await useMysql();
    });

    it('AC-9: dropForeignKey emits DROP FOREIGN KEY', () => {
      expect(Alter.table('users').dropForeignKey('fk').toSQL()).toBe('ALTER TABLE users DROP FOREIGN KEY fk;');
    });

    it.each<[string, (b: AlterBuilder) => AlterBuilder]>([
      ['alterColumnType', (b) => b.alterColumnType('a', 'INTEGER')],
      ['alterColumnType with using', (b) => b.alterColumnType('a', 'INTEGER', { using: 'a::int' })],
      ['setNotNull', (b) => b.setNotNull('a')],
      ['dropNotNull', (b) => b.dropNotNull('a')],
    ])('AC-9: %s throws AlterBuilderException at chain time and queues nothing', (label, act) => {
      const b = Alter.table('users').dropColumn('keep');
      let err: unknown;
      try {
        act(b);
      } catch (e) {
        err = e;
      }

      expect(err).toBeInstanceOf(AlterBuilderException);
      expect(err).not.toBeInstanceOf(AlterBuilderNoActionsException);
      expect((err as Error).message).toMatch(/is only supported in Postgres/);
      expect((err as Error).message).toContain(label.split(' ')[0]);
      expect(b.toSQL()).toBe('ALTER TABLE users DROP COLUMN keep;');
      expect(mockClient.query).not.toHaveBeenCalled();
    });

    it('AC-9: unsupported action on an empty MySQL builder leaves it empty', () => {
      const b = Alter.table('users');
      expect(() => b.setNotNull('a')).toThrow(AlterBuilderException);
      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
    });

    it('AC-9: addColumn with after includes AFTER on MySQL', () => {
      expect(Alter.table('users').addColumn('a', 'INTEGER', { nullable: true, after: 'id' }).toSQL()).toBe(
        'ALTER TABLE users ADD COLUMN a INTEGER NULL AFTER id;',
      );
    });

    it('AC-9: portable actions still work on MySQL', async () => {
      await Alter.table('users')
        .addColumn('a', 'INTEGER', { default: 0 })
        .dropColumnIfExists('b')
        .addCheckConstraint('chk', 'a >= 0')
        .run();
      expect(mockClient.query).toHaveBeenCalledWith(
        'ALTER TABLE users ADD COLUMN a INTEGER NOT NULL DEFAULT 0, DROP COLUMN IF EXISTS b, ADD CONSTRAINT chk CHECK (a >= 0);',
      );
    });
  });

  describe('Postgres-only actions with no client configured', () => {
    it('AC-9: setNotNull throws AlterBuilderException when no client is configured', async () => {
      const { killClient } = (await import('../client'));
      await killClient();
      expect(() => Alter.table('users').setNotNull('a')).toThrow(AlterBuilderException);
    });
  });

  describe('AC-10: table validation', () => {
    it.each([
      'not_a_table',
      '',
      'users; DROP TABLE users',
      'USERS',
      ' users',
    ])('AC-10: Alter.table(%p) throws DbWrongTableException', (name) => {
      expect(() => Alter.table(name as any)).toThrow(DbWrongTableException);
      expect(() => AlterBuilder.table(name as any)).toThrow(DbWrongTableException);
    });
  });

  describe('AC-11: identifier and argument validation', () => {
    const badNames: [string, unknown][] = [
      ['empty', ''],
      ['whitespace-only', '   '],
      ['tab/newline only', '\t\n'],
      ['number', 123],
      ['null', null],
      ['undefined', undefined],
      ['object', { toString: () => 'x' }],
      ['256 chars', 'a'.repeat(256)],
    ];

    const nameTakers: [string, (b: AlterBuilder, n: any) => AlterBuilder][] = [
      ['addColumn', (b, n) => b.addColumn(n, 'INTEGER')],
      ['addColumnIfNotExists', (b, n) => b.addColumnIfNotExists(n, 'INTEGER')],
      ['foreignKeyAdd column', (b, n) => b.foreignKeyAdd(n, 'plans', 'id')],
      ['foreignKeyAdd foreign column', (b, n) => b.foreignKeyAdd('plan_id', 'plans', n)],
      ['dropColumn', (b, n) => b.dropColumn(n)],
      ['dropColumnIfExists', (b, n) => b.dropColumnIfExists(n)],
      ['dropForeignKey', (b, n) => b.dropForeignKey(n)],
      ['dropConstraint', (b, n) => b.dropConstraint(n)],
      ['dropConstraintIfExists', (b, n) => b.dropConstraintIfExists(n)],
      ['alterColumnType', (b, n) => b.alterColumnType(n, 'INTEGER')],
      ['setNotNull', (b, n) => b.setNotNull(n)],
      ['dropNotNull', (b, n) => b.dropNotNull(n)],
      ['addCheckConstraint', (b, n) => b.addCheckConstraint(n, 'a > 0')],
    ];

    const cases = nameTakers.flatMap(([method, call]) =>
      badNames
        // ColumnBuilder.foreignKey defaults the referenced column to 'id' (reused as-is), so
        // `undefined` there is "use the default", not an invalid name.
        .filter(([label]) => !(method === 'foreignKeyAdd foreign column' && label === 'undefined'))
        .map(([label, value]) => [method, label, call, value] as const),
    );

    it.each(cases)('AC-11: %s rejects a %s name and queues nothing', (_m, _l, call, value) => {
      const b = Alter.table('users').dropColumn('keep');
      expect(() => call(b, value)).toThrow();
      expect(b.toSQL()).toBe('ALTER TABLE users DROP COLUMN keep;');
      expect(mockClient.query).not.toHaveBeenCalled();
    });

    it('AC-11: a 255-character name is accepted (boundary)', () => {
      const name = 'a'.repeat(255);
      expect(Alter.table('users').dropColumn(name).toSQL()).toBe(`ALTER TABLE users DROP COLUMN ${name};`);
    });

    it.each(nameTakers)('AC-11: %s trims surrounding whitespace from names', (_m, call) => {
      const sql = call(Alter.table('users'), '  padded  ').toSQL();
      expect(sql).toContain('padded');
      expect(sql).not.toMatch(/ {2}/);
      expect(sql).not.toContain(' padded ;');
    });

    it('AC-11: trimmed names appear exactly in the statement', () => {
      expect(
        Alter.table('users').addColumn('  email  ', 'VARCHAR(255)').dropConstraintIfExists(' chk ').toSQL(),
      ).toBe('ALTER TABLE users ADD COLUMN email VARCHAR(255), DROP CONSTRAINT IF EXISTS chk;');
    });

    it('AC-11: names go through ColumnBuilder.validateString (public, same rule)', () => {
      const spy = vi.spyOn(ColumnBuilder, 'validateString');
      Alter.table('users').dropColumn('a').setNotNull('b').dropConstraint('c');
      expect(spy.mock.calls.map(([v]) => v)).toEqual(['a', 'b', 'c']);
      spy.mockRestore();
    });

    it.each<[string, unknown]>([
      ['empty', ''],
      ['whitespace-only', '   '],
      ['number', 5],
      ['null', null],
      ['undefined', undefined],
    ])('AC-11: column definition/type %s throws AlterBuilderException and queues nothing', (_l, value) => {
      const b = Alter.table('users').dropColumn('keep');
      expect(() => b.addColumn('a', value as any)).toThrow(AlterBuilderException);
      expect(() => b.addColumnIfNotExists('a', value as any)).toThrow(AlterBuilderException);
      expect(() => b.alterColumnType('a', value as any)).toThrow(AlterBuilderException);
      expect(b.toSQL()).toBe('ALTER TABLE users DROP COLUMN keep;');
    });

    it.each<[string, unknown]>([
      ['empty', ''],
      ['whitespace-only', '  \n '],
      ['number', 1],
      ['null', null],
      ['undefined', undefined],
    ])('AC-11: CHECK expression %s throws AlterBuilderException and queues nothing', (_l, value) => {
      const b = Alter.table('users').dropColumn('keep');
      expect(() => b.addCheckConstraint('chk', value as any)).toThrow(AlterBuilderException);
      expect(b.toSQL()).toBe('ALTER TABLE users DROP COLUMN keep;');
    });

    it.each<[string, unknown]>([
      ['empty', ''],
      ['whitespace-only', '   '],
      ['null', null],
    ])('AC-11: USING expression %s throws and queues nothing', (_l, value) => {
      const b = Alter.table('users').dropColumn('keep');
      expect(() => b.alterColumnType('a', 'INTEGER', { using: value as any })).toThrow(AlterBuilderException);
      expect(b.toSQL()).toBe('ALTER TABLE users DROP COLUMN keep;');
    });

    it('AC-11: a failed validation mid-chain keeps the actions queued before it', async () => {
      const b = Alter.table('users');
      expect(() => b.addColumn('a', 'INTEGER').dropColumn('').dropColumn('never')).toThrow();
      await b.run();
      expect(mockClient.query.mock.calls).toEqual([['ALTER TABLE users ADD COLUMN a INTEGER;']]);
    });

    it('AC-11: a foreign table that is not a string is rejected', () => {
      const b = Alter.table('users');
      expect(() => b.foreignKeyAdd('x_id', 42 as any, 'id')).toThrow();
      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
    });
  });

  describe('AC-12: columnExist', () => {
    it('AC-12: runs its SELECT immediately and returns rows[0].exists', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [{ exists: true }] });

      const exists = await Alter.table('media').columnExist('location_id');

      expect(exists).toBe(true);
      expect(mockClient.query).toHaveBeenCalledTimes(1);
      expect(mockClient.query).toHaveBeenCalledWith(
        "SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name = 'media' AND column_name = 'location_id')",
      );
    });

    it('AC-12: returns false when the column is missing', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [{ exists: false }] });
      await expect(Alter.table('media').columnExist('nope')).resolves.toBe(false);
    });

    it('AC-12: queue → columnExist → run() still emits the queued actions', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [{ exists: false }] });
      const b = Alter.table('media').addColumn('a', 'INTEGER').dropColumn('b');

      await b.columnExist('a');
      expect(b.toSQL()).toBe('ALTER TABLE media ADD COLUMN a INTEGER, DROP COLUMN b;');
      await b.run();

      expect(mockClient.query).toHaveBeenCalledTimes(2);
      expect(mockClient.query.mock.calls[1]).toEqual(['ALTER TABLE media ADD COLUMN a INTEGER, DROP COLUMN b;']);
    });

    it('AC-12: columnExist on an empty builder does not queue anything', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [{ exists: true }] });
      const b = Alter.table('media');

      await b.columnExist('a');

      expect(() => b.toSQL()).toThrow(AlterBuilderNoActionsException);
      await expect(b.run()).rejects.toBeInstanceOf(AlterBuilderNoActionsException);
    });

    it('AC-12: a failing columnExist does not clear the queue', async () => {
      mockClient.query.mockRejectedValueOnce(new Error('db down'));
      const b = Alter.table('media').dropColumn('x');

      await expect(b.columnExist('x')).rejects.toThrow('db down');
      expect(b.toSQL()).toBe('ALTER TABLE media DROP COLUMN x;');
    });
  });

  describe('indexes: indexName / createIndex / dropIndex', () => {
    const run = (sql: string) => expect(mockClient.query).toHaveBeenLastCalledWith(sql);

    it('generates idx_<table>_<cols> and uq_ for unique', () => {
      const b = Alter.table('media');
      expect(b.indexName('folder_id')).toBe('idx_media_folder_id');
      expect(b.indexName(['user_id', 'folder_id'])).toBe('idx_media_user_id_folder_id');
      expect(b.indexName('user_id', true)).toBe('uq_media_user_id');
    });

    it('shortens names past 63 chars deterministically with a hash suffix', () => {
      const b = Alter.table('media');
      const cols = ['a'.repeat(40), 'b'.repeat(40)];
      const name = b.indexName(cols);
      expect(name).toHaveLength(63);
      expect(name).toBe(b.indexName(cols));
      expect(name).not.toBe(b.indexName([cols[0]!, 'c'.repeat(40)]));
    });

    it('createIndex sends IF NOT EXISTS with the generated name, immediately', async () => {
      await Alter.table('media').createIndex('folder_id');
      run('CREATE INDEX IF NOT EXISTS idx_media_folder_id ON media (folder_id)');
    });

    it('createIndex accepts a custom name, unique, where and ifNotExists:false', async () => {
      await Alter.table('user_folders').createIndex('user_id', {
        name: 'uq_user_folders_user_root',
        unique: true,
        where: 'is_root',
      });
      run('CREATE UNIQUE INDEX IF NOT EXISTS uq_user_folders_user_root ON user_folders (user_id) WHERE is_root');

      await Alter.table('media').createIndex(['user_id', 'folder_id'], { ifNotExists: false });
      run('CREATE INDEX idx_media_user_id_folder_id ON media (user_id, folder_id)');
    });

    it('throws instead of silently skipping when ALTER actions are still queued', async () => {
      const b = Alter.table('media').dropColumn('x');
      await expect(b.createIndex('folder_id')).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(b.dropIndex('idx_x')).rejects.toBeInstanceOf(AlterBuilderException);
      expect(mockClient.query).not.toHaveBeenCalled();
      expect(b.toSQL()).toBe('ALTER TABLE media DROP COLUMN x;');
      await b.run();
      await b.createIndex('folder_id');
      run('CREATE INDEX IF NOT EXISTS idx_media_folder_id ON media (folder_id)');
    });

    it('rejects a custom name longer than 63 chars', async () => {
      await expect(Alter.table('media').createIndex('a', { name: 'x'.repeat(64) })).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(Alter.table('media').dropIndex('x'.repeat(64))).rejects.toBeInstanceOf(AlterBuilderException);
    });

    it('rejects non-identifier names/columns and an empty column list', async () => {
      const b = Alter.table('media');
      await expect(b.createIndex('a; DROP TABLE users')).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(b.createIndex('a', { name: 'x y' })).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(b.createIndex([])).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(b.createIndex('a', { where: '  ' })).rejects.toBeInstanceOf(AlterBuilderException);
    });

    it('dropIndex takes an exact name, or columns to regenerate it', async () => {
      await Alter.table('media').dropIndex('idx_custom');
      run('DROP INDEX IF EXISTS idx_custom');
      await Alter.table('media').dropIndex(['folder_id']);
      run('DROP INDEX IF EXISTS idx_media_folder_id');
      await Alter.table('media').dropIndex(['user_id'], { unique: true });
      run('DROP INDEX IF EXISTS uq_media_user_id');
    });

    it('MySQL: no IF NOT EXISTS, DROP INDEX ... ON table, and where is rejected', async () => {
      const client = await useMysql();
      await Alter.table('media').createIndex('folder_id');
      expect(client.query).toHaveBeenLastCalledWith('CREATE INDEX idx_media_folder_id ON media (folder_id)');
      await Alter.table('media').dropIndex('idx_media_folder_id');
      expect(client.query).toHaveBeenLastCalledWith('DROP INDEX idx_media_folder_id ON media');
      await expect(Alter.table('media').createIndex('a', { where: 'x' })).rejects.toBeInstanceOf(AlterBuilderException);
    });
  });

  describe('renameCol', () => {
    it('renames the column when source exists and target does not exist', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [{ exists: true }] })
        .mockResolvedValueOnce({ rows: [{ exists: false }] })
        .mockResolvedValueOnce({ rows: [] });

      const builder = Alter.table('journals');
      const renamed = await builder.renameCol('is_internal', 'is_official');

      expect(renamed).toBe(true);
      expect(builder.getQuery()).toBe('ALTER TABLE journals RENAME COLUMN is_internal TO is_official;');
      expect(mockClient.query.mock.calls).toEqual([
        ["SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name = 'journals' AND column_name = 'is_internal')"],
        ["SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name = 'journals' AND column_name = 'is_official')"],
        ['ALTER TABLE journals RENAME COLUMN is_internal TO is_official;'],
      ]);
    });

    it('is a no-op when source column does not exist (idempotent re-run)', async () => {
      mockClient.query.mockResolvedValueOnce({ rows: [{ exists: false }] });

      const renamed = await Alter.table('journals').renameCol('is_internal', 'is_official');

      expect(renamed).toBe(false);
      expect(mockClient.query).toHaveBeenCalledTimes(1);
    });

    it('is a no-op when target column already exists', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [{ exists: true }] })
        .mockResolvedValueOnce({ rows: [{ exists: true }] });

      const renamed = await Alter.table('journals').renameCol('is_internal', 'is_official');

      expect(renamed).toBe(false);
      expect(mockClient.query).toHaveBeenCalledTimes(2);
    });

    it('throws when ALTER actions are still queued and preserves the queue', async () => {
      const b = Alter.table('journals').dropColumn('x');
      await expect(b.renameCol('is_internal', 'is_official')).rejects.toBeInstanceOf(AlterBuilderException);
      expect(mockClient.query).not.toHaveBeenCalled();
      expect(b.toSQL()).toBe('ALTER TABLE journals DROP COLUMN x;');
    });

    it('rejects invalid identifiers and renaming a column to itself', async () => {
      const b = Alter.table('journals');
      await expect(b.renameCol('a; DROP TABLE users', 'b')).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(b.renameCol('a', 'b c')).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(b.renameCol('', 'b')).rejects.toBeInstanceOf(AlterBuilderException);
      await expect(b.renameCol('is_official', 'is_official')).rejects.toBeInstanceOf(AlterBuilderException);
      expect(mockClient.query).not.toHaveBeenCalled();
    });
  });
});
