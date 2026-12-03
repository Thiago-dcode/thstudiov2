import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ServiceUnavailableException } from '@nestjs/common';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { getLockClient } from './cron-lock';

const LOCK_KEY = 'media-notification:tombstone-serialization';
const LOCK_TTL_MS = 60_000;
const LOCK_WAIT_MS = 15_000;
const LOCK_RETRY_MS = 25;

const RENEW_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
const RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

let localTail: Promise<void> = Promise.resolve();
const serializationContext = new AsyncLocalStorage<boolean>();

/** Single-process fallback for tests and local single-instance runs without Redis. */
async function runLocal<T>(work: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = localTail;
  localTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await serializationContext.run(true, work);
  } finally {
    release();
  }
}

/**
 * Serializes the CREATE_UPDATE_MEDIA persist/sign/push path with every tombstone mark.
 * The Redis lease is renewed while the protected work runs; a mark cannot commit between a
 * notification check and its persistence or socket delivery. Unit tests use a process-local lock.
 */
export async function withMediaNotificationSerialization<T>(
  work: () => Promise<T>,
): Promise<T> {
  if (serializationContext.getStore()) return work();
  if (getConfigValue('app').env === 'test') return runLocal(work);

  const client = await getLockClient();
  if (!client) {
    if (!getConfigValue('app').isProduction) return runLocal(work);
    throw new ServiceUnavailableException(
      'Media notification serialization is temporarily unavailable',
    );
  }

  const token = randomUUID();
  const deadline = Date.now() + LOCK_WAIT_MS;
  let acquired = false;
  while (!acquired && Date.now() < deadline) {
    const reply = await client.set(LOCK_KEY, token, {
      condition: 'NX',
      expiration: { type: 'PX', value: LOCK_TTL_MS },
    });
    acquired = reply === 'OK';
    if (!acquired) {
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
  }

  if (!acquired) {
    throw new ServiceUnavailableException(
      'Media notification serialization is temporarily busy',
    );
  }

  let leaseLost = false;
  let renewal: Promise<void> | null = null;
  const heartbeat = setInterval(() => {
    renewal = (async () => {
      try {
        const reply = await client.eval(RENEW_SCRIPT, {
          keys: [LOCK_KEY],
          arguments: [token, String(LOCK_TTL_MS)],
        });
        if (Number(reply) !== 1) leaseLost = true;
      } catch {
        leaseLost = true;
      }
    })();
  }, Math.floor(LOCK_TTL_MS / 3));
  heartbeat.unref();

  let result!: T;
  let workFailed = false;
  let workError: unknown;
  try {
    result = await serializationContext.run(true, work);
  } catch (error) {
    workFailed = true;
    workError = error;
  } finally {
    clearInterval(heartbeat);
    await renewal;
    try {
      await client.eval(RELEASE_SCRIPT, {
        keys: [LOCK_KEY],
        arguments: [token],
      });
    } catch {
      // The lease expires if the client cannot release it.
    }
  }
  if (leaseLost) {
    throw new ServiceUnavailableException(
      'Media notification serialization was interrupted',
    );
  }
  if (workFailed) throw workError;
  return result;
}
