/**
 * Plan AC-37, AC-38, AC-40, AC-63, checked independently of layout.test.ts: what `ports.ts` and the
 * configs declare, the factory's exhaustive switch, the `'memory'` case of the composition root,
 * import-time purity of every message-service module, and the README checklist.
 */
const spies = vi.hoisted(() => ({ queue: vi.fn(), worker: vi.fn(), redis: vi.fn(), configReads: vi.fn() }));
vi.mock('bullmq', async () => {
    const actual = await vi.importActual<typeof import('bullmq')>('bullmq');
    return {
        ...actual,
        Queue: vi.fn().mockImplementation(function (...args: unknown[]) {
            spies.queue(...args);
            return { on: vi.fn(), close: vi.fn() };
        }),
        Worker: vi.fn().mockImplementation(function (...args: unknown[]) {
            spies.worker(...args);
            return { on: vi.fn(), close: vi.fn() };
        }),
    };
});
vi.mock('ioredis', () => ({
    default: vi.fn().mockImplementation(function (...args: unknown[]) {
        spies.redis(...args);
        return {};
    }),
}));
vi.mock('@repo/common-lib/config/utils', () => ({
    getConfigValue: (key: string) => {
        spies.configReads(key);
        return { url: 'redis://stub' };
    },
}));

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
/** Source without comments, so doc text never satisfies or breaks a check. */
const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('AC-37: ports.ts', () => {
    it('AC-37: declares no driver config types and lists both drivers', () => {
        const ports = code('ports.ts');
        expect(ports).not.toMatch(/\b(BullMqMessageConfig|MessageServiceConfig|ConnectionOptions)\b/);
        expect(ports).toMatch(/MessageServiceDriverType\s*=\s*'bullmq'\s*\|\s*'memory'/);
        expect(ports).not.toMatch(/from\s+['"](bullmq|ioredis)['"]/);
        expect(ports).toMatch(/lifecycleLogs\?:\s*boolean/);
        expect(ports).toMatch(/unknownJobs\?:\s*'fail'\s*\|\s*'retry'/);
        expect(ports).toMatch(/ping\(\):\s*Promise<void>/);
    });
});

describe('AC-38: configs and factory', () => {
    it('AC-38: each adapter declares its own config with its driver literal', () => {
        expect(code('adapters/bullmq/config.ts')).toMatch(/BullMqMessageConfig[\s\S]*driver:\s*'bullmq'/);
        expect(code('adapters/in-memory/config.ts')).toMatch(/InMemoryMessageConfig[\s\S]*driver:\s*'memory'/);
    });

    it('AC-38: the factory declares the union and switches exhaustively with a never default', () => {
        const factory = code('factory-message.service.ts');
        expect(factory).toMatch(/export type MessageServiceConfig\s*=\s*BullMqMessageConfig\s*\|\s*InMemoryMessageConfig/);
        expect(factory).toMatch(/case 'bullmq'/);
        expect(factory).toMatch(/case 'memory'/);
        expect(factory).toMatch(/:\s*never\s*=/);
    });

    it('AC-38: each case builds all five ports of its adapter', async () => {
        const { FactoryMessageService } = await import('../factory-message.service');
        for (const service of [
            FactoryMessageService.create({ driver: 'memory' }),
            FactoryMessageService.create({ driver: 'bullmq', connection: { url: 'redis://stub' } }),
        ]) {
            expect(Object.keys(service).sort()).toEqual(['admin', 'consumer', 'inspector', 'producer', 'scheduler']);
            for (const port of Object.values(service)) expect(typeof (port as { close: unknown }).close).toBe('function');
        }
        // The first import transforms the factory and both adapters (bullmq included): slow when the whole suite loads at once.
    }, 90_000);
});

describe('AC-40: composition root', () => {
    it("AC-40: messagingConfig has a 'memory' case returning { driver: 'memory' } and the driver stays 'bullmq'", () => {
        const source = fs
            .readFileSync(path.resolve(ROOT, '..', '..', 'config', 'messaging.ts'), 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/^\s*\/\/.*$/gm, '');
        expect(source).toMatch(/case 'memory':[\s\S]{0,80}return \{ driver: 'memory' \}/);
        expect(source).toMatch(/messagingDriver:\s*MessageServiceDriverType\s*=\s*'bullmq'/);
    });

    it('AC-40/import purity: importing config/messaging, the index and every adapter file opens no connection and reads no config', async () => {
        await import('../../../config/messaging');
        await import('../index');
        for (const file of fs.readdirSync(path.join(ROOT, 'adapters/bullmq')).filter((f) => f.endsWith('.ts'))) {
            await import(`../adapters/bullmq/${file.replace(/\.ts$/, '')}`);
        }
        for (const file of fs.readdirSync(path.join(ROOT, 'adapters/in-memory')).filter((f) => f.endsWith('.ts'))) {
            await import(`../adapters/in-memory/${file.replace(/\.ts$/, '')}`);
        }
        expect(spies.queue).not.toHaveBeenCalled();
        expect(spies.worker).not.toHaveBeenCalled();
        expect(spies.redis).not.toHaveBeenCalled();
        expect(spies.configReads).not.toHaveBeenCalled();
    });
});

describe('AC-63: README', () => {
    it('AC-63: documents the layout, the five-step "Adding an adapter" checklist and the in-memory limits', () => {
        const readme = read('README.md');
        expect(readme).toMatch(/## Adding an adapter/);
        const checklist = readme.slice(readme.indexOf('## Adding an adapter')).split(/\n## /)[0]!;
        const steps = checklist.match(/^\d+\. /gm) ?? [];
        expect(steps).toHaveLength(5);
        expect(checklist).toMatch(/index\.ts/);
        expect(checklist).toMatch(/describeMessageServiceContract/);
        expect(checklist).toMatch(/messagingDriver/);
        for (const word of ['ports', 'adapters', 'factory', 'config/messaging']) expect(readme).toContain(word);
        for (const limit of [/single process/i, /cron/i, /rateLimit/, /priority/i, /removeOnComplete/]) expect(readme).toMatch(limit);
    });
});
