import fs from 'node:fs';
import path from 'node:path';
import type { MessageService } from '@repo/messaging/services/message-service';

const holder = vi.hoisted(() => ({ service: undefined as MessageService | undefined, factoryCalls: [] as string[] }));

// The driver-choosing config is the boundary: replaced by the in-memory service.
vi.mock('@repo/messaging/config/messaging', async () => {
  const { memoryMessagingModule } = await vi.importActual<any>('src/common/testing/memory-messaging');
  const real = memoryMessagingModule(holder);
  return {
    ...real,
    jobConsumer: () => (holder.factoryCalls.push('jobConsumer'), real.jobConsumer()),
    jobProducer: () => (holder.factoryCalls.push('jobProducer'), real.jobProducer()),
    queueInspector: () => (holder.factoryCalls.push('queueInspector'), real.queueInspector()),
  };
});

import { Inject, Injectable, Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { defineQueue, type JobHandlers, type QueueInspector } from '@repo/messaging/services/message-service';
import { createMemoryMessaging, eventually, storedJob } from 'src/common/testing/memory-messaging';
import { ConsumerRegistry } from '../consumer-registry';
import { MessagingModule } from '../messaging.module';
import { JOB_CONSUMER, JOB_PRODUCER, QUEUE_INSPECTOR } from '../messaging.tokens';
import { QueueConsumer } from '../queue-consumer';

const SRC = path.resolve(__dirname, '../../..');
const GLUE = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(file, 'utf8');
const rel = (file: string) => path.relative(SRC, file).split(path.sep).join('/');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });

const isTestFile = (file: string) =>
  /\.(spec|test)\.ts$/.test(file) || file.split(path.sep).includes('__tests__') || file.split(path.sep).includes('testing');

/** Module specifiers a file imports (static, dynamic, require), comments ignored. */
const importsOf = (source: string) => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)].map((m) => m[1]!);
};

type Jobs = { greet: { name: string } };
const queue = defineQueue<Jobs>('module-spec');

@Injectable()
class Greeter {
  greeted: string[] = [];
  greet(name: string) {
    this.greeted.push(name);
    return `hi ${name}`;
  }
}

/** A subclass keeps its own constructor dependencies; the consumer comes in by property injection. */
@Injectable()
class GreetConsumer extends QueueConsumer<Jobs> {
  readonly queue = queue;
  readonly handlers: JobHandlers<Jobs> = {
    greet: async (job) => this.greeter.greet(job.payload.name),
  };
  constructor(@Inject(Greeter) private readonly greeter: Greeter) {
    super();
  }
}

@Injectable()
class NeedsInspector {
  constructor(@Inject(QUEUE_INSPECTOR) readonly inspector: QueueInspector) {}
}

/** Does not import MessagingModule: the tokens must come from the global module. */
@Module({ providers: [Greeter, GreetConsumer, NeedsInspector] })
class FeatureModule {}

describe('MessagingModule', () => {
  let lines: LogEntry[];
  let app: INestApplication | undefined;

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    holder.service = createMemoryMessaging();
    holder.factoryCalls.length = 0;
    app = undefined;
  });
  afterEach(async () => {
    await app?.close();
    await holder.service?.consumer.close();
    await holder.service?.producer.close();
    vi.restoreAllMocks();
  });

  it('AC-9: provides JOB_CONSUMER / JOB_PRODUCER / QUEUE_INSPECTOR from jobConsumer() / jobProducer() / queueInspector(), plus the registry', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [MessagingModule] }).compile();

    expect(moduleRef.get(JOB_CONSUMER)).toBe(holder.service!.consumer);
    expect(moduleRef.get(JOB_PRODUCER)).toBe(holder.service!.producer);
    expect(moduleRef.get(QUEUE_INSPECTOR)).toBe(holder.service!.inspector);
    expect(moduleRef.get(ConsumerRegistry)).toBeInstanceOf(ConsumerRegistry);
    expect([...holder.factoryCalls].sort()).toEqual(['jobConsumer', 'jobProducer', 'queueInspector']);
    await moduleRef.close();
  });

  it('AC-9/AC-10: global module; a QueueConsumer subclass with its own constructor deps starts on bootstrap, registers, consumes, and stops on close', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [MessagingModule, FeatureModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });

    // Before bootstrap: nothing consumes yet.
    expect(moduleRef.get(ConsumerRegistry).handles()).toHaveLength(0);
    expect(moduleRef.get(NeedsInspector).inspector).toBe(holder.service!.inspector);

    await app.init();
    const registry = moduleRef.get(ConsumerRegistry);
    expect(registry.handles().map((handle) => handle.queue)).toEqual(['module-spec']);
    expect(lines.filter((line) => line.message === 'Queue consumer started')).toHaveLength(1);

    const { id } = await holder.service!.producer.enqueue(queue, 'greet', { name: 'ada' });
    await eventually(() => storedJob(holder.service!, queue.name, id!)?.state === 'completed');
    expect(moduleRef.get(Greeter).greeted).toEqual(['ada']);
    expect(storedJob(holder.service!, queue.name, id!).returnvalue).toBe('hi ada');

    await app.close();
    app = undefined;
    expect(registry.handles()).toHaveLength(0);
    expect(lines.filter((line) => line.message === 'Queue consumer stopped')).toHaveLength(1);
  });

  it('AC-9: only messaging.module.ts and main.ts import @repo/messaging/config/messaging (non-test files)', () => {
    const importers = walk(SRC)
      .filter((file) => !isTestFile(file))
      .filter((file) => importsOf(read(file)).includes('@repo/messaging/config/messaging'))
      .map(rel)
      .sort();
    expect(importers).toEqual(['common/messaging/messaging.module.ts', 'main.ts']);
  });

  it('AC-9: the other glue files import from @repo/messaging only port types from services/message-service', () => {
    const glueFiles = fs
      .readdirSync(GLUE)
      .filter((name) => name.endsWith('.ts') && name !== 'messaging.module.ts')
      .map((name) => path.join(GLUE, name));
    expect(glueFiles.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const file of glueFiles) {
      const source = read(file);
      for (const match of source.matchAll(/^\s*import\s+(type\s+)?[^;]*?from\s+['"](@repo\/messaging[^'"]*)['"]/gm)) {
        const [, typeOnly, specifier] = match;
        if (specifier !== '@repo/messaging/services/message-service' || !typeOnly) {
          offenders.push(`${path.basename(file)}: ${typeOnly ? 'import type' : 'import'} ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('AC-15: app.module.ts imports MessagingModule and has no BullModule', () => {
    const appModule = read(path.join(SRC, 'app.module.ts'));
    expect(importsOf(appModule)).toContain('./common/messaging/messaging.module');
    const imports = appModule.slice(appModule.indexOf('@Module('));
    expect(imports).toMatch(/\bMessagingModule,/);
    expect(appModule).not.toMatch(/BullModule/);
    expect(importsOf(appModule).some((spec) => spec.includes('bullmq'))).toBe(false);
  });

  it('AC-15: ServicesModule neither imports nor exports BullModule', () => {
    const servicesModule = read(path.join(SRC, 'common/services/services.module.ts'));
    expect(servicesModule).not.toMatch(/BullModule|getQueueToken/);
  });

  it('AC-15: no module calls BullModule.registerQueue', () => {
    const hits = walk(SRC)
      .filter((file) => file !== __filename)
      .filter((file) => /registerQueue\s*\(/.test(read(file)))
      .map(rel);
    expect(hits).toEqual([]);
  });
});
