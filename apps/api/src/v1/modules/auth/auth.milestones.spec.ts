jest.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: { customers: { create: jest.fn() } },
  stripeWebhookSecret: '',
}));
jest.mock('@repo/common-lib/utils/generate-uuid', () => ({
  generateUUID: jest.fn(async () => 'public-uuid'),
}));
jest.mock('src/common/utils/user-lock', () => ({
  ...jest.requireActual('src/common/utils/user-lock'),
  withUserLock: async (_key: string, _ttlMs: number, fn: () => Promise<unknown>) => fn(),
}));

import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { NotFoundException } from '@nestjs/common';
import { MailService } from '@repo/backend-lib/services/mail-service';
import { GoogleOauth2Service } from '@repo/backend-lib/services/googleapi-service';
import { hash } from '@repo/common-lib/utils/hash';
import { RequestService } from 'src/common/services/request.service';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { AuthService } from './auth.service';
import { UserService } from '../users/users.service';
import { UserOauthProvidersService } from '../user-oauth-providers/user-oauth-providers.service';
import { UserMilestonesService } from '../user-milestones/user-milestones.service';
import { UserAuthDevicesService } from '../user-auth-devices/user-auth-devices.service';
import { UserSessionsService } from '../user-sessions/user-sessions.service';
import { TwoFAMail } from './mails/twofa-mail';
import { PasswordRecoveryMail } from './mails/password-recovery-mail';
import { PasswordRecoveryAttemptsService } from './password-recovery-attempts/password-recovery-attempts.service';
import { RoleService } from '../roles/roles.service';
import { InvitationLinkService } from '../invitation-links/invitation-link.service';
import { UserBenefitService } from '../user-benefit/user-benefit.service';
import { WaitListService } from '../wait-list/wait-list.service';
import { UsernameHistoryRepository } from '../username-history/username-history.repository';

