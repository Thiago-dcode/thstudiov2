import { logBuffer, logService, type LogEntry } from '@repo/logging/config/logging';
import { jobTraceId } from '../job-trace';

// Moved from @repo/logging's log-service.factories test: jobTraceId is job-trace's, not logging's.
let added: LogEntry[];
beforeEach(() => {
  added = [];
  vi.spyOn(logBuffer, 'add').mockImplementation(function (_logContext, entry) {
    added.push(entry);
  });
});
afterEach(() => vi.restoreAllMocks());

describe('AC-29: jobTraceId', () => {
  const job = (metadata: unknown) => ({ opts: { telemetry: { metadata } } }) as never;

  it('AC-29: returns the id of a valid carrier', () => {
    expect(jobTraceId(job(JSON.stringify({ v: 1, id: 'T' })))).toBe('T');
  });

  it('AC-29: returns null for a missing, malformed or wrong-version carrier, and for no job', () => {
    expect(jobTraceId({ opts: {} } as never)).toBeNull();
    expect(jobTraceId(job('not json'))).toBeNull();
    expect(jobTraceId(job(JSON.stringify({ v: 2, id: 'T' })))).toBeNull();
    expect(jobTraceId(job(JSON.stringify({ v: 1, id: 7 })))).toBeNull();
    expect(jobTraceId(job(42))).toBeNull();
    expect(jobTraceId(undefined)).toBeNull();
    expect(jobTraceId(null)).toBeNull();
  });

  it('AC-29: a worker job logger reads it: logService.worker({ id: jobTraceId(job) })', () => {
    logService.worker({ defaultOptions: { channel: 'media' }, id: jobTraceId(job(JSON.stringify({ v: 1, id: 'J' }))) }).info('x');
    expect(added[0]).toMatchObject({ service: 'worker', channel: 'media', id: 'J' });
  });
});
