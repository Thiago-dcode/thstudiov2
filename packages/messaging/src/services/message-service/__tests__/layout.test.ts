/**
 * Amendment 1 guardrail (AC-37, AC-38, AC-39, AC-40, AC-62): the message service stays split into
 * driver-neutral ports and self-contained adapters, with one composition root. A source scan, in the
 * style of `config/__tests__/logging-contract.test.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as index from '../index';

const SERVICE_DIR = path.resolve(__dirname, '..');
const MESSAGING_SRC = path.resolve(SERVICE_DIR, '..', '..');
const BACKEND_SRC = path.resolve(MESSAGING_SRC, '..', '..', 'backend-lib', 'src');
const WORKER_SRC = path.resolve(MESSAGING_SRC, '..', '..', '..', 'apps', 'worker', 'src');
/** Where queue code lives: this package, backend-lib (legacy QueueHelper) and the worker. */
const QUEUE_SOURCE_DIRS = [MESSAGING_SRC, BACKEND_SRC, WORKER_SRC];

const isTest = (file: string) => /[\\/]__tests__[\\/]/.test(file) || /\.(test|spec)\.ts$/.test(file);

function walk(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'dist' ? [] : walk(full);
        return entry.name.endsWith('.ts') ? [full] : [];
    });
}

const rel = (file: string) => path.relative(SERVICE_DIR, file).split(path.sep).join('/');
const read = (file: string) => fs.readFileSync(file, 'utf8');
const serviceSource = walk(SERVICE_DIR).filter((file) => !isTest(file));

/** Every module specifier a file imports or re-exports. */
const importsOf = (source: string) =>
    [...source.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => match[1]!);

describe('message-service layout', () => {
    it('scans the service', () => {
        expect(serviceSource.length).toBeGreaterThan(10);
    });

    it("AC-62: only adapters/bullmq/** mentions 'bullmq' or 'ioredis'", () => {
        const offenders = serviceSource
            .filter((file) => !rel(file).startsWith('adapters/bullmq/'))
            .filter((file) => importsOf(read(file)).some((spec) => spec === 'bullmq' || spec === 'ioredis' || spec.startsWith('bullmq/')))
            .map(rel);
        expect(offenders).toEqual([]);
    });

    it('AC-37: ports.ts exists, types.ts is gone, and the old bull-mq/ folder is gone', () => {
        expect(fs.existsSync(path.join(SERVICE_DIR, 'ports.ts'))).toBe(true);
        expect(fs.existsSync(path.join(SERVICE_DIR, 'types.ts'))).toBe(false);
        expect(fs.existsSync(path.join(SERVICE_DIR, 'bull-mq'))).toBe(false);
    });

    it('AC-62: ports.ts, define-queue.ts and errors.ts import nothing outside the folder but job-trace types', () => {
        for (const name of ['ports.ts', 'define-queue.ts', 'errors.ts']) {
            const source = read(path.join(SERVICE_DIR, name));
            for (const spec of importsOf(source)) {
                if (spec.startsWith('./')) continue;
                expect({ file: name, spec }).toEqual({ file: name, spec: '../../utils/job-trace' });
                expect(source).toMatch(/import type \{[^}]*\} from '\.\.\/\.\.\/utils\/job-trace'/);
            }
        }
    });

    it('AC-38/AC-62: there is no index.ts anywhere under adapters/**', () => {
        expect(serviceSource.map(rel).filter((file) => file.startsWith('adapters/') && file.endsWith('/index.ts'))).toEqual([]);
    });

    it('AC-38: each adapter has its files', () => {
        for (const file of ['producer', 'consumer', 'scheduler', 'admin', 'inspector', 'defer', 'options', 'config']) {
            expect(fs.existsSync(path.join(SERVICE_DIR, 'adapters', 'bullmq', `${file}.ts`))).toBe(true);
        }
        for (const file of ['producer', 'consumer', 'scheduler', 'admin', 'inspector', 'store', 'config']) {
            expect(fs.existsSync(path.join(SERVICE_DIR, 'adapters', 'in-memory', `${file}.ts`))).toBe(true);
        }
    });

    it('AC-40/AC-62: adapter classes are constructed only in factory-message.service.ts', () => {
        const offenders = QUEUE_SOURCE_DIRS.flatMap(walk)
            .filter((file) => !isTest(file))
            .filter((file) =>
                /new (BullMq(Producer|Consumer|Scheduler|QueueAdmin)|InMemory(Producer|Consumer|Scheduler|QueueAdmin|Store))\s*\(/.test(read(file)),
            )
            .map((file) => path.relative(MESSAGING_SRC, file));
        expect(offenders).toEqual([path.join('services', 'message-service', 'factory-message.service.ts')]);
    });

    it('AC-47: only the BullMQ consumer uses deferBullMqJob', () => {
        const users = serviceSource.filter((file) => /(?<!function )deferBullMqJob\(/.test(read(file))).map(rel);
        expect(users).toEqual(['adapters/bullmq/consumer.ts']);
    });

    it('AC-40/AC-62: FactoryMessageService.create( is called only in config/messaging.ts (messaging, backend-lib and worker source)', () => {
        const callers = QUEUE_SOURCE_DIRS.flatMap(walk)
            .filter((file) => !isTest(file))
            .filter((file) => read(file).includes('FactoryMessageService.create('))
            .map((file) => path.relative(MESSAGING_SRC, file));
        expect(callers).toEqual([path.join('config', 'messaging.ts')]);
    });

    it('AC-39/AC-62: the index exposes exactly the driver-neutral runtime surface', () => {
        expect(Object.keys(index).sort()).toEqual(
            ['ConsumerAlreadyRunningError', 'DeferJobError', 'FactoryMessageService', 'UnrecoverableJobError', 'defineQueue', 'isDeferJobError'].sort(),
        );
    });
});
