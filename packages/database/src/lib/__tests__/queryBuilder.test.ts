import { QueryBuilder } from '../builder/queryBuilder';
import {
  DatabaseConfig,
  FullDatabaseConfig,
  WhereCondition,
  SqlClauseWithoutIn,
  DatabaseClient,
} from '@repo/common-lib/types/database';
import { DEFAULT_DATABASE_SETTINGS } from '@repo/common-lib/constants/database';
import { initClient } from '../client';
import { QueryBuilderOperationNotAllowedException } from '../builder/queryBuilder/exceptions';

vi.mock('../client', ()=> {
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

describe('QueryBuilder', () => {
  let testConfig: DatabaseConfig;
  const TABLE_NAME = 'test_table' as any;

  beforeEach(async () => {
    // Reset mocks
    vi.clearAllMocks();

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
    const { initClient } = (await import('../client'));
    await initClient(testConfig);
  });

  afterEach(async () => {
    // Clean up after each test
    const { killClient } = (await import('../client'));
    await killClient();
  });

 
  describe('Select', () => {
    let queryBuilder: QueryBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    it('should build basic SELECT query with default select', () => {
      // Act
      queryBuilder.select();

      // Assert
      expect(queryBuilder['_select']).toBe('*');
    });

    it('should handle array columns and add table name prefix', () => {
      const selects = ['id', 'name', 'email', '', '   ', 'x.name', 'status'];
      // Act
      queryBuilder.select(selects);

      // Assert
      expect(queryBuilder['_select']).toBe(
        `${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email,x.name,${TABLE_NAME}.status`,
      );
    });

    it('should handle string columns and add table name prefix', () => {
      const column = 'y.age,name,email,x.name,fg,status';
      // Act
      queryBuilder.select(column);

      // Assert
      expect(queryBuilder['_select']).toBe(
        `y.age,${TABLE_NAME}.name,${TABLE_NAME}.email,x.name,${TABLE_NAME}.fg,${TABLE_NAME}.status`,
      );
    });

    it('should handle empty/whitespace inputs and default to asterisk', () => {
      // Test various empty inputs
      const emptyInputs = [
        ['', '   ', ''],
        [],
        '',
        '   ',
        [' ', '  ', '   ', '\t', '\n'],
        ' ,  ,   ,\t,\n',
      ];

      emptyInputs.forEach((input) => {
        queryBuilder['reset']();
        queryBuilder.select(input);
        expect(queryBuilder['_select']).toBe('*');
      });
    });

    it('should handle mixed valid and invalid values', () => {
      const mixedSelects = ['id', '', 'name', '   ', 'email', 'status'];
      // Act
      queryBuilder.select(mixedSelects);

      // Assert
      expect(queryBuilder['_select']).toBe(
        `${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email,${TABLE_NAME}.status`,
      );
    });

    it('should handle columns with special characters and spaces', () => {
      const specialColumns = [
        'user.id',
        'user name',
        'order-status',
        'product.name',
      ];
      // Act
      queryBuilder.select(specialColumns);

      // Assert
      expect(queryBuilder['_select']).toBe(
        `user.id,${TABLE_NAME}.user name,${TABLE_NAME}.order-status,product.name`,
      );
    });

    it('should handle null and undefined values gracefully', () => {
      const columnsWithNulls = [
        'id',
        'name',
        null as any,
        'email',
        undefined as any,
        'status',
      ];
      // Act
      queryBuilder.select(columnsWithNulls);

      // Assert
      expect(queryBuilder['_select']).toBe(
        `${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email,${TABLE_NAME}.status`,
      );
    });

    it('should handle duplicate column names', () => {
      const duplicateColumns = ['id', 'name', 'id', 'email', 'name', 'status'];
      // Act
      queryBuilder.select(duplicateColumns);

      // Assert
      expect(queryBuilder['_select']).toBe(
        `${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.id,${TABLE_NAME}.email,${TABLE_NAME}.name,${TABLE_NAME}.status`,
      );
    });

    it('should support method chaining', () => {
      // Act
      const result = queryBuilder.select(['id', 'name', 'email']);

      // Assert
      expect(result).toBe(queryBuilder);
      expect(queryBuilder['_select']).toBe(
        `${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email`,
      );
    });

    it('should handle columns that already have table prefixes', () => {
      const columnsWithPrefixes = [
        'users.id',
        'orders.status',
        'products.name',
      ];
      // Act
      queryBuilder.select(columnsWithPrefixes);

      // Assert
      expect(queryBuilder['_select']).toBe(
        'users.id,orders.status,products.name',
      );
    });

    it('should not prefix SQL function expressions', () => {
      // Prefixing these would emit `test_table.COUNT(*)`, which Postgres reads as a
      // schema-qualified function call. The caller qualifies its own columns.
      const functionColumns = [
        'COUNT(*)',
        'MAX(price)',
        'LOWER(title)',
        'unaccent(addresses.city)',
      ];
      // Act
      queryBuilder.select(functionColumns);

      // Assert
      expect(queryBuilder['_select']).toBe(
        'COUNT(*),MAX(price),LOWER(title),unaccent(addresses.city)',
      );
    });

    it('should prefix plain columns that carry an alias', () => {
      const aliasedColumns = ['id AS user_id', 'name AS user_name'];
      // Act
      queryBuilder.select(aliasedColumns);

      // Assert
      expect(queryBuilder['_select']).toBe(
        `${TABLE_NAME}.id AS user_id,${TABLE_NAME}.name AS user_name`,
      );
    });

    it('should throw error for column names with more than 2 parts', () => {
      const invalidColumns = ['table.column.subcolumn', 'schema.table.column'];
      
      // Act & Assert
      expect(() => queryBuilder.select(invalidColumns[0])).toThrow(
        'Wrong column name: table.column.subcolumn',
      );
      
      // Reset query builder for second test
      queryBuilder['reset']();
      
      expect(() => queryBuilder.select(invalidColumns[1])).toThrow(
        'Wrong column name: schema.table.column',
      );
    });
  });

  describe('Where', () => {
    let queryBuilder: QueryBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    it('should add WHERE condition correctly', () => {
      // Act
      queryBuilder.where('id', '=', '1');

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(1);
      expect(queryBuilder['wheres'][0]).toEqual({
        column: 'id',
        operator: '=',
        position: 0,
        type: 'where',
        value: '1',
      });
      expect(queryBuilder['values']).toEqual(['1']);
    });

    describe('where(column, value) shorthand (default =)', () => {
      it('treats two arguments as equality like where(column, "=", value)', () => {
        queryBuilder.where('status', 'active');

        expect(queryBuilder['wheres']).toHaveLength(1);
        expect(queryBuilder['wheres'][0]).toEqual({
          column: 'status',
          operator: '=',
          position: 0,
          type: 'where',
          value: 'active',
        });
        expect(queryBuilder['values']).toEqual(['active']);
      });

      it('supports explicit operator with three arguments', () => {
        queryBuilder.where('status', '!=', 'deleted');

        expect(queryBuilder['wheres'][0]).toMatchObject({
          column: 'status',
          operator: '!=',
          value: 'deleted',
        });
        expect(queryBuilder['values']).toEqual(['deleted']);
      });

      it('uses three-arg form when arity is 3 even if value is undefined', () => {
        queryBuilder.where('score', '>', undefined);

        expect(queryBuilder['wheres'][0]).toMatchObject({
          column: 'score',
          operator: '>',
          value: undefined,
        });
        expect(queryBuilder['values']).toEqual([undefined]);
      });

      it('chains shorthand where with explicit operator', () => {
        queryBuilder.where('status', 'active').where('age', '>=', 18);

        expect(queryBuilder['wheres']).toHaveLength(2);
        expect(queryBuilder['wheres'][0]).toMatchObject({
          operator: '=',
          value: 'active',
        });
        expect(queryBuilder['wheres'][1]).toMatchObject({
          operator: '>=',
          value: 18,
        });
        expect(queryBuilder['values']).toEqual(['active', 18]);
      });

      it('orWhere two-arg form defaults to equality', () => {
        queryBuilder.where('id', 1).orWhere('role', 'admin');

        expect(queryBuilder['wheres']).toHaveLength(2);
        expect(queryBuilder['wheres'][0]?.type).toBe('where');
        expect(queryBuilder['wheres'][1]?.type).toBe('orWhere');
        expect(queryBuilder['wheres'][0]).toMatchObject({
          operator: '=',
          value: 1,
        });
        expect(queryBuilder['wheres'][1]).toMatchObject({
          operator: '=',
          value: 'admin',
        });
        expect(queryBuilder['values']).toEqual([1, 'admin']);
      });
    });

    it('should support method chaining for WHERE conditions', () => {
      // Act
      expect(queryBuilder['valuesPosition']).toBe(0);
      const result = queryBuilder
        .where('id', '=', '1')
        .where('status', '=', 'active');
      // Assert
      expect(result).toBe(queryBuilder);
      expect(queryBuilder['wheres']).toHaveLength(2);
      expect(queryBuilder['values']).toEqual(['1', 'active']);
      expect(queryBuilder['valuesPosition']).toBe(2);
    });

    it('should increment valuesPosition correctly', () => {
      // Act
      queryBuilder.where('id', '=', '1');
      queryBuilder.where('name', '=', 'test');

      // Assert
      expect(queryBuilder['valuesPosition']).toBe(2);
      expect(queryBuilder['wheres'][0]!.position).toBe(0);
      expect(queryBuilder['wheres'][1]!.position).toBe(1);
    });

    it('should handle OR WHERE conditions correctly', () => {
      // Act
      queryBuilder.orWhere('status', '=', 'active');
      queryBuilder.orWhere('status', '=', 'pending');

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(2);
      expect(queryBuilder['wheres'][0]?.type).toBe('where'); // First orWhere goes to wheres
      expect(queryBuilder['wheres'][1]?.type).toBe('orWhere');
      expect(queryBuilder['values']).toEqual(['active', 'pending']);
    });

    it('should handle OR WHERE when no WHERE conditions exist', () => {
      // Act
      queryBuilder.orWhere('status', '=', 'active');

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(1);
      expect(queryBuilder['wheres'][0]?.type).toBe('where'); // First orWhere goes to wheres when no wheres exist
      expect(queryBuilder['valuesPosition']).toBe(1);
    });

    it('should handle complex WHERE and OR WHERE combinations', () => {
      // Act
      queryBuilder.where('age', '>', '18');
      queryBuilder.where('country', '=', 'US');
      queryBuilder.orWhere('role', '=', 'admin');
      queryBuilder.orWhere('role', '=', 'moderator');

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(4);
      expect(queryBuilder['wheres'][0]?.type).toBe('where');
      expect(queryBuilder['wheres'][1]?.type).toBe('where');
      expect(queryBuilder['wheres'][2]?.type).toBe('orWhere');
      expect(queryBuilder['wheres'][3]?.type).toBe('orWhere');
      expect(queryBuilder['values']).toEqual([
        '18',
        'US',
        'admin',
        'moderator',
      ]);
      expect(queryBuilder['valuesPosition']).toBe(4);
    });

    it('should handle different WHERE operators', () => {
      // Act
      queryBuilder.where('id', '>', '0');
      queryBuilder.where('status', '!=', 'deleted');
      queryBuilder.where('created_at', '>=', '2023-01-01');
      queryBuilder.where('price', '<', '100.00');
      queryBuilder.where('category', 'LIKE', '%tech%');

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(5);
      expect(queryBuilder['values']).toEqual([
        '0',
        'deleted',
        '2023-01-01',
        '100.00',
        '%tech%',
      ]);
      expect(queryBuilder['valuesPosition']).toBe(5);
    });

    it('should handle various data types in WHERE conditions', () => {
      // Act
      queryBuilder.orWhere('deleted_at', 'IS', null);
      queryBuilder.orWhere('age', '>=', 18);
      queryBuilder.orWhere('score', '>', 85.5);
      queryBuilder.where('email', 'LIKE', '%@example.com');
      queryBuilder.whereIn('status', ['active', 'pending', 'review']);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(5);
      expect(queryBuilder['values']).toEqual([
        18,
        85.5,
        '%@example.com',
        'active',
        'pending',
        'review',
      ]);
      expect(queryBuilder['valuesPosition']).toBe(6);
    });

    it('should handle complex table and column references', () => {
      // Act
      queryBuilder.where('users.id', '=', '123');
      queryBuilder.orWhereIn('orders.status', ['pending', 'processing']);
      queryBuilder.orWhere('products.category_id', '=', '5');

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(3);
      expect(queryBuilder['values']).toEqual([
        '123',
        'pending',
        'processing',
        '5',
      ]);
      expect(queryBuilder['valuesPosition']).toBe(4);
    });

    it('should handle method chaining with complex conditions', () => {
      // Act
      const result = queryBuilder
        .where('status', '=', 'active')
        .where('age', '>=', '18')
        .orWhere('role', '=', 'admin')
        .where('country', '=', 'US')
        .orWhere('subscription', '=', 'premium');

      // Assert
      expect(result).toBe(queryBuilder);
      expect(queryBuilder['wheres']).toHaveLength(5);
      expect(queryBuilder['values']).toEqual([
        'active',
        '18',
        'admin',
        'US',
        'premium',
      ]);
      expect(queryBuilder['valuesPosition']).toBe(5);
    });
  });

  describe('whereGroup', () => {
    let queryBuilder: QueryBuilder;

    beforeEach(async () => {
      const { initClient } = (await import('../client'));
      await initClient(testConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    it('should group WHERE conditions with parentheses', () => {
      // Act
      queryBuilder.whereGroup([
        ['name', 'LIKE', '%John%', 'where'],
        ['email', 'LIKE', '%@example.com', 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(2);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        column: 'name',
        operator: 'LIKE',
        type: 'where',
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][1]).toMatchObject({
        column: 'email',
        operator: 'LIKE',
        type: 'orWhere',
        endWhereGroup: true,
      });
      expect(queryBuilder['values']).toEqual(['%John%', '%@example.com']);
    });

    it('should handle single condition in whereGroup', () => {
      // Act
      queryBuilder.whereGroup([['status', '=', 'active', 'where']]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(1);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        column: 'status',
        operator: '=',
        type: 'where',
        startWhereGroup: true,
        endWhereGroup: true,
      });
      expect(queryBuilder['values']).toEqual(['active']);
    });

    it('should handle whereGroup with IN operator', () => {
      // Act
      queryBuilder.whereGroup([
        ['status', 'IN', ['active', 'pending'], 'where'],
        ['role', '=', 'admin', 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(2);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        column: 'status',
        operator: 'IN',
        type: 'where',
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][1]).toMatchObject({
        column: 'role',
        operator: '=',
        type: 'orWhere',
        endWhereGroup: true,
      });
      expect(queryBuilder['values']).toEqual(['active', 'pending', 'admin']);
    });

    it('should handle whereGroup with NOT IN operator', () => {
      // Act
      queryBuilder.whereGroup([
        ['status', 'NOT IN', ['deleted', 'archived'], 'where'],
        ['name', 'LIKE', '%test%', 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(2);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        column: 'status',
        operator: 'NOT IN',
        type: 'where',
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][1]).toMatchObject({
        column: 'name',
        operator: 'LIKE',
        type: 'orWhere',
        endWhereGroup: true,
      });
      expect(queryBuilder['values']).toEqual(['deleted', 'archived', '%test%']);
    });

    it('should handle multiple whereGroup calls', () => {
      // Act
      queryBuilder.where('age', '>=', '18');
      queryBuilder.whereGroup([
        ['name', 'LIKE', '%John%', 'where'],
        ['email', 'LIKE', '%@example.com', 'orWhere'],
      ]);
      queryBuilder.whereGroup([
        ['city', '=', 'NYC', 'where'],
        ['city', '=', 'LA', 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(5);
      // First regular where
      expect(queryBuilder['wheres'][0]).toMatchObject({
        column: 'age',
        type: 'where',
      });
      // First group
      expect(queryBuilder['wheres'][1]).toMatchObject({
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][2]).toMatchObject({
        endWhereGroup: true,
      });
      // Second group
      expect(queryBuilder['wheres'][3]).toMatchObject({
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][4]).toMatchObject({
        endWhereGroup: true,
      });
    });

    it('should handle whereGroup with various operators', () => {
      // Act
      queryBuilder.whereGroup([
        ['id', '>', '0', 'where'],
        ['age', '>=', '18', 'where'],
        ['status', '!=', 'deleted', 'orWhere'],
        ['name', 'LIKE', '%test%', 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(4);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        operator: '>',
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][3]).toMatchObject({
        operator: 'LIKE',
        endWhereGroup: true,
      });
      expect(queryBuilder['values']).toEqual(['0', '18', 'deleted', '%test%']);
    });

    it('should handle whereGroup with null values', () => {
      // Act
      queryBuilder.whereGroup([
        ['deleted_at', 'IS', null, 'where'],
        ['archived_at', 'IS NOT', null, 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(2);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        operator: 'IS',
        value: null,
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][1]).toMatchObject({
        operator: 'IS NOT',
        value: null,
        endWhereGroup: true,
      });
      // Null values should not be added to values array
      expect(queryBuilder['values']).toEqual([]);
    });

    it('should handle whereGroup with table-qualified columns', () => {
      // Act
      queryBuilder.whereGroup([
        ['users.id', '=', '123', 'where'],
        ['orders.status', '=', 'pending', 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(2);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        column: 'users.id',
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][1]).toMatchObject({
        column: 'orders.status',
        endWhereGroup: true,
      });
    });

    it('should handle empty whereGroup array', () => {
      // Act
      queryBuilder.whereGroup([]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(0);
      expect(queryBuilder['values']).toEqual([]);
    });

    it('should handle whereGroup with mixed IN and regular conditions', () => {
      // Act
      queryBuilder.whereGroup([
        ['status', 'IN', ['active', 'pending', 'review'], 'where'],
        ['priority', '>', '5', 'where'],
        ['category', 'NOT IN', ['archived', 'deleted'], 'where'],
        ['name', 'LIKE', '%urgent%', 'orWhere'],
      ]);

      // Assert
      expect(queryBuilder['wheres']).toHaveLength(4);
      expect(queryBuilder['wheres'][0]).toMatchObject({
        operator: 'IN',
        startWhereGroup: true,
      });
      expect(queryBuilder['wheres'][3]).toMatchObject({
        operator: 'LIKE',
        endWhereGroup: true,
      });
      expect(queryBuilder['values']).toEqual([
        'active',
        'pending',
        'review',
        '5',
        'archived',
        'deleted',
        '%urgent%',
      ]);
    });
  });

  describe('buildWhereQuery', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;

    beforeEach(async () => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    it('should build WHERE query with correct parameter placeholder', async () => {
      await initClient(postgresConfig);
      // Arrange
      const where: WhereCondition = {
        column: 'id',
        operator: '=',
        position: 0,
        type: 'where',
        value: 'test@example.com',
      };

      // Act
      const result = queryBuilder['buildWhereQuery'](where);

      // Assert
      expect(result).toBe(`${TABLE_NAME}.id = $1`);
    });

    it('should build WHERE query with table-qualified column names', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      const where: WhereCondition = {
        column: 'users.id',
        operator: '=',
        position: 2,
        type: 'where',
        value: 'test@example.com',
      };
      expect(queryBuilder['buildWhereQuery'](where)).toBe(
        `users.id = $3`,
      );
    });

    it('should not table-prefix a SQL expression used as a column', async () => {
      // Regression: `LOWER(TRIM(title))` used to render as
      // `test_table.LOWER(TRIM(title))`, which Postgres parses as a schema-qualified
      // function call and rejects with `schema "test_table" does not exist`.
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      const where: WhereCondition = {
        column: 'LOWER(TRIM(test_table.title))',
        operator: '=',
        position: 0,
        type: 'where',
        value: 'my work',
      };

      const result = queryBuilder['buildWhereQuery'](where);

      expect(result).toBe('LOWER(TRIM(test_table.title)) = $1');
      expect(result).not.toContain(`${TABLE_NAME}.LOWER`);
    });

    it('should build a case-insensitive uniqueness query without prefixing the expression', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder
        .where('LOWER(TRIM(test_table.title))', '=', 'my work')
        .where('user_id', '=', 1);
      queryBuilder['buildSelectQuery']();

      expect(queryBuilder['query'].replace(/\s+/g, ' ')).toContain(
        'WHERE LOWER(TRIM(test_table.title)) = $1 AND test_table.user_id = $2',
      );
      expect(queryBuilder['query']).not.toContain(`${TABLE_NAME}.LOWER`);
    });

    it('should handle all operators correctly', async () => {
      const operators: Array<SqlClauseWithoutIn> = [
        '=',
        '>',
        '<',
        '>=',
        '<=',
        '!=',
        'LIKE',
        'IS',
        'IS NOT',
      ];

      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      operators.forEach((operator, index) => {
        const where: WhereCondition = {
          column: 'age',
          operator,
          position: index,
          type: 'where',
          value: 'test@example.com',
        };
        const result = queryBuilder['buildWhereQuery'](where);
        expect(result).toBe(`${TABLE_NAME}.age ${operator} $${index + 1}`);
      });
    });

    it('should handle complex column names and edge cases', () => {
      // Test complex column names
      const where: WhereCondition = {
        column: 'user_profile.first_name',
        operator: 'LIKE',
        position: 4,
        type: 'where',
        value: 'test@example.com',
      };
      expect(queryBuilder['buildWhereQuery'](where)).toBe(
        `user_profile.first_name LIKE $5`,
      );

      // Test large position values
      const whereLarge: WhereCondition = {
        column: 'email',
        operator: 'LIKE',
        position: 999,
        type: 'where',
        value: 'test@example.com',
      };
      expect(queryBuilder['buildWhereQuery'](whereLarge)).toBe(
        `${TABLE_NAME}.email LIKE $1000`,
      );
    });
  });

  describe('buildSelectQuery', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;

    beforeEach(async () => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    afterEach(() => {
      queryBuilder['reset']();
    });

    it('should build basic SELECT query', () => {
      // Arrange
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(`SELECT * FROM ${TABLE_NAME}`);
    });

    it('should build SELECT query with specific columns', () => {
      // Arrange
      const targetQuery = `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email,foreignTable.id FROM ${TABLE_NAME}`;
      queryBuilder.select('id,name,email, foreignTable.id');
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build SELECT query with joins', () => {
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id`;
      // Arrange
      queryBuilder.join('user_id', 'users', 'id');
      queryBuilder['buildSelectQuery']();
      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build SELECT query with multiple joins and columns', () => {
      const targetQuery = `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email,users.id,user_extra_data.id FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id \nLEFT JOIN user_extra_data ON user_extra_data.id = ${TABLE_NAME}.user_id`;
      // Arrange
      queryBuilder
        .select('id,name,email,users.id,user_extra_data.id')
        .join('user_id', 'users', 'id')
        .join('user_id', 'user_extra_data', 'id', 'LEFT');

      queryBuilder['buildSelectQuery']();
      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build SELECT query with chained joins (join table referencing another joined table)', () => {
      // This tests the scenario where tableC joins on tableB (which was joined from tableA)
      // Example: SELECT FROM test_table 
      //          INNER JOIN users ON users.id = test_table.user_id
      //          LEFT JOIN addresses ON addresses.id = users.address_id
      const targetQuery = `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name,users.id,users.address_id,addresses.city FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id \nLEFT JOIN addresses ON addresses.id = users.address_id`;
      // Arrange
      queryBuilder
        .select('id,name,users.id,users.address_id,addresses.city')
        .join('user_id', 'users', 'id')
        .join('users.address_id', 'addresses', 'id', 'LEFT');

      queryBuilder['buildSelectQuery']();
      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build SELECT query with multiple chained joins across different tables', () => {
      // This tests a more complex scenario with 3 levels of chained joins:
      // test_table -> projects -> clients -> addresses
      const targetQuery = `SELECT ${TABLE_NAME}.id,projects.id,clients.name,addresses.city FROM ${TABLE_NAME} \nINNER JOIN projects ON projects.id = ${TABLE_NAME}.project_id \nINNER JOIN clients ON clients.id = projects.client_id \nLEFT JOIN addresses ON addresses.id = clients.address_id`;
      // Arrange
      queryBuilder
        .select('id,projects.id,clients.name,addresses.city')
        .join('project_id', 'projects', 'id')
        .join('projects.client_id', 'clients', 'id')
        .join('clients.address_id', 'addresses', 'id', 'LEFT');

      queryBuilder['buildSelectQuery']();
      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build SELECT query with chained joins and WHERE conditions on joined tables', async () => {
      await initClient(postgresConfig);
      // This tests chained joins with WHERE conditions filtering on the chained joined tables
      const targetQuery = `SELECT ${TABLE_NAME}.id,projects.id,clients.name,addresses.city FROM ${TABLE_NAME} \nINNER JOIN projects ON projects.id = ${TABLE_NAME}.project_id \nINNER JOIN clients ON clients.id = projects.client_id \nLEFT JOIN addresses ON addresses.id = clients.address_id \nWHERE projects.status = $1 \nAND clients.name LIKE $2 \nAND addresses.city IN ($3,$4)`;
      // Arrange
      queryBuilder
        .select('id,projects.id,clients.name,addresses.city')
        .join('project_id', 'projects', 'id')
        .join('projects.client_id', 'clients', 'id')
        .join('clients.address_id', 'addresses', 'id', 'LEFT')
        .where('projects.status', '=', 'active')
        .where('clients.name', 'LIKE', '%John%')
        .whereIn('addresses.city', ['NYC', 'LA']);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['valuesPosition']).toBe(4);
      expect(queryBuilder['values']).toEqual(['active', '%John%', 'NYC', 'LA']);
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build complex SELECT query with joins, columns, and WHERE conditions', async () => {
      await initClient(postgresConfig);
      const targetQuery = `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email,users.id,user_extra_data.id FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id \nLEFT JOIN user_extra_data ON user_extra_data.id = ${TABLE_NAME}.user_id \nWHERE users.id LIKE $1 \nOR users.id IS NOT NULL \nAND user_extra_data.id IN ($2,$3) \nAND user_extra_data.id = $4 \nOR user_extra_data.id = $5 \nOR user_extra_data.id IN ($6,$7)`;

      // Arrange
      queryBuilder
        .select('id,name,email,users.id,user_extra_data.id')
        .join('user_id', 'users', 'id')
        .join('user_id', 'user_extra_data', 'id', 'LEFT')
        .where('users.id', 'LIKE', '%1%')
        .orWhere('users.id', 'IS NOT', null)
        .whereIn('user_extra_data.id', [2, 3])
        .where('user_extra_data.id', '=', 4)
        .orWhere('user_extra_data.id', '=', 5)
        .orWhereIn('user_extra_data.id', [6, 7]);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['valuesPosition']).toBe(7);
      expect(queryBuilder['values']).toEqual(['%1%', 2, 3, 4, 5, 6, 7]);
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build SELECT query with LIMIT clause', () => {
      // Arrange
      queryBuilder.limit(10);
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(`SELECT * FROM ${TABLE_NAME} \nLIMIT 10`);
    });

    it('should build SELECT query with OFFSET clause', () => {
      // Arrange
      queryBuilder.offset(5);
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(`SELECT * FROM ${TABLE_NAME} \nOFFSET 5`);
    });

    it('should build SELECT query with GROUP BY before ORDER BY', () => {
      queryBuilder.rawSelect('folder_id, COUNT(*) AS n').groupBy('folder_id').orderBy('folder_id', 'ASC');
      queryBuilder['buildSelectQuery']();

      expect(queryBuilder['query']).toBe(
        `SELECT folder_id, COUNT(*) AS n FROM ${TABLE_NAME} 
GROUP BY ${TABLE_NAME}.folder_id 
ORDER BY ${TABLE_NAME}.folder_id ASC`,
      );
    });

    it('should build SELECT query with ORDER BY clause', () => {
      // Arrange
      queryBuilder.orderBy('name', 'ASC');
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(`SELECT * FROM ${TABLE_NAME} \nORDER BY ${TABLE_NAME}.name ASC`);
    });

    it('should build SELECT query with ORDER BY DESC clause', () => {
      // Arrange
      queryBuilder.orderBy('created_at', 'DESC');
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(`SELECT * FROM ${TABLE_NAME} \nORDER BY ${TABLE_NAME}.created_at DESC`);
    });

    it.each(['FIRST', 'LAST'] as const)(
      'should place NULLs %s with the native Postgres clause',
      (nulls) => {
        queryBuilder.orderBy('seo_generated_at', 'ASC', { nulls });
        queryBuilder['buildSelectQuery']();

        expect(queryBuilder['query']).toBe(
          `SELECT * FROM ${TABLE_NAME} \nORDER BY ${TABLE_NAME}.seo_generated_at ASC NULLS ${nulls}`,
        );
      },
    );

    it('should keep NULL placement per term when chaining ORDER BY clauses', () => {
      queryBuilder.orderBy('seo_generated_at', 'DESC', { nulls: 'LAST' });
      queryBuilder.orderBy('id', 'DESC');
      queryBuilder['buildSelectQuery']();

      expect(queryBuilder['query']).toBe(
        `SELECT * FROM ${TABLE_NAME} \nORDER BY ${TABLE_NAME}.seo_generated_at DESC NULLS LAST, ${TABLE_NAME}.id DESC`,
      );
    });

    it.each([
      ['FIRST', 'DESC'],
      ['LAST', 'ASC'],
    ] as const)(
      'should emulate NULLS %s on MySQL with an IS NULL sort key',
      async (nulls, isNullOrder) => {
        await initClient({ ...postgresConfig, port: 3306, client: 'mysql' });
        const mysqlBuilder = new QueryBuilder(TABLE_NAME);
        mysqlBuilder.orderBy('seo_generated_at', 'DESC', { nulls });
        mysqlBuilder['buildSelectQuery']();

        expect(mysqlBuilder['query']).toBe(
          `SELECT * FROM ${TABLE_NAME} \nORDER BY ${TABLE_NAME}.seo_generated_at IS NULL ${isNullOrder}, ${TABLE_NAME}.seo_generated_at DESC`,
        );
      },
    );

    it('should build SELECT query with multiple ORDER BY clauses', () => {
      // Arrange
      queryBuilder.orderBy('created_at', 'DESC');
      queryBuilder.orderBy('id', 'ASC');
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(`SELECT * FROM ${TABLE_NAME} \nORDER BY ${TABLE_NAME}.created_at DESC, ${TABLE_NAME}.id ASC`);
    });

    it('should build SELECT query with LIMIT, OFFSET, and ORDER BY clauses', () => {
      // Arrange
      queryBuilder
        .orderBy('name', 'ASC')
        .limit(10)
        .offset(5);
      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(`SELECT * FROM ${TABLE_NAME} \nORDER BY ${TABLE_NAME}.name ASC \nLIMIT 10 \nOFFSET 5`);
    });

    it('should build complete SELECT query with all clauses', () => {
      // Arrange
      const targetQuery = `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email,users.id,user_extra_data.id FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id \nLEFT JOIN user_extra_data ON user_extra_data.id = ${TABLE_NAME}.user_id \nWHERE users.id LIKE $1 \nOR users.id IS NOT NULL \nAND orders.id IN ($2,$3) \nAND orders.id = $4 \nOR orders.id = $5 \nOR orders.id IN ($6,$7) \nORDER BY ${TABLE_NAME}.name ASC \nLIMIT 10 \nOFFSET 5`;

      queryBuilder
        .select('id,name,email,users.id,user_extra_data.id')
        .join('user_id', 'users', 'id')
        .join('user_id', 'user_extra_data', 'id', 'LEFT')
        .where('users.id', 'LIKE', '%1%')
        .orWhere('users.id', 'IS NOT', null)
        .whereIn('orders.id', [2, 3])
        .where('orders.id', '=', 4)
        .orWhere('orders.id', '=', 5)
        .orWhereIn('orders.id', [6, 7])
        .orderBy('name', 'ASC')
        .limit(10)
        .offset(5);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['valuesPosition']).toBe(7);
      expect(queryBuilder['values']).toEqual(['%1%', 2, 3, 4, 5, 6, 7]);
      expect(queryBuilder['query']).toBe(targetQuery);
    });

    it('should build SELECT query with whereGroup for proper parentheses', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.language_code = $1 \nAND (${TABLE_NAME}.name ILIKE $2 \nOR ${TABLE_NAME}.tags ILIKE $3 \nOR ${TABLE_NAME}.tr_name ILIKE $4)`;

      queryBuilder
        .where('language_code', '=', 'EN')
        .whereGroup([
          ['name', 'ILIKE', '%photo%', 'where'],
          ['tags', 'ILIKE', '%photo%', 'orWhere'],
          ['tr_name', 'ILIKE', '%photo%', 'orWhere'],
        ]);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['EN', '%photo%', '%photo%', '%photo%']);
    });

    it('should build SELECT query with multiple whereGroup calls', () => {
      // Arrange  
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1 \nAND (${TABLE_NAME}.name LIKE $2 \nOR ${TABLE_NAME}.email LIKE $3) \nOR (${TABLE_NAME}.city = $4 \nOR ${TABLE_NAME}.country = $5)`;

      queryBuilder.where('status', '=', 'active');
      queryBuilder.whereGroup([
        ['name', 'LIKE', '%John%', 'where'],
        ['email', 'LIKE', '%@example.com', 'orWhere'],
      ]);
      queryBuilder.whereGroup([
        ['city', '=', 'NYC', 'orWhere'],
        ['country', '=', 'USA', 'orWhere'],
      ]);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['active', '%John%', '%@example.com', 'NYC', 'USA']);
    });

    it('should build SELECT query with whereGroup containing IN operator', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.user_id = $1 \nAND (${TABLE_NAME}.status IN ($2,$3,$4) \nOR ${TABLE_NAME}.priority > $5)`;

      queryBuilder
        .where('user_id', '=', 123)
        .whereGroup([
          ['status', 'IN', ['active', 'pending', 'review'], 'where'],
          ['priority', '>', 5, 'orWhere'],
        ]);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual([123, 'active', 'pending', 'review', 5]);
    });

    it('should build SELECT query with whereGroup and joins', () => {
      // Arrange
      const targetQuery = `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name,users.email FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id \nWHERE ${TABLE_NAME}.active = $1 \nAND (${TABLE_NAME}.name LIKE $2 \nOR users.email LIKE $3)`;

      queryBuilder
        .select('id,name,users.email')
        .join('user_id', 'users', 'id')
        .where('active', '=', true)
        .whereGroup([
          ['name', 'LIKE', '%test%', 'where'],
          ['users.email', 'LIKE', '%@test.com', 'orWhere'],
        ]);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual([true, '%test%', '%@test.com']);
    });

    it('should build SELECT query with whereGroup containing null values', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE (${TABLE_NAME}.deleted_at IS NULL \nOR ${TABLE_NAME}.archived_at IS NULL) \nAND ${TABLE_NAME}.status = $1`;

      queryBuilder.whereGroup([
        ['deleted_at', 'IS', null, 'where'],
        ['archived_at', 'IS', null, 'orWhere'],
      ]);
      queryBuilder.where('status', '=', 'active');

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['active']);
    });

    it('should build SELECT query with nested whereGroup logic', () => {
      // Arrange - Simulates: WHERE age >= 18 AND (role = 'admin' OR role = 'moderator') AND (city = 'NYC' OR city = 'LA')
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.age >= $1 \nAND (${TABLE_NAME}.role = $2 \nOR ${TABLE_NAME}.role = $3) \nAND (${TABLE_NAME}.city = $4 \nOR ${TABLE_NAME}.city = $5)`;

      queryBuilder.where('age', '>=', 18);
      queryBuilder.whereGroup([
        ['role', '=', 'admin', 'where'],
        ['role', '=', 'moderator', 'orWhere'],
      ]);
      queryBuilder.whereGroup([
        ['city', '=', 'NYC', 'where'],
        ['city', '=', 'LA', 'orWhere'],
      ]);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual([18, 'admin', 'moderator', 'NYC', 'LA']);
    });

    it('should build SELECT query with whereNotIn', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status NOT IN ($1,$2,$3)`;

      queryBuilder.whereNotIn('status', ['deleted', 'archived', 'banned']);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['deleted', 'archived', 'banned']);
      expect(queryBuilder['valuesPosition']).toBe(3);
    });

    it('should build SELECT query with whereNotIn and other WHERE conditions', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status NOT IN ($1,$2) \nAND ${TABLE_NAME}.age >= $3 \nAND ${TABLE_NAME}.country = $4`;

      queryBuilder
        .whereNotIn('status', ['deleted', 'archived'])
        .where('age', '>=', 18)
        .where('country', '=', 'US');

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['deleted', 'archived', 18, 'US']);
      expect(queryBuilder['valuesPosition']).toBe(4);
    });

    it('should build SELECT query with orWhereNotIn', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.category = $1 \nOR ${TABLE_NAME}.status NOT IN ($2,$3,$4)`;

      queryBuilder
        .where('category', '=', 'tech')
        .orWhereNotIn('status', ['deleted', 'archived', 'banned']);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['tech', 'deleted', 'archived', 'banned']);
      expect(queryBuilder['valuesPosition']).toBe(4);
    });

    it('should build complex SELECT query with whereIn, whereNotIn, and orWhereNotIn', () => {
      // Arrange
      const targetQuery = `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.category IN ($1,$2) \nAND ${TABLE_NAME}.status NOT IN ($3,$4) \nAND ${TABLE_NAME}.age >= $5 \nOR ${TABLE_NAME}.role NOT IN ($6,$7,$8)`;

      queryBuilder
        .select('id,name')
        .whereIn('category', ['tech', 'science'])
        .whereNotIn('status', ['deleted', 'archived'])
        .where('age', '>=', 18)
        .orWhereNotIn('role', ['banned', 'suspended', 'inactive']);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['tech', 'science', 'deleted', 'archived', 18, 'banned', 'suspended', 'inactive']);
      expect(queryBuilder['valuesPosition']).toBe(8);
    });

    it('should build SELECT query with whereGroup containing NOT IN operator', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.user_id = $1 \nAND (${TABLE_NAME}.status NOT IN ($2,$3,$4) \nOR ${TABLE_NAME}.priority > $5)`;

      queryBuilder
        .where('user_id', '=', 123)
        .whereGroup([
          ['status', 'NOT IN', ['deleted', 'archived', 'banned'], 'where'],
          ['priority', '>', 5, 'orWhere'],
        ]);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual([123, 'deleted', 'archived', 'banned', 5]);
    });

    it('should build SELECT query with table-qualified columns in whereNotIn', () => {
      // Arrange
      const targetQuery = `SELECT * FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id \nWHERE users.status NOT IN ($1,$2)`;

      queryBuilder
        .join('user_id', 'users', 'id')
        .whereNotIn('users.status', ['deleted', 'banned']);

      queryBuilder['buildSelectQuery']();

      // Assert
      expect(queryBuilder['query']).toBe(targetQuery);
      expect(queryBuilder['values']).toEqual(['deleted', 'banned']);
    });
  });

  describe('buildInsertQuery', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;
    beforeEach(() => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
    });

    it('should set INSERT query with correct parameter placeholders', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email', 'age'];
      const values = ['John', 'john@example.com', 25];

      queryBuilder['buildInsertQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name,email,age) VALUES ($1,$2,$3)`,
      );
    });

    it('should handle single column and value', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John'];

      queryBuilder['buildInsertQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name) VALUES ($1)`,
      );
    });

    it('should handle various data types in values', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'age', 'active', 'created_at', 'score'];
      const values = ['John', 25, true, new Date('2023-01-01'), 85.5];

      queryBuilder['buildInsertQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name,age,active,created_at,score) VALUES ($1,$2,$3,$4,$5)`,
      );
    });

    it('should handle null values', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      queryBuilder['buildInsertQuery'](['name', 'email', 'phone'], ['John', null, '123-456-7890']);
      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name,email,phone) VALUES ($1,NULL,$2)`,
      );

      queryBuilder['buildInsertQuery'](['name', 'email', 'phone'], [null, null, '123-456-7890']);
      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name,email,phone) VALUES (NULL,NULL,$1)`,
      );
      queryBuilder['buildInsertQuery'](['name', 'email', 'phone'], [null, null, null]);
      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name,email,phone) VALUES (NULL,NULL,NULL)`,
      );
      queryBuilder['buildInsertQuery'](['name', 'email', 'phone', 'address'], [null, 'john@example.com',null, '123 Main St']);
      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name,email,phone,address) VALUES (NULL,$1,NULL,$2)`,
      );
    });

    it('should handle empty strings and special characters', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'description', 'code'];
      const values = ['', 'Special chars: !@#$%^&*()', 'ABC-123_xyz'];

      queryBuilder['buildInsertQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name,description,code) VALUES ($1,$2,$3)`,
      );
    });

    it('should handle table-qualified column names', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['users.name', 'users.email', 'orders.status'];
      const values = ['John', 'john@example.com', 'pending'];

      queryBuilder['buildInsertQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (users.name,users.email,orders.status) VALUES ($1,$2,$3)`,
      );
    });

    it('should throw error when columns and values length mismatch', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email'];
      const values = ['John']; // Missing one value

      expect(() => queryBuilder['buildInsertQuery'](columns, values)).toThrow(
        'Columns and values must have the same length',
      );
    });

    it('should throw error when values length exceeds columns length', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John', 'john@example.com']; // Extra value

      expect(() => queryBuilder['buildInsertQuery'](columns, values)).toThrow(
        'Columns and values must have the same length',
      );
    });

    it('should throw error when incompatible operations exist before insert', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      // Add incompatible operations
      queryBuilder.select(['id', 'name']);
      queryBuilder.where('id', '=', 1);

      expect(queryBuilder['operationsChain']).toEqual(['select', 'where']);
      const columns = ['name'];
      const values = ['John'];

      expect(() => queryBuilder['buildInsertQuery'](columns, values)).toThrow(
        'Method chaining not allowed before insert, you can only chain operations: ',
      );
    });

    it('should allow insert when no operations exist', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John'];

      expect(() =>
        queryBuilder['buildInsertQuery'](columns, values),
      ).not.toThrow();
      expect(queryBuilder['query']).toBe(
        `INSERT INTO ${TABLE_NAME} (name) VALUES ($1)`,
      );
    });

    it('should handle large number of columns and values', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = Array.from({ length: 10 }, (_, i) => `col${i + 1}`);
      const values = Array.from({ length: 10 }, (_, i) => `value${i + 1}`);

      queryBuilder['buildInsertQuery'](columns, values);

      expect(queryBuilder['query']).toContain(
        'col1,col2,col3,col4,col5,col6,col7,col8,col9,col10',
      );
      expect(queryBuilder['query']).toContain('$1,$2,$3,$4,$5,$6,$7,$8,$9,$10');
    });

    it('should throw error for empty columns and values arrays', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns: string[] = [];
      const values: any[] = [];

      expect(() => queryBuilder['buildInsertQuery'](columns, values)).toThrow(
        'Columns and values must have the same length and greater than 1',
      );
    });
  });

  describe('buildUpdateQuery', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;

    beforeEach(() => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
    });

    it('should set UPDATE query with correct parameter placeholders', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email', 'age'];
      const values = ['John', 'john@example.com', 25];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1,email = $2,age = $3 \nWHERE ${TABLE_NAME}.id = $4`,
      );
    });

    it('should handle single column and value update', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John'];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.id = $2`,
      );
    });

    it('should handle various data types in values', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'age', 'active', 'created_at', 'score'];
      const values = ['John', 25, true, new Date('2023-01-01'), 85.5];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1,age = $2,active = $3,created_at = $4,score = $5 \nWHERE ${TABLE_NAME}.id = $6`,
      );
    });

    it('should handle null values', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email', 'phone'];
      const values = ['John', null, '123-456-7890'];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1,email = NULL,phone = $2 \nWHERE ${TABLE_NAME}.id = $3`,
      );
    });

    it('should handle multiple null values in update', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email', 'phone', 'address', 'notes'];
      const values = [null, null, '123-456-7890', null, 'Some notes'];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = NULL,email = NULL,phone = $1,address = NULL,notes = $2 \nWHERE ${TABLE_NAME}.id = $3`,
      );
    });

    it('should handle all null values in update', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email', 'phone'];
      const values = [null, null, null];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = NULL,email = NULL,phone = NULL \nWHERE ${TABLE_NAME}.id = $1`,
      );
    });

    it('should handle null values with mixed data types', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'age', 'active', 'score', 'created_at'];
      const values = [null, 25, null, 95.5, null];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = NULL,age = $1,active = NULL,score = $2,created_at = NULL \nWHERE ${TABLE_NAME}.id = $3`,
      );
    });

    it('should handle null values in WHERE conditions', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email'];
      const values = ['John', 'john@example.com'];

      queryBuilder.where('deleted_at', 'IS', null);
      queryBuilder.where('updated_at', 'IS', null);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1,email = $2 \nWHERE ${TABLE_NAME}.deleted_at IS NULL \nAND ${TABLE_NAME}.updated_at IS NULL`,
      );
    });

    it('should handle null values with OR conditions', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['status'];
      const values = ['inactive'];

      queryBuilder.where('deleted_at', 'IS', null);
      queryBuilder.orWhere('archived_at', 'IS', null);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET status = $1 \nWHERE ${TABLE_NAME}.deleted_at IS NULL \nOR ${TABLE_NAME}.archived_at IS NULL`,
      );
    });

    it('should handle empty strings and special characters', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'description', 'code'];
      const values = ['', 'Special chars: !@#$%^&*()', 'ABC-123_xyz'];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1,description = $2,code = $3 \nWHERE ${TABLE_NAME}.id = $4`,
      );
    });

    it('should handle table-qualified column names', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['users.name', 'users.email', 'orders.status'];
      const values = ['John', 'john@example.com', 'pending'];

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET users.name = $1,users.email = $2,orders.status = $3 \nWHERE ${TABLE_NAME}.id = $4`,
      );
    });

    it('should handle multiple WHERE conditions', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email'];
      const values = ['John', 'john@example.com'];

      queryBuilder.where('id', '=', 1);
      queryBuilder.where('status', '=', 'active');
      queryBuilder.orWhere('role', '=', 'admin');
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1,email = $2 \nWHERE ${TABLE_NAME}.id = $3 \nAND ${TABLE_NAME}.status = $4 \nOR ${TABLE_NAME}.role = $5`,
      );
    });

    it('should throw error when columns and values length mismatch', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name', 'email'];
      const values = ['John']; // Missing one value

      queryBuilder.where('id', '=', 1);

      expect(() => queryBuilder['buildUpdateQuery'](columns, values)).toThrow(
        'Columns and values must have the same length',
      );
    });

    it('should throw error when values length exceeds columns length', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John', 'john@example.com']; // Extra value

      queryBuilder.where('id', '=', 1);

      expect(() => queryBuilder['buildUpdateQuery'](columns, values)).toThrow(
        'Columns and values must have the same length',
      );
    });

    it('should throw error when incompatible operations exist before update', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.select(['id', 'name']);
      queryBuilder.where('id', '=', 1);

      const columns = ['name'];
      const values = ['John'];

      expect(() => queryBuilder['buildUpdateQuery'](columns, values)).not.toThrow();
      expect(queryBuilder['operationsChain']).not.toContain('select');
      expect(queryBuilder['_select']).toBe('*');
    });

    it('should allow update when only where operations exist', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John'];

      queryBuilder.where('id', '=', 1);
      queryBuilder.orWhere('status', '=', 'active');

      expect(() =>
        queryBuilder['buildUpdateQuery'](columns, values),
      ).not.toThrow();
      expect(queryBuilder['query']).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.id = $2 \nOR ${TABLE_NAME}.status = $3`,
      );
    });

    it('should throw error when no WHERE clause exists and allowUpdateWithoutWhere is false', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John'];

      expect(() => queryBuilder['buildUpdateQuery'](columns, values)).toThrow(
        QueryBuilderOperationNotAllowedException,
      );
    });

    it('should allow update without WHERE when allowUpdateWithoutWhere is true', async () => {
      const configWithAllowUpdate = {
        ...postgresConfig,
        settings: { allowUpdateWithoutWhere: true },
      };

      await initClient(configWithAllowUpdate);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = ['name'];
      const values = ['John'];

      expect(() =>
        queryBuilder['buildUpdateQuery'](columns, values),
      ).not.toThrow();
      expect(queryBuilder['query']).toBe(`UPDATE ${TABLE_NAME} SET name = $1`);
    });

    it('should handle large number of columns and values', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns = Array.from({ length: 5 }, (_, i) => `col${i + 1}`);
      const values = Array.from({ length: 5 }, (_, i) => `value${i + 1}`);

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildUpdateQuery'](columns, values);

      expect(queryBuilder['query']).toContain(
        'col1 = $1,col2 = $2,col3 = $3,col4 = $4,col5 = $5',
      );
      expect(queryBuilder['query']).toContain('WHERE');
    });

    it('should throw error for empty columns and values arrays', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      const columns: string[] = [];
      const values: any[] = [];

      queryBuilder.where('id', '=', 1);

      expect(() => queryBuilder['buildUpdateQuery'](columns, values)).toThrow(
        'Columns and values must have the same length and greater than 1',
      );
    });
  });

  describe('update (execution with WHERE)', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;

    beforeEach(() => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
    });

    it('should execute UPDATE with WHERE binding SET then WHERE params', async () => {
      const { initClient, getClient } = (await import('../client'));
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '=', 1);
      await queryBuilder.update(['name', 'email'], ['John', 'john@example.com']);

      expect(getClient().query).toHaveBeenCalledTimes(1);
      const [sql, params] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1,email = $2 \nWHERE ${TABLE_NAME}.id = $3`,
      );
      expect(params).toEqual(['John', 'john@example.com', 1]);

      // reset state after execution
      expect(queryBuilder['query']).toBe('');
      expect(queryBuilder['wheres']).toHaveLength(0);
      expect(queryBuilder['values']).toEqual([]);
      expect(queryBuilder['valuesPosition']).toBe(0);
    });

    it('should handle NULLs in SET and NULL in WHERE', async () => {
      const { initClient, getClient } = (await import('../client'));
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('deleted_at', 'IS', null);
      queryBuilder.where('id', '=', 5);
      await queryBuilder.update(
        ['name', 'email', 'age'],
        [null, 'a@b.com', 30],
      );

      const [sql, params] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `UPDATE ${TABLE_NAME} SET name = NULL,email = $1,age = $2 \nWHERE ${TABLE_NAME}.deleted_at IS NULL \nAND ${TABLE_NAME}.id = $3`,
      );
      expect(params).toEqual(['a@b.com', 30, 5]);
    });

    it('should handle WHERE IN and additional WHERE (Postgres)', async () => {
      const { initClient, getClient } = (await import('../client'));
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.whereIn('status', ['active', 'pending']);
      queryBuilder.where('id', '=', 1);
      await queryBuilder.update(['name'], ['J']);

      const [sql, params] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.status IN ($2,$3) \nAND ${TABLE_NAME}.id = $4`,
      );
      expect(params).toEqual(['J', 'active', 'pending', 1]);
    });

    it('should handle WHERE NOT IN and additional WHERE (Postgres)', async () => {
      const { initClient, getClient } = (await import('../client'));
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.whereNotIn('status', ['deleted', 'archived']);
      queryBuilder.where('id', '=', 1);
      await queryBuilder.update(['name'], ['Updated']);

      const [sql, params] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.status NOT IN ($2,$3) \nAND ${TABLE_NAME}.id = $4`,
      );
      expect(params).toEqual(['Updated', 'deleted', 'archived', 1]);
    });

   
    it('should support OR in WHERE with correct param order (Postgres)', async () => {
      const { initClient, getClient } = (await import('../client'));
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '=', 7);
      queryBuilder.orWhere('role', '=', 'admin');
      await queryBuilder.update(['active'], [true]);

      const [sql, params] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `UPDATE ${TABLE_NAME} SET active = $1 \nWHERE ${TABLE_NAME}.id = $2 \nOR ${TABLE_NAME}.role = $3`,
      );
      expect(params).toEqual([true, 7, 'admin']);
    });
  });

  describe('insertAndGet', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;
    let mysqlConfig: DatabaseConfig;

    beforeEach(async () => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
      mysqlConfig = { ...postgresConfig, port: 3306, client: 'mysql' };
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    it('should return the inserted row from a single RETURNING statement when there are no joins', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      const insertedRow = { id: 42, name: 'John', email: 'john@example.com' };
      getClient().query.mockResolvedValue({ rows: [insertedRow] });

      // Act
      const result = await queryBuilder.insertAndGet(
        ['name', 'email'],
        ['John', 'john@example.com'],
        ['id', 'name', 'email'],
      );

      // Assert: the read-back must not be a second query — nothing may interleave
      // between writing the row and reading it back.
      expect(getClient().query).toHaveBeenCalledTimes(1);
      const [sql, params] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `INSERT INTO ${TABLE_NAME} (name,email) VALUES ($1,$2) RETURNING ${TABLE_NAME}.id,${TABLE_NAME}.name,${TABLE_NAME}.email`,
      );
      expect(params).toEqual(['John', 'john@example.com']);
      expect(result).toBe(insertedRow);
    });

    it('should RETURNING the whole row when no select is provided', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      getClient().query.mockResolvedValue({ rows: [{ id: 1 }] });

      // Act
      await queryBuilder.insertAndGet(['status'], ['active']);

      // Assert
      const [sql] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `INSERT INTO ${TABLE_NAME} (status) VALUES ($1) RETURNING ${TABLE_NAME}.*`,
      );
    });

    it('should inline NULLs and keep them out of the bound params', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      getClient().query.mockResolvedValue({ rows: [{ id: 1 }] });

      // Act
      await queryBuilder.insertAndGet(
        ['name', 'deleted_at', 'email'],
        ['John', null, 'john@example.com'],
        ['id'],
      );

      // Assert
      const [sql, params] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `INSERT INTO ${TABLE_NAME} (name,deleted_at,email) VALUES ($1,NULL,$2) RETURNING ${TABLE_NAME}.id`,
      );
      expect(params).toEqual(['John', 'john@example.com']);
    });

    it('should re-select by the primary key RETURNING gave back when joins are requested', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      const joinedRow = { id: 42, name: 'John', 'users.email': 'john@example.com' };
      getClient()
        .query.mockResolvedValueOnce({ rows: [{ id: 42 }] })
        .mockResolvedValueOnce({ rows: [joinedRow] });

      // Act
      const result = await queryBuilder.insertAndGet(
        ['name', 'user_id'],
        ['John', 7],
        ['id', 'name', 'users.email'],
        [{ localColumn: 'user_id', foreignTable: 'users', foreignColumn: 'id', type: 'INNER' } as any],
      );

      // Assert
      expect(getClient().query).toHaveBeenCalledTimes(2);
      const [insertSql, insertParams] = getClient().query.mock.calls[0];
      expect(insertSql).toBe(
        `INSERT INTO ${TABLE_NAME} (name,user_id) VALUES ($1,$2) RETURNING ${TABLE_NAME}.id`,
      );
      expect(insertParams).toEqual(['John', 7]);

      // The read-back is keyed on the primary key, never on the payload — an identical
      // payload inserted concurrently cannot satisfy this WHERE.
      const [selectSql, selectParams] = getClient().query.mock.calls[1];
      expect(selectSql).toBe(
        `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name,users.email FROM ${TABLE_NAME} \nINNER JOIN users ON users.id = ${TABLE_NAME}.user_id \nWHERE ${TABLE_NAME}.id = $1 \nLIMIT 1`,
      );
      expect(selectParams).toEqual([42]);
      expect(result).toBe(joinedRow);
    });

    it('should honour a custom primary key when re-selecting', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      queryBuilder = new QueryBuilder(TABLE_NAME, false, 'deleted_at', 'uuid');
      getClient()
        .query.mockResolvedValueOnce({ rows: [{ uuid: 'abc-123' }] })
        .mockResolvedValueOnce({ rows: [{ uuid: 'abc-123' }] });

      // Act
      await queryBuilder.insertAndGet(
        ['name'],
        ['John'],
        ['uuid'],
        [{ localColumn: 'user_id', foreignTable: 'users', foreignColumn: 'id', type: 'INNER' } as any],
      );

      // Assert
      const [insertSql] = getClient().query.mock.calls[0];
      expect(insertSql).toBe(
        `INSERT INTO ${TABLE_NAME} (name) VALUES ($1) RETURNING ${TABLE_NAME}.uuid`,
      );
      const [selectSql, selectParams] = getClient().query.mock.calls[1];
      expect(selectSql).toContain(`WHERE ${TABLE_NAME}.uuid = $1`);
      expect(selectParams).toEqual(['abc-123']);
    });

    it('should re-select by insertId on MySQL, which has no RETURNING', async () => {
      // Arrange
      const { initClient: init, getClient } = (await import('../client'));
      await init(mysqlConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      getClient()
        .query.mockResolvedValueOnce([{ insertId: 99 }, []])
        .mockResolvedValueOnce({ rows: [{ id: 99 }] });

      // Act
      await queryBuilder.insertAndGet(['name'], ['John'], ['id']);

      // Assert
      expect(getClient().query).toHaveBeenCalledTimes(2);
      const [insertSql] = getClient().query.mock.calls[0];
      expect(insertSql).toBe(`INSERT INTO ${TABLE_NAME} (name) VALUES (?)`);
      const [selectSql, selectParams] = getClient().query.mock.calls[1];
      expect(selectSql).toBe(
        `SELECT ${TABLE_NAME}.id FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = ? \nLIMIT 1`,
      );
      expect(selectParams).toEqual([99]);
    });
  });

  describe('first', () => {
    let queryBuilder: QueryBuilder;

    beforeEach(async () => {
      const { initClient: init } = (await import('../client'));
      await init(testConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    it('should limit the query to a single row', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      getClient().query.mockResolvedValue({ rows: [{ id: 1 }] });

      // Act
      await queryBuilder.where('status', '=', 'active').first();

      // Assert
      const [sql] = getClient().query.mock.calls[0];
      expect(sql).toBe(
        `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1 \nLIMIT 1`,
      );
    });

    it('should not override an explicit limit', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      getClient().query.mockResolvedValue({ rows: [{ id: 1 }] });

      // Act
      await queryBuilder.limit(5).first();

      // Assert
      const [sql] = getClient().query.mock.calls[0];
      expect(sql).toBe(`SELECT * FROM ${TABLE_NAME} \nLIMIT 5`);
    });

    it('should return null when nothing matches', async () => {
      // Arrange
      const { getClient } = (await import('../client'));
      getClient().query.mockResolvedValue({ rows: [] });

      // Act
      const result = await queryBuilder.where('id', '=', 1).first();

      // Assert
      expect(result).toBeNull();
    });
  });

  describe('buildDeleteQuery', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;
    let mysqlConfig: DatabaseConfig;

    beforeEach(() => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };

      mysqlConfig = {
        host: 'localhost',
        port: 3306,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'mysql',
      };
    });

    it('should build DELETE query for PostgreSQL with WHERE clause', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = $1`,
      );
    });

    it('should build DELETE query for MySQL with WHERE clause', async () => {
      await initClient(mysqlConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '=', 1);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = ?`,
      );
    });

    it('should build DELETE query with multiple WHERE conditions', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '=', 1);
      queryBuilder.where('status', '=', 'active');
      queryBuilder.orWhere('role', '=', 'admin');
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = $1 \nAND ${TABLE_NAME}.status = $2 \nOR ${TABLE_NAME}.role = $3`,
      );
    });

    it('should build DELETE query with complex WHERE conditions', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('age', '>', 18);
      queryBuilder.where('country', '=', 'US');
      queryBuilder.orWhere('role', '=', 'admin');
      queryBuilder.orWhere('role', '=', 'moderator');
      queryBuilder.whereIn('status', ['active', 'pending']);
      queryBuilder.orWhereIn('category', ['tech', 'business']);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.age > $1 \nAND ${TABLE_NAME}.country = $2 \nOR ${TABLE_NAME}.role = $3 \nOR ${TABLE_NAME}.role = $4 \nAND ${TABLE_NAME}.status IN ($5,$6) \nOR ${TABLE_NAME}.category IN ($7,$8)`,
      );
    });

    it('should build DELETE query with table-qualified column names', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('users.id', '=', 123);
      queryBuilder.orWhereIn('orders.status', ['pending', 'processing']);
      queryBuilder.orWhere('products.category_id', '=', 5);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE users.id = $1 \nOR orders.status IN ($2,$3) \nOR products.category_id = $4`,
      );
    });

    it('should build DELETE query with various operators', async () => {
      await initClient(mysqlConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '>', 0);
      queryBuilder.where('status', '!=', 'deleted');
      queryBuilder.where('created_at', '>=', '2023-01-01');
      queryBuilder.where('price', '<', 100.0);
      queryBuilder.where('category', 'LIKE', '%tech%');
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id > ? \nAND ${TABLE_NAME}.status != ? \nAND ${TABLE_NAME}.created_at >= ? \nAND ${TABLE_NAME}.price < ? \nAND ${TABLE_NAME}.category LIKE ?`,
      );
    });

    it('should build DELETE query with null and special values', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('deleted_at', 'IS', null);
      queryBuilder.where('age', '>=', 18);
      queryBuilder.where('score', '>', 85.5);
      queryBuilder.orWhere('email', 'LIKE', '%@example.com');
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.deleted_at IS NULL \nAND ${TABLE_NAME}.age >= $1 \nAND ${TABLE_NAME}.score > $2 \nOR ${TABLE_NAME}.email LIKE $3`,
      );
    });

    it('should throw error when incompatible operations exist before delete', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      // Add incompatible operations
      queryBuilder.select(['id', 'name']);
      queryBuilder.join('user_id', 'users', 'id');

      expect(() => queryBuilder['buildDeleteQuery']()).toThrow(
        'Method chaining not allowed before delete, you can only chain operations: where',
      );
    });

    it('should allow delete when only where operations exist', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '=', 1);
      queryBuilder.orWhere('status', '=', 'active');

      expect(() => queryBuilder['buildDeleteQuery']()).not.toThrow();
      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = $1 \nOR ${TABLE_NAME}.status = $2`,
      );
    });

    it('should throw error when no WHERE clause exists and allowDeleteWithoutWhere is false', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      expect(() => queryBuilder['buildDeleteQuery']()).toThrow(
        QueryBuilderOperationNotAllowedException,
      );
    });

    it('should allow delete without WHERE when allowDeleteWithoutWhere is true', async () => {
      const configWithAllowDelete = {
        ...postgresConfig,
        settings: { allowDeleteWithoutWhere: true },
      };

      await initClient(configWithAllowDelete);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      expect(() => queryBuilder['buildDeleteQuery']()).not.toThrow();
      expect(queryBuilder['query']).toBe(`DELETE FROM ${TABLE_NAME}`);
    });

    it('should handle empty WHERE conditions when allowDeleteWithoutWhere is true', async () => {
      const configWithAllowDelete = {
        ...mysqlConfig,
        settings: { allowDeleteWithoutWhere: true },
      };

      await initClient(configWithAllowDelete);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(`DELETE FROM ${TABLE_NAME}`);
    });

    it('should handle complex WHERE conditions with mixed data types', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('id', '=', 1);
      queryBuilder.where('name', 'LIKE', '%John%');
      queryBuilder.where('age', '>=', 18);
      queryBuilder.where('active', '=', true);
      queryBuilder.where('created_at', '>=', new Date('2023-01-01'));
      queryBuilder.orWhere('score', '>', 85.5);
      queryBuilder.orWhere('deleted_at', 'IS', null);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = $1 \nAND ${TABLE_NAME}.name LIKE $2 \nAND ${TABLE_NAME}.age >= $3 \nAND ${TABLE_NAME}.active = $4 \nAND ${TABLE_NAME}.created_at >= $5 \nOR ${TABLE_NAME}.score > $6 \nOR ${TABLE_NAME}.deleted_at IS NULL`,
      );
    });

    it('should handle WHERE IN and OR WHERE IN conditions', async () => {
      await initClient(mysqlConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      queryBuilder.whereIn('status', ['active', 'pending', 'review']);
      queryBuilder.where('id', '=', 1);
      queryBuilder.orWhereIn('category', ['tech', 'business', 'finance']);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status IN (?,?,?) \nAND ${TABLE_NAME}.id = ? \nOR ${TABLE_NAME}.category IN (?,?,?)`,
      );
    });

    it('should handle WHERE NOT IN conditions (Postgres)', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      queryBuilder.whereNotIn('status', ['deleted', 'archived', 'banned']);
      queryBuilder.where('id', '>', 100);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status NOT IN ($1,$2,$3) \nAND ${TABLE_NAME}.id > $4`,
      );
      expect(queryBuilder['values']).toEqual(['deleted', 'archived', 'banned', 100]);
    });

    it('should handle WHERE NOT IN and OR WHERE NOT IN conditions (MySQL)', async () => {
      await initClient(mysqlConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      queryBuilder.whereNotIn('status', ['deleted', 'archived']);
      queryBuilder.where('id', '=', 1);
      queryBuilder.orWhereNotIn('category', ['spam', 'test', 'temporary']);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status NOT IN (?,?) \nAND ${TABLE_NAME}.id = ? \nOR ${TABLE_NAME}.category NOT IN (?,?,?)`,
      );
      expect(queryBuilder['values']).toEqual(['deleted', 'archived', 1, 'spam', 'test', 'temporary']);
    });

    it('should handle complex DELETE with mixed IN and NOT IN conditions', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
      queryBuilder.whereIn('category', ['tech', 'science']);
      queryBuilder.whereNotIn('status', ['active', 'pending']);
      queryBuilder.where('created_at', '<', '2020-01-01');
      queryBuilder.orWhereNotIn('priority', ['high', 'critical']);
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.category IN ($1,$2) \nAND ${TABLE_NAME}.status NOT IN ($3,$4) \nAND ${TABLE_NAME}.created_at < $5 \nOR ${TABLE_NAME}.priority NOT IN ($6,$7)`,
      );
      expect(queryBuilder['values']).toEqual(['tech', 'science', 'active', 'pending', '2020-01-01', 'high', 'critical']);
    });

    it('should handle single WHERE condition', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('status', '=', 'deleted');
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
      );
    });

    it('should handle single OR WHERE condition (converted to WHERE)', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.orWhere('status', '=', 'deleted');
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
      );
    });

    it('should handle large number of WHERE conditions', async () => {
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      // Add multiple WHERE conditions
      for (let i = 1; i <= 5; i++) {
        queryBuilder.where(`col${i}`, '=', `value${i}`);
      }

      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toContain('DELETE FROM');
      expect(queryBuilder['query']).toContain('WHERE');
      expect(queryBuilder['query']).toContain('$1');
      expect(queryBuilder['query']).toContain('$5');
    });

    it('should handle WHERE conditions with special characters in values', async () => {
      await initClient(mysqlConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);

      queryBuilder.where('name', 'LIKE', '%Special chars: !@#$%^&*()%');
      queryBuilder.where('code', '=', 'ABC-123_xyz');
      queryBuilder['buildDeleteQuery']();

      expect(queryBuilder['query']).toBe(
        `DELETE FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.name LIKE ? \nAND ${TABLE_NAME}.code = ?`,
      );
    });
  });

  describe('Geo Filtering', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;

    beforeEach(async () => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    afterEach(() => {
      queryBuilder['reset']();
    });

    describe('withinRadius', () => {
      it('should set geo filter properties correctly', () => {
        // Act
        queryBuilder.withinRadius('latitude', 'longitude', 40.7128, -74.006, 50);

        // Assert
        expect(queryBuilder['_geoFilter']).toEqual({
          latColumn: 'latitude',
          lngColumn: 'longitude',
          lat: 40.7128,
          lng: -74.006,
          radiusKm: 50,
        });
      });

      it('should support method chaining', () => {
        // Act
        const result = queryBuilder
          .select(['id', 'name'])
          .withinRadius('lat', 'lng', 40.7128, -74.006, 10);

        // Assert
        expect(result).toBe(queryBuilder);
        expect(queryBuilder['_geoFilter']).toEqual({
          latColumn: 'lat',
          lngColumn: 'lng',
          lat: 40.7128,
          lng: -74.006,
          radiusKm: 10,
        });
      });

      it('should build geo filter query with WHERE clause', () => {
        // Arrange - Barcelona coordinates with 25km radius
        queryBuilder.withinRadius('latitude', 'longitude', 41.3851, 2.1734, 25);

        // Act
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert - should have bounding box + Haversine filter
        expect(result).toContain('latitude BETWEEN');
        expect(result).toContain('longitude BETWEEN');
        expect(result).toContain('6371'); // Earth radius in km
        expect(result).toContain('asin(sqrt'); // Haversine formula
        expect(result).toContain('<= 25'); // Radius limit
      });

      it('should build geo filter query without existing WHERE (uses WHERE prefix)', () => {
        // Arrange
        queryBuilder.withinRadius('lat', 'lng', 40.7128, -74.006, 50);

        // Act
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert - should start with WHERE when no other wheres exist
        expect(result).toMatch(/^ \nWHERE/);
      });

      it('should build geo filter query with existing WHERE (uses AND prefix)', () => {
        // Arrange
        queryBuilder.where('status', '=', 'active');
        queryBuilder.withinRadius('lat', 'lng', 40.7128, -74.006, 50);

        // Act
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert - should start with AND when other wheres exist
        expect(result).toMatch(/^ \nAND/);
      });

      it('should return empty string when no geo filter set', () => {
        // Act
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert
        expect(result).toBe('');
      });

      it('should use table-prefixed column names', () => {
        // Arrange
        queryBuilder.withinRadius('latitude', 'longitude', 41.3851, 2.1734, 10);

        // Act
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert
        expect(result).toContain(`${TABLE_NAME}.latitude`);
        expect(result).toContain(`${TABLE_NAME}.longitude`);
      });
    });

    describe('orderByDistance', () => {
      it('should set ORDER BY with Haversine formula ASC', () => {
        // Act
        queryBuilder.orderByDistance('latitude', 'longitude', 40.7128, -74.006);

        // Assert
        expect(queryBuilder['_orderBy']).toContain('6371');
        expect(queryBuilder['_orderBy']).toContain('asin(sqrt');
        expect(queryBuilder['_orderBy']).toContain('ASC');
      });

      it('should set ORDER BY with Haversine formula DESC', () => {
        // Act
        queryBuilder.orderByDistance('lat', 'lng', 40.7128, -74.006, 'DESC');

        // Assert
        expect(queryBuilder['_orderBy']).toContain('DESC');
      });

      it('should support method chaining', () => {
        // Act
        const result = queryBuilder
          .select(['id', 'name'])
          .orderByDistance('lat', 'lng', 40.7128, -74.006);

        // Assert
        expect(result).toBe(queryBuilder);
        expect(queryBuilder['_orderBy']).toContain('ASC');
      });

      it('should use table-prefixed column names', () => {
        // Act
        queryBuilder.orderByDistance('latitude', 'longitude', 41.3851, 2.1734);

        // Assert
        expect(queryBuilder['_orderBy']).toContain(`${TABLE_NAME}.latitude`);
        expect(queryBuilder['_orderBy']).toContain(`${TABLE_NAME}.longitude`);
      });
    });

    describe('selectDistance', () => {
      it('should add distance column to SELECT with default alias', () => {
        // Act
        queryBuilder.selectDistance('latitude', 'longitude', 40.7128, -74.006);

        // Assert
        expect(queryBuilder['_select']).toContain('AS distance_km');
        expect(queryBuilder['_select']).toContain('6371');
        expect(queryBuilder['_select']).toContain('asin(sqrt');
      });

      it('should add distance column with custom alias', () => {
        // Act
        queryBuilder.selectDistance('lat', 'lng', 40.7128, -74.006, 'dist');

        // Assert
        expect(queryBuilder['_select']).toContain('AS dist');
      });

      it('should append to existing SELECT columns', () => {
        // Arrange
        queryBuilder.select(['id', 'name']);
        queryBuilder.selectDistance('lat', 'lng', 40.7128, -74.006);

        // Assert
        expect(queryBuilder['_select']).toContain(`${TABLE_NAME}.id`);
        expect(queryBuilder['_select']).toContain(`${TABLE_NAME}.name`);
        expect(queryBuilder['_select']).toContain('AS distance_km');
      });

      it('should work with default SELECT (*)', () => {
        // Act
        queryBuilder.selectDistance('lat', 'lng', 40.7128, -74.006);

        // Assert
        expect(queryBuilder['_select']).toBe('*, (2 * 6371 * asin(sqrt(power(sin(radians(40.7128 - test_table.lat) / 2), 2) + cos(radians(40.7128)) * cos(radians(test_table.lat)) * power(sin(radians(-74.006 - test_table.lng) / 2), 2)))) AS distance_km');
      });

      it('should support method chaining', () => {
        // Act
        const result = queryBuilder
          .select(['id', 'name'])
          .selectDistance('lat', 'lng', 40.7128, -74.006);

        // Assert
        expect(result).toBe(queryBuilder);
      });

      it('should use table-prefixed column names', () => {
        // Act
        queryBuilder.selectDistance('latitude', 'longitude', 41.3851, 2.1734);

        // Assert
        expect(queryBuilder['_select']).toContain(`${TABLE_NAME}.latitude`);
        expect(queryBuilder['_select']).toContain(`${TABLE_NAME}.longitude`);
      });
    });

    describe('geoHaversineExpr', () => {
      it('should generate correct Haversine formula SQL', () => {
        // Act
        const result = queryBuilder['geoHaversineExpr'](
          `${TABLE_NAME}.lat`,
          `${TABLE_NAME}.lng`,
          40.7128,
          -74.006,
        );

        // Assert
        expect(result).toContain('2 * 6371'); // 2 * Earth radius
        expect(result).toContain('asin(sqrt');
        expect(result).toContain('power(sin(radians');
        expect(result).toContain('cos(radians');
        expect(result).toContain('40.7128'); // Target lat
        expect(result).toContain('-74.006'); // Target lng
        expect(result).toContain(`${TABLE_NAME}.lat`);
        expect(result).toContain(`${TABLE_NAME}.lng`);
      });
    });

    describe('Complete geo queries', () => {
      it('should build complete SELECT with withinRadius only', () => {
        // Arrange
        queryBuilder
          .select(['id', 'name', 'latitude', 'longitude'])
          .withinRadius('latitude', 'longitude', 41.3851, 2.1734, 25);

        // Act
        queryBuilder['buildSelectQuery']();

        // Assert
        expect(queryBuilder['query']).toContain('SELECT');
        expect(queryBuilder['query']).toContain('FROM');
        expect(queryBuilder['query']).toContain('latitude BETWEEN');
        expect(queryBuilder['query']).toContain('longitude BETWEEN');
        expect(queryBuilder['query']).toContain('6371');
        expect(queryBuilder['query']).toContain('<= 25');
      });

      it('should build complete SELECT with withinRadius and orderByDistance', () => {
        // Arrange
        queryBuilder
          .select(['id', 'name'])
          .withinRadius('lat', 'lng', 40.7128, -74.006, 50)
          .orderByDistance('lat', 'lng', 40.7128, -74.006, 'ASC');

        // Act
        queryBuilder['buildSelectQuery']();

        // Assert
        expect(queryBuilder['query']).toContain('WHERE');
        expect(queryBuilder['query']).toContain('ORDER BY');
        expect(queryBuilder['query']).toContain('ASC');
      });

      it('should build complete SELECT with all geo methods', () => {
        // Arrange
        queryBuilder
          .select(['id', 'name'])
          .selectDistance('lat', 'lng', 40.7128, -74.006, 'distance')
          .withinRadius('lat', 'lng', 40.7128, -74.006, 50)
          .orderByDistance('lat', 'lng', 40.7128, -74.006, 'ASC')
          .limit(20);

        // Act
        queryBuilder['buildSelectQuery']();

        // Assert
        expect(queryBuilder['query']).toContain('AS distance');
        expect(queryBuilder['query']).toContain('WHERE');
        expect(queryBuilder['query']).toContain('ORDER BY');
        expect(queryBuilder['query']).toContain('LIMIT 20');
      });

      it('should build geo query with additional WHERE conditions', () => {
        // Arrange
        queryBuilder
          .select(['id', 'name'])
          .where('status', '=', 'active')
          .where('category', '=', 'artist')
          .withinRadius('lat', 'lng', 41.3851, 2.1734, 25);

        // Act
        queryBuilder['buildSelectQuery']();

        // Assert
        expect(queryBuilder['query']).toContain('status = $1');
        expect(queryBuilder['query']).toContain('category = $2');
        expect(queryBuilder['query']).toContain('AND');
        expect(queryBuilder['query']).toContain('lat BETWEEN');
        expect(queryBuilder['values']).toEqual(['active', 'artist']);
      });

      it('should reset geo filter after query execution', () => {
        // Arrange
        queryBuilder.withinRadius('lat', 'lng', 40.7128, -74.006, 50);

        // Act
        queryBuilder['reset']();

        // Assert
        expect(queryBuilder['_geoFilter']).toBeNull();
      });
    });

    describe('Edge cases', () => {
      it('should handle coordinates near equator', () => {
        // Act
        queryBuilder.withinRadius('lat', 'lng', 0, 0, 100);
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert
        expect(result).toContain('lat BETWEEN -0.9'); // ~100/111
        expect(result).toContain('lng BETWEEN -0.9'); // At equator, cos(0) = 1
      });

      it('should handle coordinates at high latitude', () => {
        // Act - Northern Norway at ~70°N
        queryBuilder.withinRadius('lat', 'lng', 70, 25, 50);
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert - longitude delta should be larger due to cos(lat) factor
        expect(result).toContain('lat BETWEEN');
        expect(result).toContain('lng BETWEEN');
      });

      it('should handle very small radius', () => {
        // Act
        queryBuilder.withinRadius('lat', 'lng', 41.3851, 2.1734, 0.1);
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert
        expect(result).toContain('<= 0.1');
      });

      it('should handle large radius', () => {
        // Act
        queryBuilder.withinRadius('lat', 'lng', 41.3851, 2.1734, 500);
        const result = queryBuilder['buildGeoFilterQuery']();

        // Assert
        expect(result).toContain('<= 500');
      });
    });
  });

  describe('Soft Delete', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;

    beforeEach(() => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };

    });

    describe('Constructor', () => {
      it('should set _softDeletes to false by default', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME);

        expect(queryBuilder['_softDeletes']).toBe(false);
      });

      it('should set _softDeletes to true when enabled', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true);

        expect(queryBuilder['_softDeletes']).toBe(true);
      });

      it('should use default soft delete column (deleted_at)', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true);

        expect(queryBuilder['_softDeleteCol']).toBe('deleted_at');
      });

      it('should use custom soft delete column when provided', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true, 'removed_at');

        expect(queryBuilder['_softDeleteCol']).toBe('removed_at');
      });
    });

    describe('SELECT with soft deletes', () => {
      it('should add soft delete WHERE clause to SELECT query (Postgres)', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true);

        queryBuilder['buildSelectQuery']();

        // Soft delete filters for records where deleted_at IS NULL (not deleted)
        expect(queryBuilder['query']).toBe(
          `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.deleted_at IS NULL`,
        );
      });

   

      it('should add soft delete WHERE clause with custom column', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true, 'removed_at');

        queryBuilder['buildSelectQuery']();

        expect(queryBuilder['query']).toBe(
          `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.removed_at IS NULL`,
        );
      });

      it('should combine soft delete with existing WHERE conditions', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true);

        queryBuilder.where('status', '=', 'active');
        queryBuilder['buildSelectQuery']();

        expect(queryBuilder['query']).toBe(
          `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1 \nAND ${TABLE_NAME}.deleted_at IS NULL`,
        );
      });

      it('should not add soft delete clause when disabled', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, false);

        queryBuilder.where('status', '=', 'active');
        queryBuilder['buildSelectQuery']();

        expect(queryBuilder['query']).toBe(
          `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
        );
      });
    });

    describe('UPDATE with soft deletes', () => {
      it('should add soft delete WHERE clause to UPDATE query (Postgres)', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true);

        queryBuilder.where('id', '=', 1);
        queryBuilder['buildUpdateQuery'](['name'], ['John']);

        // Soft delete filters for records where deleted_at IS NULL (not deleted)
        expect(queryBuilder['query']).toBe(
          `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.id = $2 \nAND ${TABLE_NAME}.deleted_at IS NULL`,
        );
      });

      it('should add soft delete WHERE clause with custom column in UPDATE', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true, 'archived_at');

        queryBuilder.where('id', '=', 1);
        queryBuilder['buildUpdateQuery'](['name'], ['John']);

        expect(queryBuilder['query']).toBe(
          `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.id = $2 \nAND ${TABLE_NAME}.archived_at IS NULL`,
        );
      });

      it('should not add soft delete clause to UPDATE when disabled', async () => {
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, false);

        queryBuilder.where('id', '=', 1);
        queryBuilder['buildUpdateQuery'](['name'], ['John']);

        expect(queryBuilder['query']).toBe(
          `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.id = $2`,
        );
      });
    });

    describe('DELETE with soft deletes', () => {
      it('should convert DELETE to UPDATE when soft deletes enabled', async () => {
        const { initClient, getClient } = (await import('../client'));
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true);

        queryBuilder.where('id', '=', 1);
        await queryBuilder.delete();

        expect(getClient().query).toHaveBeenCalledTimes(1);
        const [sql] = getClient().query.mock.calls[0];
        expect(sql).toContain('UPDATE');
        expect(sql).toContain('SET deleted_at =');
      });

      it('should use custom soft delete column in DELETE conversion', async () => {
        const { initClient, getClient } = (await import('../client'));
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true, 'removed_at');

        queryBuilder.where('id', '=', 1);
        await queryBuilder.delete();

        expect(getClient().query).toHaveBeenCalledTimes(1);
        const [sql] = getClient().query.mock.calls[0];
        expect(sql).toContain('UPDATE');
        expect(sql).toContain('SET removed_at =');
      });

      it('should perform hard DELETE when soft deletes disabled', async () => {
        const { initClient, getClient } = (await import('../client'));
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, false);

        queryBuilder.where('id', '=', 1);
        await queryBuilder.delete();

        expect(getClient().query).toHaveBeenCalledTimes(1);
        const [sql] = getClient().query.mock.calls[0];
        expect(sql).toContain('DELETE FROM');
        expect(sql).not.toContain('UPDATE');
      });

      it('should preserve WHERE conditions when soft deleting', async () => {
        const { initClient, getClient } = (await import('../client'));
        await initClient(postgresConfig);
        queryBuilder = new QueryBuilder(TABLE_NAME, true);

        queryBuilder.where('id', '=', 1);
        queryBuilder.where('status', '=', 'active');
        await queryBuilder.delete();

        expect(getClient().query).toHaveBeenCalledTimes(1);
        const [sql] = getClient().query.mock.calls[0];
        expect(sql).toContain('UPDATE');
        expect(sql).toContain('WHERE');
      });
    });
  });

  describe('resetQuery=false', () => {
    let queryBuilder: QueryBuilder;
    let postgresConfig: DatabaseConfig;

    beforeEach(async () => {
      postgresConfig = {
        host: 'localhost',
        port: 5432,
        username: 'testuser',
        password: 'testpass',
        database: 'testdb',
        client: 'postgres',
      };
      await initClient(postgresConfig);
      queryBuilder = new QueryBuilder(TABLE_NAME);
    });

    describe('get', () => {
      it('should preserve builder state and clear query when resetQuery=false', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rows: [{ id: 1 }] });

        queryBuilder
          .select(['id', 'name'])
          .where('status', '=', 'active')
          .limit(10);

        const rows = await queryBuilder.get(false);

        expect(rows).toEqual([{ id: 1 }]);
        expect(queryBuilder['query']).toBe('');
        expect(queryBuilder['wheres']).toHaveLength(1);
        expect(queryBuilder['values']).toEqual(['active']);
        expect(queryBuilder['valuesPosition']).toBe(1);
        expect(queryBuilder['_select']).toBe(
          `${TABLE_NAME}.id,${TABLE_NAME}.name`,
        );
        expect(queryBuilder['_limit']).toBe(10);
      });

      it('should allow calling get() again after get(false) with identical SQL/params', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rows: [] });

        queryBuilder.where('status', '=', 'active');
        await queryBuilder.get(false);
        await queryBuilder.get(false);

        expect(getClient().query).toHaveBeenCalledTimes(2);
        const [sql1, params1] = getClient().query.mock.calls[0];
        const [sql2, params2] = getClient().query.mock.calls[1];
        expect(sql1).toBe(
          `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
        );
        expect(sql2).toBe(sql1);
        expect(params1).toEqual(['active']);
        expect(params2).toEqual(['active']);
      });

      it('should fully reset state when resetQuery=true (default)', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rows: [] });

        queryBuilder
          .select(['id'])
          .where('status', '=', 'active')
          .limit(5);
        await queryBuilder.get();

        expect(queryBuilder['query']).toBe('');
        expect(queryBuilder['wheres']).toHaveLength(0);
        expect(queryBuilder['values']).toEqual([]);
        expect(queryBuilder['valuesPosition']).toBe(0);
        expect(queryBuilder['_select']).toBe('*');
        expect(queryBuilder['_limit']).toBe(0);
      });
    });

    describe('count', () => {
      it('should preserve select/orderBy/wheres and clear query when resetQuery=false', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rows: [{ count: '42' }] });

        queryBuilder
          .select(['id', 'name'])
          .where('status', '=', 'active')
          .orderBy('id', 'DESC');
        const originalSelect = queryBuilder['_select'];
        const originalOrderBy = queryBuilder['_orderBy'];

        const total = await queryBuilder.count(false);

        expect(total).toBe(42);
        expect(queryBuilder['query']).toBe('');
        expect(queryBuilder['_select']).toBe(originalSelect);
        expect(queryBuilder['_orderBy']).toBe(originalOrderBy);
        expect(queryBuilder['wheres']).toHaveLength(1);
        expect(queryBuilder['values']).toEqual(['active']);
        expect(queryBuilder['valuesPosition']).toBe(1);
      });

      it('should execute COUNT SQL using the overridden select without persisting it', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rows: [{ count: '3' }] });

        queryBuilder.select(['id']).where('status', '=', 'active');
        await queryBuilder.count(false);

        const [sql, params] = getClient().query.mock.calls[0];
        expect(sql).toBe(
          `SELECT count(${TABLE_NAME}.*) FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
        );
        expect(params).toEqual(['active']);
        expect(queryBuilder['_select']).toBe(`${TABLE_NAME}.id`);
      });

      it('should allow chaining get() after count(false) reusing the same WHERE', async () => {
        const { getClient } = (await import('../client'));
        getClient().query
          .mockResolvedValueOnce({ rows: [{ count: '3' }] })
          .mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 2 }, { id: 3 }] });

        queryBuilder.where('status', '=', 'active');
        const total = await queryBuilder.count(false);
        const rows = await queryBuilder.get();

        expect(total).toBe(3);
        expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);

        const [countSql, countParams] = getClient().query.mock.calls[0];
        const [getSql, getParams] = getClient().query.mock.calls[1];
        expect(countSql).toBe(
          `SELECT count(${TABLE_NAME}.*) FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
        );
        expect(getSql).toBe(
          `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
        );
        expect(countParams).toEqual(['active']);
        expect(getParams).toEqual(['active']);
      });

      it('should fully reset state when resetQuery=true (default)', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rows: [{ count: '0' }] });

        queryBuilder
          .select(['id'])
          .where('status', '=', 'active')
          .orderBy('id', 'ASC');
        await queryBuilder.count();

        expect(queryBuilder['query']).toBe('');
        expect(queryBuilder['_select']).toBe('*');
        expect(queryBuilder['_orderBy']).toBe('');
        expect(queryBuilder['wheres']).toHaveLength(0);
        expect(queryBuilder['values']).toEqual([]);
      });
    });

    describe('update', () => {
      it('should preserve wheres and splice unshifted SET values when resetQuery=false', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rowCount: 1 });

        queryBuilder.where('id', '=', 7);
        await queryBuilder.update(
          ['name', 'email'],
          ['John', 'john@example.com'],
          false,
        );

        expect(queryBuilder['query']).toBe('');
        expect(queryBuilder['wheres']).toHaveLength(1);
        expect(queryBuilder['values']).toEqual([7]);
        expect(queryBuilder['valuesPosition']).toBe(1);
      });

      it('should only splice non-null SET values (NULLs are not unshifted)', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rowCount: 1 });

        queryBuilder.where('id', '=', 5);
        await queryBuilder.update(
          ['name', 'email', 'age'],
          [null, 'a@b.com', 30],
          false,
        );

        expect(queryBuilder['values']).toEqual([5]);
        expect(queryBuilder['wheres']).toHaveLength(1);
      });

      it('should allow running update twice without accumulating values or shifting bindings', async () => {
        const { getClient } = (await import('../client'));
        const calls: Array<{ sql: string; params: any[] }> = [];
        getClient().query.mockImplementation((sql: string, params: any[]) => {
          calls.push({ sql, params: [...params] });
          return Promise.resolve({ rowCount: 1 });
        });

        queryBuilder.where('id', '=', 7);
        await queryBuilder.update(['name'], ['John'], false);
        await queryBuilder.update(['name'], ['Jane'], false);

        expect(calls).toHaveLength(2);
        expect(calls[0].sql).toBe(
          `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.id = $2`,
        );
        expect(calls[1].sql).toBe(calls[0].sql);
        expect(calls[0].params).toEqual(['John', 7]);
        expect(calls[1].params).toEqual(['Jane', 7]);
        expect(queryBuilder['values']).toEqual([7]);
      });

      it('should fully reset state when resetQuery=true (default)', async () => {
        const { getClient } = (await import('../client'));
        getClient().query.mockResolvedValue({ rowCount: 1 });

        queryBuilder.where('id', '=', 1);
        await queryBuilder.update(['name'], ['X']);

        expect(queryBuilder['query']).toBe('');
        expect(queryBuilder['wheres']).toHaveLength(0);
        expect(queryBuilder['values']).toEqual([]);
        expect(queryBuilder['valuesPosition']).toBe(0);
      });

      it('should allow update after get(false) with a prior select (removeSelect edge case)', async () => {
        const { getClient } = (await import('../client'));
        const calls: Array<{ sql: string; params: any[] }> = [];
        getClient().query.mockImplementation((sql: string, params: any[]) => {
          calls.push({ sql, params: [...params] });
          return Promise.resolve({ rows: [{ id: 1 }], rowCount: 1 });
        });

        queryBuilder
          .select(['id', 'name'])
          .where('id', '=', 1);
        await queryBuilder.get(false);
        await queryBuilder.update(['name'], ['Updated'], false);

        expect(calls).toHaveLength(2);
        expect(calls[0].sql).toBe(
          `SELECT ${TABLE_NAME}.id,${TABLE_NAME}.name FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = $1`,
        );
        expect(calls[0].params).toEqual([1]);
        expect(calls[1].sql).toBe(
          `UPDATE ${TABLE_NAME} SET name = $1 \nWHERE ${TABLE_NAME}.id = $2`,
        );
        expect(calls[1].params).toEqual(['Updated', 1]);
        expect(queryBuilder['_select']).toBe('*');
        expect(queryBuilder['operationsChain']).not.toContain('select');
        expect(queryBuilder['values']).toEqual([1]);
      });

      it('should allow update after count(false) with a prior select (removeSelect edge case)', async () => {
        const { getClient } = (await import('../client'));
        const calls: Array<{ sql: string; params: any[] }> = [];
        getClient().query.mockImplementation((sql: string, params: any[]) => {
          calls.push({ sql, params: [...params] });
          return Promise.resolve({ rows: [{ count: '5' }], rowCount: 1 });
        });

        queryBuilder
          .select(['id', 'name'])
          .where('status', '=', 'active');
        await queryBuilder.count(false);
        await queryBuilder.update(['status'], ['inactive'], false);

        expect(calls).toHaveLength(2);
        expect(calls[0].sql).toBe(
          `SELECT count(${TABLE_NAME}.*) FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.status = $1`,
        );
        expect(calls[0].params).toEqual(['active']);
        expect(calls[1].sql).toBe(
          `UPDATE ${TABLE_NAME} SET status = $1 \nWHERE ${TABLE_NAME}.status = $2`,
        );
        expect(calls[1].params).toEqual(['inactive', 'active']);
        expect(queryBuilder['_select']).toBe('*');
        expect(queryBuilder['operationsChain']).not.toContain('select');
      });

      it('should allow get after select + update(false) (removeSelect clears for subsequent get)', async () => {
        const { getClient } = (await import('../client'));
        const calls: Array<{ sql: string; params: any[] }> = [];
        getClient().query.mockImplementation((sql: string, params: any[]) => {
          calls.push({ sql, params: [...params] });
          return Promise.resolve({ rows: [{ id: 1, name: 'Updated' }], rowCount: 1 });
        });

        queryBuilder
          .select(['id', 'name'])
          .where('id', '=', 1);
        await queryBuilder.get(false);
        await queryBuilder.update(['name'], ['Updated'], false);
        await queryBuilder.get();

        expect(calls).toHaveLength(3);
        expect(calls[2].sql).toBe(
          `SELECT * FROM ${TABLE_NAME} \nWHERE ${TABLE_NAME}.id = $1`,
        );
        expect(calls[2].params).toEqual([1]);
      });
    });
  });
});
