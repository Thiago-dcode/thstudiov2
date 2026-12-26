vi.mock('@repo/payments/services/payment-service/stripe', () => ({ stripe: {}, stripeWebhookSecret: '' }));
vi.mock('@repo/messaging/job-dispatcher', async () => ({
  ...(await vi.importActual<any>('@repo/messaging/job-dispatcher')),
  JobDispatcher: {
    createGenerateSingleEntityMetadataJob: vi.fn(),
    createOrUpdateEmailPreferenceJob: vi.fn(),
  },
}));
vi.mock('src/common/utils/user-lock', () => ({
  withUserLock: vi.fn(async (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
}));

import { consoleLogger } from 'src/common/testing/console-logger';
import { hash } from '@repo/common-lib/utils/hash';
import { UserService } from '../users.service';

const EMAIL = 'victim@example.com';
const OLD_PASSWORD = 'OLDPASSWORD123';
const DELETION_CODE = '482913';
const NEW_PASSWORD = 'NEWPASSWORD456';
const TOKEN = 'SESSIONTOKENSECRET';

const baseUser = {
  id: 5, username: 'oldname', name: 'Ana', surname: 'Lopez', email: EMAIL, language: 'EN',
  username_reset_count: 0, next_username_reset: null as Date | null,
  password_reset_count: 0, next_password_reset: null as Date | null, deletion_requested_at: null,
};

let lines: any[] = [];

const build = async () => {
  lines = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => {
      try { lines.push(JSON.parse(String(line))); } catch { /* not a log line */ }
    });
  }
  const logService = consoleLogger({ defaultOptions: { channel: 'users' } });
  const user = { ...baseUser, password: await hash(OLD_PASSWORD) };
  const userRepository = {
    findById: vi.fn().mockResolvedValue(user),
    findOneByWithSecrets: vi.fn().mockResolvedValue(user),
    findOneBy: vi.fn().mockResolvedValue(user),
    usernameExists: vi.fn().mockResolvedValue(false),
    updateById: vi.fn(async (_id: number, data: object) => ({ ...user, ...data })),
    flagForDeletion: vi.fn().mockResolvedValue(new Date('2026-11-01T10:00:00Z')),
    unflagDeletion: vi.fn().mockResolvedValue(true),
  };
  const sessions = { expireAllForUser: vi.fn().mockResolvedValue(undefined) };
  const usernameHistory = {
    isReservedForOtherUser: vi.fn().mockResolvedValue(false),
    reserve: vi.fn(),
    release: vi.fn(),
  };
  const eventEmitter = { emit: vi.fn(), emitAsync: vi.fn().mockResolvedValue([]) };
  const service = new UserService(
    userRepository as never,
    eventEmitter as never,
    {} as never,
    {
      deleteManyCached: vi.fn().mockResolvedValue(undefined),
      cacheRemember: vi.fn(),
      // A pending account-deletion code, as `sendDeletionCode` leaves it.
      getCached: vi.fn().mockResolvedValue({
        hash: await hash(DELETION_CODE),
        attempts: 0,
        issued_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
      deleteCached: vi.fn().mockResolvedValue(undefined),
    } as never,
    { user: { id: user.id, token: TOKEN }, log: () => logService, traceCarrier: () => ({ service: 'api' }) } as never,
    {} as never,
    {} as never,
    {} as never,
    sessions as never,
    {} as never,
    usernameHistory as never,
  );
  return { service, userRepository };
};

const audit = (message: string) => lines.filter((l) => l.channel === 'users' && l.message === message);

describe('UserService audit lines', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-27: a username change gives info "Username changed" with the public handles and the subject user', async () => {
    const { service } = await build();
    await service.update(5, { username: 'newname' } as never);
    const [line] = audit('Username changed');
    expect(line.level).toBe('INFO');
    expect(line.operation).toBe('username-change');
    expect(line.extraInfo).toMatchObject({ previous_username: 'oldname', username: 'newname' });
    expect(line.extraInfo.user_id).toBe(5);
    expect(JSON.stringify(lines)).not.toContain(EMAIL);
  });

  it('AC-27: an unchanged username writes no line', async () => {
    const { service } = await build();
    await service.update(5, { username: 'oldname' } as never);
    expect(audit('Username changed')).toHaveLength(0);
  });

  it('AC-27: a password change gives "Password changed" and never the passwords or the token', async () => {
    const { service } = await build();
    await service.updatePassword(5, { old_password: OLD_PASSWORD, new_password: NEW_PASSWORD } as never);
    const [line] = audit('Password changed');
    expect(line.operation).toBe('password-change');
    expect(line.extraInfo).toEqual({ user_id: 5, other_sessions_revoked: true });
    expect(line.extraInfo.user_id).toBe(5);
    const dumped = JSON.stringify(lines);
    expect(dumped).not.toMatch(new RegExp(`${OLD_PASSWORD}|${NEW_PASSWORD}|${TOKEN}`));
  });

  it('AC-27: a wrong current password writes no success line', async () => {
    const { service } = await build();
    await expect(service.updatePassword(5, { old_password: 'wrong', new_password: NEW_PASSWORD } as never)).rejects.toThrow();
    expect(audit('Password changed')).toHaveLength(0);
  });

  it('AC-27: banUser gives warn "User banned" with the reason and the subject user', async () => {
    const { service } = await build();
    await service.banUser(8, 'spam');
    const [line] = audit('User banned');
    expect(line.level).toBe('WARN');
    expect(line.operation).toBe('ban');
    expect(line.extraInfo).toEqual({ user_id: 8, reason: 'spam' });
    expect(line.extraInfo.user_id).toBe(8);
  });

  it('AC-27: deletion request and cancel use a per-call operation', async () => {
    const { service } = await build();
    await service.requestDeletion(5, { code: DELETION_CODE, cancel_subscription: true } as never);
    await service.cancelDeletion(5);
    const [requested] = audit('Account deletion requested');
    const [cancelled] = audit('Account deletion cancelled');
    expect(requested.operation).toBe('account-deletion');
    expect(requested.extraInfo).toEqual({ user_id: 5, cancel_subscription: true });
    expect(cancelled.operation).toBe('account-deletion');
    expect(JSON.stringify(lines)).not.toMatch(new RegExp(`${DELETION_CODE}|${EMAIL}`));
  });

  it('AC-27: the audit messages are constants (no interpolated ids or names)', async () => {
    const { service } = await build();
    await service.update(5, { username: 'newname' } as never);
    await service.updatePassword(5, { old_password: OLD_PASSWORD, new_password: NEW_PASSWORD } as never);
    await service.banUser(8, 'spam');
    for (const line of lines.filter((l) => l.channel === 'users')) {
      expect(line.message).not.toMatch(/\d|newname|oldname/);
    }
  });
});
