import { DatabaseConfig } from '@repo/common-lib/types/database';

// Mock the database driver before importing the client
vi.mock('pg', () => ({
  // A constructor mock: Vitest only allows `new` on a function implementation, not an arrow.
  Pool: vi.fn().mockImplementation(function () {
    return {
      connect: vi.fn().mockResolvedValue({}),
      end: vi.fn().mockResolvedValue({}),
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      on: vi.fn(),
    };
  }),
}));

// Now import after mocking
import { PostgresClient, initClient, killClient, getClientConfig } from '../client';

describe('Client Initialization', () => {
  const postgresConfig: DatabaseConfig = {
    client: 'postgres',
    host: 'localhost',
    port: 5432,
    username: 'postgres',
    password: 'password',
    database: 'test',
  };

  beforeEach(async () => {
    // Clear any existing client instance
    vi.resetModules();
    // Reset the module to clear the singleton
    await killClient();
  });

  describe('initClient function', () => {
    it.each([['mysql'], ['postgress'], ['invalid'], [undefined]])(
      'ignores the client setting (%s): it is always Postgres',
      async (value) => {
        const client = await initClient({ ...postgresConfig, client: value as any });

        expect(client).toBeInstanceOf(PostgresClient);
        // The query builder reads this, so it must always say postgres.
        expect(client.config.client).toBe('postgres');
        expect(getClientConfig()).toBe('postgres');
      },
    );

    it('should create a PostgreSQL client when postgres is specified', async () => {
      const client = await initClient(postgresConfig);
      expect(client).toBeInstanceOf(PostgresClient);
    });

    it('should return the same client instance on subsequent calls (singleton pattern)', async () => {
      const client1 = await initClient(postgresConfig);
      const client2 = await initClient(postgresConfig);

      expect(client1).toBe(client2);
    });

    it('should keep the one client and take the new settings when called again with a different config', async () => {
      const client1 = await initClient(postgresConfig);
      const client2 = await initClient({ ...postgresConfig, settings: { allowDrop: true } });

      expect(client2).toBe(client1);
      expect(client2.config.settings.allowDrop).toBe(true);
    });

    it('should report postgres as the client in use, and nothing once killed', async () => {
      expect(getClientConfig()).toBeNull();
      await initClient(postgresConfig);
      expect(getClientConfig()).toBe('postgres');
      await killClient();
      expect(getClientConfig()).toBeNull();
    });
  });

  describe('PostgresClient', () => {
    const fullPostgresConfig = {
      ...postgresConfig,
      settings: {
        allowUpdateWithoutWhere: false,
        allowDeleteWithoutWhere: false,
        allowTruncate: false,
        allowDrop: false,
        migrationsDirectory: 'migrations',
        seedDirectory: 'seeds',
      },
    };

    it('should be defined and instantiable', () => {
      const client = new PostgresClient(fullPostgresConfig);
      expect(client).toBeDefined();
      expect(client).toBeInstanceOf(PostgresClient);
    });

    it('should expose connect, disconnect and query', () => {
      const client = new PostgresClient(fullPostgresConfig);
      expect(typeof client.connect).toBe('function');
      expect(typeof client.disconnect).toBe('function');
      expect(typeof client.query).toBe('function');
    });
  });

  describe('Settings Configuration Edge Cases', () => {
    const baseConfig: DatabaseConfig = {
      client: 'postgres',
      host: 'localhost',
      port: 5432,
      username: 'postgres',
      password: 'password',
      database: 'test',
    };

    beforeEach(async () => {
      vi.resetModules();
      await killClient();
    });

    it('should use default settings when no settings are provided', async () => {
      const client = await initClient(baseConfig);
      expect(client.config.settings).toEqual({
        allowUpdateWithoutWhere: false,
        allowDeleteWithoutWhere: false,
        allowTruncate: false,
        allowDrop: false,
        migrationsDirectory: expect.any(String),
        seedDirectory: expect.any(String),
      });
    });

    it('should merge partial settings with default settings', async () => {
      const configWithPartialSettings: DatabaseConfig = {
        ...baseConfig,
        settings: {
          allowUpdateWithoutWhere: true,
        },
      };
      
      const client = await initClient(configWithPartialSettings);
      expect(client.config.settings).toEqual({
        allowUpdateWithoutWhere: true,
        allowDeleteWithoutWhere: false, // Should use default value
        allowTruncate: false,
        allowDrop: false,
        migrationsDirectory: expect.any(String),
        seedDirectory: expect.any(String),
      });
    });

    it('should use provided settings when all settings are provided', async () => {
      const configWithFullSettings: DatabaseConfig = {
        ...baseConfig,
        settings: {
          allowUpdateWithoutWhere: true,
          allowDeleteWithoutWhere: true,
          allowTruncate: true,
          allowDrop: true,
          migrationsDirectory: 'custom-migrations',
        },
      };
      
      const client = await initClient(configWithFullSettings);
      expect(client.config.settings).toEqual({
        allowUpdateWithoutWhere: true,
        allowDeleteWithoutWhere: true,
        allowTruncate: true,
        allowDrop: true,
        migrationsDirectory: 'custom-migrations',
        seedDirectory: expect.any(String),
      });
    });

    it('should handle empty settings object', async () => {
      const configWithEmptySettings: DatabaseConfig = {
        ...baseConfig,
        settings: {},
      };
      
      const client = await initClient(configWithEmptySettings);
      expect(client.config.settings).toEqual({
        allowUpdateWithoutWhere: false,
        allowDeleteWithoutWhere: false,
        allowTruncate: false,
        allowDrop: false,
        migrationsDirectory: expect.any(String),
        seedDirectory: expect.any(String),
      });
    });

    it('should maintain settings consistency across multiple client initializations with same config', async () => {
      const configWithSettings: DatabaseConfig = {
        ...baseConfig,
        settings: {
          allowUpdateWithoutWhere: true,
        },
      };
      
      const client1 = await initClient(configWithSettings);
      const client2 = await initClient(configWithSettings);
      
      expect(client1.config.settings).toEqual(client2.config.settings);
      expect(client1).toBe(client2); // Should be same instance due to singleton
    });
  });
});
