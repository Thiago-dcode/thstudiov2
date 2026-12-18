import { requireEnv } from '@repo/common-lib/utils/require-env';
import { UserSessionsRepository } from '@repo/database/repositories/user-sessions';
import type { MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { verify } from 'hono/jwt';
import { intelligenceLogger } from '../logging.js';

export type AuthUser = { id: number };

/** The env of every route behind `requireAuth`: handlers read `c.get('user')`. */
export type AuthEnv = { Variables: { user: AuthUser } };

type RejectReason =
  'missing_token' | 'invalid_token' | 'invalid_payload' | 'session_inactive';

const log = intelligenceLogger('auth', { operation: 'authenticate' });
const userSessions = new UserSessionsRepository();

/** The reason is logged, never returned: every 401 looks the same to the client. */
const reject = (
  reason: RejectReason,
  details: { error_name?: string; user_id?: number } = {},
) => {
  log.warn('Authentication rejected', { status_code: 401, reason, ...details });
  return new HTTPException(401);
};

const bearerToken = (header: string | undefined) => {
  const [type, token] = header?.split(' ') ?? [];
  return type === 'Bearer' ? token : undefined;
};

const isId = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) > 0;

/** The ids of a verified payload, or `null` when it isn't the one apps/api signs (`UserPayload`). */
const readPayload = (payload: Record<string, unknown>) => {
  const { id, email, user_auth_device_id, role } = payload;
  if (!isId(id) || !isId(user_auth_device_id)) return null;
  if (typeof email !== 'string' || !email) return null;
  if (typeof (role as { id?: unknown } | null | undefined)?.id !== 'number') {
    return null;
  }
  return { id, user_auth_device_id };
};

/**
 * Requires a user token issued by apps/api whose session is still live, and sets `user`. The
 * session is checked on every request, so a logout or a ban takes effect at once.
 */
export const requireAuth: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const token = bearerToken(c.req.header('Authorization'));
  if (!token) throw reject('missing_token');

  // Outside the `try`: a missing secret is our fault (500), not the client's (401).
  const secret = requireEnv('JWT_SECRET');
  let payload: Record<string, unknown>;
  try {
    // `iat: false`: the api's clock may be slightly ahead of ours.
    payload = await verify(token, secret, { alg: 'HS256', iat: false });
  } catch (error) {
    // Only the name: Hono puts the whole token in the message.
    throw reject('invalid_token', {
      error_name: error instanceof Error ? error.name : undefined,
    });
  }

  const claims = readPayload(payload);
  if (!claims) throw reject('invalid_payload');

  const { id, user_auth_device_id } = claims;
  const active = await userSessions.hasActiveSession({
    user_id: id,
    user_auth_device_id,
    token,
  });
  if (!active) throw reject('session_inactive', { user_id: id });

  c.set('user', { id });
  await next();
};