/** AC-5, AC-6, AC-11: when AuthService records `sign_up`, and that it can never cost the login. */
describe('AuthService sign_up milestone', () => {
  let service: AuthService;
  const logService = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), success: jest.fn(), critical: jest.fn() };

  const user = { id: 7, email: 'ana@example.com', language: 'EN', twofa_enabled: true, email_validated: false };
  const waitList = { id: 3, email: 'ana@example.com', validated_at: new Date(), status: 'INVITED' };
  const invitationLink = { id: 11, benefit_id: null, current_uses: 0, max_uses: 1 };
  const device = { id: 21, user_id: 7, user_agent: 'UA', ip_address: '1.2.3.4', disabled: false, blocked_at: null };

  const userRepository = {
    create: jest.fn(),
    updateById: jest.fn(),
    findOneByWithSecrets: jest.fn(),
    findOneBy: jest.fn(),
    importProviderAvatar: jest.fn(),
    generateUniqueUsername: jest.fn(),
    findOneCompacted: jest.fn(),
    deleteAccount: jest.fn(),
  };
  const userAuthDevicesService = { claimPreValidated: jest.fn(), getOneOrCreate: jest.fn(), update: jest.fn(), getOneByAuthDevice: jest.fn() };
  const userSessionsService = { handleSessionProcess: jest.fn(), sessionExists: jest.fn() };
  const requestService: Record<string, unknown> = {};
  const invitationLinkService = { validateCode: jest.fn(), updateById: jest.fn(), claimUse: jest.fn(), releaseUse: jest.fn() };
  const waitListService = { findByInvitationLinkId: jest.fn(), findByEmail: jest.fn(), updateById: jest.fn() };
  const googleOauth2Service = { getUserInfo: jest.fn() };
  const userOauthProvidersService = { findByProviderUserId: jest.fn(), upsert: jest.fn() };
  const milestones = { recordSignUp: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    for (const key of Object.keys(requestService)) delete requestService[key];
    Object.assign(requestService, {
      user_agent: 'UA',
      ip_address: '1.2.3.4',
      language: 'EN',
      log: () => logService,
      traceCarrier: () => ({ service: 'api' }),
    });
    milestones.recordSignUp.mockResolvedValue(true);
    userRepository.create.mockResolvedValue(user);
    userRepository.updateById.mockImplementation(async (_id, data) => ({ ...user, ...data }));
    userRepository.generateUniqueUsername.mockResolvedValue('artistab12cd34');
    userRepository.findOneCompacted.mockResolvedValue({ ...user, username: 'artistab12cd34', name: null });
    invitationLinkService.validateCode.mockResolvedValue(invitationLink);
    invitationLinkService.claimUse.mockResolvedValue(true);
    waitListService.findByInvitationLinkId.mockResolvedValue(waitList);
    userAuthDevicesService.getOneOrCreate.mockResolvedValue(device);
    userSessionsService.handleSessionProcess.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UserService, useValue: userRepository },
        { provide: GoogleOauth2Service, useValue: googleOauth2Service },
        { provide: UserOauthProvidersService, useValue: userOauthProvidersService },
        { provide: UserMilestonesService, useValue: milestones },
        { provide: JwtService, useValue: { signAsync: jest.fn().mockResolvedValue('jwt-token') } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: UserAuthDevicesService, useValue: userAuthDevicesService },
        { provide: RequestService, useValue: requestService },
        { provide: UserSessionsService, useValue: userSessionsService },
        { provide: MailService, useValue: { send: jest.fn().mockResolvedValue(undefined) } },
        { provide: TwoFAMail, useValue: { setUser: jest.fn() } },
        { provide: PasswordRecoveryMail, useValue: {} },
        { provide: PasswordRecoveryAttemptsService, useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: RoleService, useValue: { getByName: jest.fn().mockResolvedValue({ id: 2 }) } },
        { provide: InvitationLinkService, useValue: invitationLinkService },
        { provide: UserBenefitService, useValue: { create: jest.fn() } },
        { provide: WaitListService, useValue: waitListService },
        { provide: UsernameHistoryRepository, useValue: { isReservedForOtherUser: jest.fn() } },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  describe('verify-2fa (AC-5)', () => {
    const stored = async (overrides: Record<string, unknown> = {}) => ({
      ...user,
      email_validated: false,
      banned: false,
      twofa_code: await hash('123456'),
      twofa_expires_at: new Date(Date.now() + 8 * 60_000),
      twofa_attempts: 0,
      ...overrides,
    });
    const verify = () => service.verify2fa({ email: user.email, twofa_code: '123456' } as never);

    it('AC-5: an account that was not email_validated records sign_up {email} and returns a token', async () => {
      userRepository.findOneByWithSecrets.mockResolvedValue(await stored({ email_validated: false }));

      const result = await verify();

      expect(result).toMatchObject({ token: 'jwt-token' });
      expect(milestones.recordSignUp).toHaveBeenCalledTimes(1);
      expect(milestones.recordSignUp).toHaveBeenCalledWith(7, 'email', 'verify-2fa');
    });

    it('AC-5: an already-validated account (device login) records nothing', async () => {
      userRepository.findOneByWithSecrets.mockResolvedValue(await stored({ email_validated: true }));

      const result = await verify();

      expect(result).toMatchObject({ token: 'jwt-token' });
      expect(milestones.recordSignUp).not.toHaveBeenCalled();
    });

    it('AC-5: a wrong code records nothing', async () => {
      userRepository.findOneByWithSecrets.mockResolvedValue(await stored({ email_validated: false }));
      await expect(service.verify2fa({ email: user.email, twofa_code: '000000' } as never)).rejects.toThrow();
      expect(milestones.recordSignUp).not.toHaveBeenCalled();
    });

    it('AC-5: a banned account records nothing', async () => {
      userRepository.findOneByWithSecrets.mockResolvedValue(await stored({ banned: true }));
      await expect(verify()).rejects.toThrow();
      expect(milestones.recordSignUp).not.toHaveBeenCalled();
    });

    it('AC-11/AC-32: with the REAL recorder over a failing repository, verify still returns its token and logs exactly one warn line', async () => {
      const lines: any[] = [];
      for (const method of ['log', 'warn', 'error', 'debug'] as const) {
        jest.spyOn(console, method).mockImplementation((line: unknown) => {
          try {
            lines.push(JSON.parse(String(line)));
          } catch {
            /* not a log line */
          }
        });
      }
      const failingRepository = { record: jest.fn().mockRejectedValue(new Error(`insert failed for ${user.email}`)) };
      const real = new UserMilestonesService(failingRepository as never, consoleRequestService());
      milestones.recordSignUp.mockImplementation((...args: Parameters<UserMilestonesService['recordSignUp']>) =>
        real.recordSignUp(...args),
      );
      userRepository.findOneByWithSecrets.mockResolvedValue(await stored({ email_validated: false }));

      const result = await verify();

      expect(result).toMatchObject({ token: 'jwt-token' });
      const found = lines.filter((l) => l.channel === 'user-milestones');
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'WARN',
        operation: 'milestone-record',
        extraInfo: { milestone: 'sign_up', step: 'verify-2fa', user_id: 7, error_name: 'Error' },
      });
      const dumped = JSON.stringify(found);
      expect(dumped).not.toContain(user.email);
      expect(dumped).not.toContain('123456');
      expect(dumped).not.toContain('jwt-token');
      jest.restoreAllMocks();
    });
  });

  describe('register through a wait-list pre-validated device (AC-5)', () => {
    const registerRequest = { email: 'ana@example.com', password: 'secret-password', invitation_code: 'code' };

    it('AC-5: records sign_up {email} when the pre-validated device path validates the account', async () => {
      userAuthDevicesService.claimPreValidated.mockResolvedValue(device);

      const result = await service.register(registerRequest as never);

      expect(result).toMatchObject({ need_twofa: false });
      expect(milestones.recordSignUp).toHaveBeenCalledTimes(1);
      expect(milestones.recordSignUp).toHaveBeenCalledWith(7, 'email', 'pre-validated-device');
    });

    it('AC-5: a registration that falls back to the 2FA code records nothing yet', async () => {
      userAuthDevicesService.claimPreValidated.mockResolvedValue(null);

      const result = await service.register(registerRequest as never);

      expect(result).toMatchObject({ need_twofa: true, token: null });
      expect(milestones.recordSignUp).not.toHaveBeenCalled();
    });
  });

  describe('OAuth callback (AC-6)', () => {
    const callback = {
      provider: 'google',
      code: 'auth-code',
      redirect_uri: 'http://localhost:3000/api/oauth2/google/callback',
      code_verifier: 'v'.repeat(43),
      invitation_code: 'code',
    } as never;

    it('AC-6: an account created by the callback records sign_up {google}', async () => {
      const created = { ...user, id: 12, email: 'new@example.com', email_validated: true, banned: false };
      googleOauth2Service.getUserInfo.mockResolvedValue({
        profile: { id: 'google-sub-2', email: 'new@example.com', verified_email: true, given_name: 'Ana' },
        refreshToken: 'rt',
        scopes: [],
      });
      userOauthProvidersService.findByProviderUserId.mockResolvedValue(null);
      userOauthProvidersService.upsert.mockResolvedValue({});
      userRepository.findOneBy.mockRejectedValue(new NotFoundException('User not found'));
      userRepository.create.mockResolvedValue(created);
      waitListService.findByInvitationLinkId.mockResolvedValue(null);
      userAuthDevicesService.getOneOrCreate.mockResolvedValue({ ...device, user_id: 12 });

      const result = await service.handleOauth2Callback(callback);

      expect(result).toMatchObject({ alreadyExist: false });
      expect(milestones.recordSignUp).toHaveBeenCalledTimes(1);
      expect(milestones.recordSignUp).toHaveBeenCalledWith(12, 'google', 'oauth-callback');
    });

    it('AC-6: a callback for an existing (linked) account records nothing', async () => {
      const linked = { ...user, id: 9, email: 'old@example.com', email_validated: true, banned: false };
      googleOauth2Service.getUserInfo.mockResolvedValue({
        profile: { id: 'google-sub-1', email: 'old@example.com', verified_email: true },
        refreshToken: 'rt',
        scopes: [],
      });
      userOauthProvidersService.findByProviderUserId.mockResolvedValue({ id: 1, user_id: 9 });
      userOauthProvidersService.upsert.mockResolvedValue({});
      userRepository.findOneBy.mockResolvedValue(linked);
      userAuthDevicesService.getOneOrCreate.mockResolvedValue({ ...device, user_id: 9 });

      const result = await service.handleOauth2Callback(callback);

      expect(result).toMatchObject({ alreadyExist: true });
      expect(milestones.recordSignUp).not.toHaveBeenCalled();
    });

    it('AC-6: an existing account matched by a validated email (not linked yet) records nothing', async () => {
      const existing = { ...user, id: 9, email: 'old@example.com', email_validated: true, banned: false };
      googleOauth2Service.getUserInfo.mockResolvedValue({
        profile: { id: 'google-sub-3', email: 'old@example.com', verified_email: true },
        refreshToken: 'rt',
        scopes: [],
      });
      userOauthProvidersService.findByProviderUserId.mockResolvedValue(null);
      userOauthProvidersService.upsert.mockResolvedValue({});
      userRepository.findOneBy.mockResolvedValue(existing);
      userAuthDevicesService.getOneOrCreate.mockResolvedValue({ ...device, user_id: 9 });

      const result = await service.handleOauth2Callback(callback);

      expect(result).toMatchObject({ alreadyExist: true });
      expect(milestones.recordSignUp).not.toHaveBeenCalled();
    });
  });
});
