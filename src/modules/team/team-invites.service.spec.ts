import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TeamInvitesService } from './team-invites.service';
import { TeamInvite } from './schemas/team-invite.schema';
import { TeamMember } from './schemas/team-member.schema';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { AuthService } from '../auth/auth.service';
import { Role } from '../../common/enums/role.enum';
import { BillingLimitsService } from '../billing/billing-limits.service';
import { PlanLimitExceededException } from '../../common/exceptions/plan-limit-exceeded.exception';

describe('TeamInvitesService', () => {
  let service: TeamInvitesService;
  const inviteModel = { create: jest.fn(), findOne: jest.fn() };
  const teamMemberModel = { create: jest.fn() };
  const usersService = { findByEmail: jest.fn(), create: jest.fn() };
  const mailService = { sendInviteEmail: jest.fn() };
  const authService = { issueTokens: jest.fn() };
  const configService = {
    get: jest.fn().mockReturnValue('http://localhost:3000'),
  };
  const billingLimitsService = { checkTeamCap: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TeamInvitesService,
        { provide: getModelToken(TeamInvite.name), useValue: inviteModel },
        { provide: getModelToken(TeamMember.name), useValue: teamMemberModel },
        { provide: UsersService, useValue: usersService },
        { provide: MailService, useValue: mailService },
        { provide: AuthService, useValue: authService },
        { provide: ConfigService, useValue: configService },
        { provide: BillingLimitsService, useValue: billingLimitsService },
      ],
    }).compile();
    service = module.get(TeamInvitesService);
    jest.clearAllMocks();
    billingLimitsService.checkTeamCap.mockResolvedValue(undefined);
  });

  describe('createInvite', () => {
    it('rejects inviting a new Owner', async () => {
      await expect(
        service.createInvite({ email: 'x@bethy.app', role: Role.OWNER }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects an email that already belongs to a user', async () => {
      usersService.findByEmail.mockResolvedValue({ _id: '1' });
      await expect(
        service.createInvite({ email: 'x@bethy.app', role: Role.MEMBER }),
      ).rejects.toThrow(ConflictException);
    });

    it('creates a pending invite and emails the invite link', async () => {
      usersService.findByEmail.mockResolvedValue(null);
      inviteModel.create.mockResolvedValue({
        email: 'x@bethy.app',
        role: Role.MEMBER,
        token: 'abc',
      });

      await service.createInvite({ email: 'x@bethy.app', role: Role.MEMBER });

      expect(inviteModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'x@bethy.app', role: Role.MEMBER }),
      );
      expect(mailService.sendInviteEmail).toHaveBeenCalledWith(
        'x@bethy.app',
        expect.stringContaining('token='),
      );
    });

    it('enforces the team cap before creating the invite', async () => {
      usersService.findByEmail.mockResolvedValue(null);
      billingLimitsService.checkTeamCap.mockRejectedValue(
        new PlanLimitExceededException('Team cap exceeded'),
      );

      await expect(
        service.createInvite({ email: 'x@bethy.app', role: Role.MEMBER }),
      ).rejects.toThrow(PlanLimitExceededException);

      expect(billingLimitsService.checkTeamCap).toHaveBeenCalledWith(1);
      expect(inviteModel.create).not.toHaveBeenCalled();
    });
  });

  describe('acceptInvite', () => {
    it('rejects an unknown token', async () => {
      inviteModel.findOne.mockResolvedValue(null);
      await expect(
        service.acceptInvite({
          token: 'bad',
          name: 'X',
          password: 'password123',
          jobTitle: 'Agent',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an expired invite', async () => {
      inviteModel.findOne.mockResolvedValue({
        email: 'x@bethy.app',
        role: Role.MEMBER,
        expiresAt: new Date(Date.now() - 1000),
      });
      await expect(
        service.acceptInvite({
          token: 'expired',
          name: 'X',
          password: 'password123',
          jobTitle: 'Agent',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('creates a verified User and a TeamMember carrying the invited role', async () => {
      const invite: {
        email: string;
        role: Role;
        expiresAt: Date;
        save: jest.Mock;
      } = {
        email: 'x@bethy.app',
        role: Role.MANAGER,
        expiresAt: new Date(Date.now() + 60000),
        save: jest.fn(),
      };
      inviteModel.findOne.mockResolvedValue(invite);
      usersService.create.mockResolvedValue({
        _id: 'u1',
        email: 'x@bethy.app',
        role: Role.MANAGER,
      });
      teamMemberModel.create.mockResolvedValue({});
      authService.issueTokens.mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'r',
      });

      const result = await service.acceptInvite({
        token: 'ok',
        name: 'X',
        password: 'password123',
        jobTitle: 'Ops Lead',
      });

      expect(usersService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'x@bethy.app',
          role: Role.MANAGER,
          isEmailVerified: true,
        }),
      );
      expect(teamMemberModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'u1',
          role: Role.MANAGER,
          jobTitle: 'Ops Lead',
        }),
      );
      expect(invite.save).toHaveBeenCalled();
      expect(result.accessToken).toBe('a');
    });
  });
});
