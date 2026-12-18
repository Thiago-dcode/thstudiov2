import { sign } from 'hono/jwt';

export const TEST_JWT_SECRET = 'test-secret-for-specs';
export const TEST_USER_EMAIL = 'ross@example.com';

/** Seconds since the epoch, the unit of the JWT time claims. */
export const nowInSeconds = () => Math.floor(Date.now() / 1000);

/** What apps/api signs at login: the user's row plus the device id. */
export const userPayload = () => ({
  id: 7,
  email: TEST_USER_EMAIL,
  username: 'ross-the-painter',
  role: { id: 2, name: 'user' },
  language: 'en',
  user_auth_device_id: 31,
  iat: nowInSeconds(),
  exp: nowInSeconds() + 3600,
});

/** Signs like apps/api does (HS256, shared secret). A claim set to `undefined` is left out. */
export const signToken = (
  claims: Record<string, unknown> = {},
  {
    secret = TEST_JWT_SECRET,
    alg = 'HS256',
  }: { secret?: string; alg?: 'HS256' | 'HS512' } = {},
) => sign({ ...userPayload(), ...claims }, secret, alg);

/** The headers of a signed-in request. The spec must stub `JWT_SECRET` and the session lookup. */
export const authHeaders = async () => ({
  Authorization: `Bearer ${await signToken()}`,
});
