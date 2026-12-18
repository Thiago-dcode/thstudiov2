import { logBuffer, type LogEntry } from '@repo/backend-lib/config/logging';
import {
  nowInSeconds,
  signToken,
  TEST_JWT_SECRET,
  TEST_USER_EMAIL,
  userPayload,
} from '../../../__tests__/auth-token.js';
import { createApp } from '../../../core/app.js';
import { portfoliosService } from '../../../modules/portfolios/portfolios.service.js';
import { v1Routes } from '../../../v1.routes.js';

const { hasActiveSession } = vi.hoisted(() => ({ hasActiveSession: vi.fn() }));
vi.mock('@repo/database/repositories/user-sessions', () => ({
  UserSessionsRepository: class {
    hasActiveSession = hasActiveSession;
  },
}));

const PORTFOLIO = '/api/v1/portfolios/p1';
const UNAUTHORIZED = { error: 'Unauthorized' };

// A module mounted on v1 later on: protected without asking for it, and it shows what handlers see.
const seenUser = vi.fn();
v1Routes.get('/auth-spec-probe', (c) => {
  seenUser(c.get('user'));
  return c.json({ ok: true });
});

const base64url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

/** `hono/jwt` refuses to sign with `alg: none`, so build that token by hand. */
const unsignedToken = () =>
  `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(userPayload())}.`;

const tamperedToken = async () => {
  const [header, , signature] = (await signToken()).split('.');
  return `${header}.${base64url({ ...userPayload(), id: 1 })}.${signature}`;
};

const bearer = (token: string) => `Bearer ${token}`;

const request = (authorization?: string, path = PORTFOLIO, method = 'GET') =>
  createApp().request(path, {
    method,
    headers:
      authorization === undefined ? {} : { Authorization: authorization },
  });

let lines: LogEntry[];
let printed: unknown[];
let findById: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  lines = [];
  printed = [];
  vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
  vi.spyOn(logBuffer, 'add').mockImplementation((_context, entry) => {
    lines.push(entry);
  });
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      printed.push(args);
    });
  }
  findById = vi
    .spyOn(portfoliosService, 'findById')
    .mockResolvedValue({ id: 'p1' });
  hasActiveSession.mockResolvedValue(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const rejections = () =>
  lines.filter((line) => line.message === 'Authentication rejected');

/** Nothing logged or printed may hold the token, any part of it, or what its payload says. */
const expectNothingLeaked = (authorization = '') => {
  const output = JSON.stringify([lines, printed]);
  const secrets = [
    TEST_JWT_SECRET,
    TEST_USER_EMAIL,
    userPayload().username,
    ...authorization
      .split(/[\s.]+/)
      .filter((part) => part && part !== 'Bearer' && part !== 'Basic'),
  ];
  for (const secret of secrets) expect(output).not.toContain(secret);
};

type Rejection = {
  name: string;
  authorization: () => Promise<string | undefined>;
  reason: string;
  error_name?: string;
};

const withoutLookup: Rejection[] = [
  {
    name: 'no Authorization header',
    authorization: async () => undefined,
    reason: 'missing_token',
  },
  {
    name: 'a Basic scheme',
    authorization: async () => `Basic ${await signToken()}`,
    reason: 'missing_token',
  },
  {
    name: 'a lowercase bearer scheme',
    authorization: async () => `bearer ${await signToken()}`,
    reason: 'missing_token',
  },
  {
    name: 'a token without a scheme',
    authorization: async () => signToken(),
    reason: 'missing_token',
  },
  {
    name: 'a scheme without a token',
    authorization: async () => 'Bearer',
    reason: 'missing_token',
  },
  {
    name: 'a malformed token',
    authorization: async () => bearer('zzmalformedzz'),
    reason: 'invalid_token',
    error_name: 'JwtTokenInvalid',
  },
  {
    name: 'a wrong signature',
    authorization: async () =>
      bearer(await signToken({}, { secret: 'another-secret' })),
    reason: 'invalid_token',
    error_name: 'JwtTokenSignatureMismatched',
  },
  {
    name: 'a payload changed after signing',
    authorization: async () => bearer(await tamperedToken()),
    reason: 'invalid_token',
    error_name: 'JwtTokenSignatureMismatched',
  },
  {
    name: 'an expired token',
    authorization: async () =>
      bearer(await signToken({ exp: nowInSeconds() - 10 })),
    reason: 'invalid_token',
    error_name: 'JwtTokenExpired',
  },
  {
    name: 'an HS512 token signed with the right secret',
    authorization: async () => bearer(await signToken({}, { alg: 'HS512' })),
    reason: 'invalid_token',
  },
  {
    name: 'an alg: none token',
    authorization: async () => bearer(unsignedToken()),
    reason: 'invalid_token',
  },
];

const badPayloads: [string, Record<string, unknown>][] = [
  ['no id', { id: undefined }],
  ['no email', { email: undefined }],
  ['no user_auth_device_id', { user_auth_device_id: undefined }],
  ['no role', { role: undefined }],
  ['a null role', { role: null }],
  ['a role without an id', { role: { name: 'user' } }],
  ['a role with a string id', { role: { id: '2' } }],
  ['a string id', { id: '7' }],
  ['a fractional id', { id: 7.5 }],
  ['a string user_auth_device_id', { user_auth_device_id: '31' }],
  ['a fractional user_auth_device_id', { user_auth_device_id: 31.5 }],
];

const allRejections: Rejection[] = [
  ...withoutLookup,
  ...badPayloads.map(([name, claims]) => ({
    name: `a payload with ${name}`,
    authorization: async () => bearer(await signToken(claims)),
    reason: 'invalid_payload',
  })),
];

describe('requireAuth', () => {
  it('AC-1: lets a valid token with a live session through to the handler', async () => {
    const token = await signToken();

    const res = await request(bearer(token));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { id: 'p1' } });
    expect(findById).toHaveBeenCalledWith('p1');
    expect(hasActiveSession).toHaveBeenCalledTimes(1);
    expect(hasActiveSession).toHaveBeenCalledWith({
      user_id: 7,
      user_auth_device_id: 31,
      token,
    });
  });

  it('AC-1: gives handlers exactly { id }, nothing else from the payload', async () => {
    const res = await request(
      bearer(await signToken()),
      '/api/v1/auth-spec-probe',
    );

    expect(res.status).toBe(200);
    expect(seenUser.mock.calls).toStrictEqual([[{ id: 7 }]]);
  });

  it.each(withoutLookup)(
    'AC-2: answers 401 without a lookup for $name',
    async ({ authorization }) => {
      const res = await request(await authorization());

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(UNAUTHORIZED);
      expect(hasActiveSession).not.toHaveBeenCalled();
      expect(findById).not.toHaveBeenCalled();
    },
  );

  it.each(badPayloads)(
    'AC-3: answers 401 without a lookup for a signed payload with %s',
    async (_name, claims) => {
      const res = await request(bearer(await signToken(claims)));

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(UNAUTHORIZED);
      expect(hasActiveSession).not.toHaveBeenCalled();
      expect(findById).not.toHaveBeenCalled();
    },
  );

  it('AC-4: answers 401 when no live session matches', async () => {
    hasActiveSession.mockResolvedValue(false);

    const res = await request(bearer(await signToken()));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(UNAUTHORIZED);
    expect(hasActiveSession).toHaveBeenCalledTimes(1);
    expect(findById).not.toHaveBeenCalled();
  });

  it('AC-5: every 401 is the same response, whatever the reason', async () => {
    const snapshot = async (res: Response) => ({
      status: res.status,
      statusText: res.statusText,
      headers: [...res.headers],
      body: await res.text(),
    });
    const responses = [];
    for (const { authorization } of allRejections) {
      responses.push(await snapshot(await request(await authorization())));
    }
    hasActiveSession.mockResolvedValue(false);
    responses.push(await snapshot(await request(bearer(await signToken()))));

    expect(responses[0]!.status).toBe(401);
    expect(responses[0]!.headers.map(([name]) => name)).not.toContain(
      'www-authenticate',
    );
    for (const response of responses) expect(response).toEqual(responses[0]);
  });

  it('AC-6, AC-11: a failed session lookup is a 500, and the handler does not run', async () => {
    hasActiveSession.mockRejectedValue(new Error('connection refused'));
    const authorization = bearer(await signToken());

    const res = await request(authorization);

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal Server Error' });
    expect(findById).not.toHaveBeenCalled();
    expect(rejections()).toEqual([]);
    expect(lines.map((line) => [line.level, line.operation])).toEqual([
      ['CRITICAL', 'request-error'],
      ['ERROR', 'access'],
    ]);
    expectNothingLeaked(authorization);
  });

  const v1Paths = ['/api/v1', '/api/v1/nope', '/api/v1/nope/deeper', PORTFOLIO];
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

  it.each(v1Paths.flatMap((path) => methods.map((method) => [method, path])))(
    'AC-7: %s %s needs a token',
    async (method, path) => {
      const res = await request(undefined, path, method);

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(UNAUTHORIZED);
    },
  );

  it('AC-7: an unknown v1 path is a 404 with a valid token', async () => {
    const res = await request(bearer(await signToken()), '/api/v1/nope');

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not Found' });
  });

  it('AC-7: paths outside /api/v1 need no token', async () => {
    // Neither client is connected here, so /health answers 503: reached, not rejected.
    expect((await request(undefined, '/health')).status).toBe(503);

    const res = await request(undefined, '/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not Found' });
    expect(rejections()).toEqual([]);
  });

  it('AC-9: accepts a token issued by a clock a few seconds ahead', async () => {
    const token = await signToken({ iat: nowInSeconds() + 5 });

    expect((await request(bearer(token))).status).toBe(200);
  });

  it.each(allRejections)(
    'AC-11: logs one warn line with the reason, and no secret, for $name',
    async ({ authorization, reason, error_name }) => {
      const header = await authorization();

      await request(header);

      expect(rejections()).toHaveLength(1);
      const line = rejections()[0]!;
      expect(line).toMatchObject({
        level: 'WARN',
        channel: 'auth',
        operation: 'authenticate',
        status_code: 401,
        extraInfo: { reason, ...(error_name && { error_name }) },
      });
      // `error_name` is the only detail allowed besides the reason.
      const { error_name: loggedName, ...rest } = line.extraInfo as Record<
        string,
        unknown
      >;
      expect(rest).toEqual({ reason });
      if (reason === 'invalid_token') expect(loggedName).toMatch(/^Jwt\w+$/);
      else expect(loggedName).toBeUndefined();
      expectNothingLeaked(header);
    },
  );

  it('AC-11, AC-12: logs the user of an inactive session in the details, not as authenticated', async () => {
    hasActiveSession.mockResolvedValue(false);
    const authorization = bearer(await signToken());

    await request(authorization);

    expect(rejections()).toHaveLength(1);
    expect(rejections()[0]).toMatchObject({
      level: 'WARN',
      channel: 'auth',
      operation: 'authenticate',
      status_code: 401,
    });
    expect(rejections()[0]!.extraInfo).toEqual({
      reason: 'session_inactive',
      user_id: 7,
    });
    for (const line of lines) {
      expect(line.request).toMatchObject({ user_id: null });
    }
    expectNothingLeaked(authorization);
  });

  it('AC-11, AC-12: an accepted request logs only its access line, with the user id', async () => {
    const authorization = bearer(await signToken());

    await request(authorization);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      operation: 'access',
      status_code: 200,
      request: { method: 'GET', route: '/api/v1/portfolios/:id', user_id: 7 },
    });
    expectNothingLeaked(authorization);
  });

  it('AC-12: an error thrown by a handler is logged with the user id', async () => {
    findById.mockRejectedValue(new Error('boom'));

    await request(bearer(await signToken()));

    expect(lines.map((line) => line.operation)).toEqual([
      'request-error',
      'access',
    ]);
    for (const line of lines) {
      expect(line.request).toMatchObject({ user_id: 7 });
    }
  });

  it.each([undefined, 'Bearer nope'])(
    'AC-12: user_id is null on a rejected request (%s)',
    async (authorization) => {
      await request(authorization);

      expect(lines).toHaveLength(2);
      for (const line of lines) {
        expect(line.request).toMatchObject({ user_id: null });
      }
    },
  );

  it('AC-12: user_id is null on a public request', async () => {
    await request(undefined, '/nope');

    expect(lines).toHaveLength(1);
    expect(lines[0]!.request).toMatchObject({ user_id: null });
  });
});
