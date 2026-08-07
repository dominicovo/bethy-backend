import { Test } from '@nestjs/testing';
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { RefreshToken } from './schemas/refresh-token.schema';
import { OtpCode } from './schemas/otp-code.schema';
import { MailService } from '../mail/mail.service';

describe('AuthService.login', () => {
  let service: AuthService;
  const usersService = {
    findByEmail: jest.fn(),
    create: jest.fn(),
    markEmailVerified: jest.fn(),
    update: jest.fn(),
  };
  const jwtService = {
    sign: jest.fn().mockReturnValue('signed-token'),
    verify: jest.fn(),
  };
  const refreshTokenModel = { create: jest.fn() };
  const otpModel = { create: jest.fn(), findOne: jest.fn() };
  const mailService = { sendOtpEmail: jest.fn(), sendInviteEmail: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        {
          provide: getModelToken(RefreshToken.name),
          useValue: refreshTokenModel,
        },
        { provide: getModelToken(OtpCode.name), useValue: otpModel },
        { provide: MailService, useValue: mailService },
      ],
    }).compile();
    service = module.get(AuthService);
    jest.clearAllMocks();
  });

  it('returns tokens for valid credentials', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 10);
    usersService.findByEmail.mockResolvedValue({
      _id: '1',
      email: 'ada@bethy.app',
      role: 'MEMBER',
      passwordHash,
      isEmailVerified: true,
    });
    refreshTokenModel.create.mockResolvedValue({});

    const result = await service.login({
      email: 'ada@bethy.app',
      password: 'correct-password',
    });

    expect(result.accessToken).toBe('signed-token');
    expect(result.refreshToken).toBeDefined();
  });

  it('throws UnauthorizedException for wrong password', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 10);
    usersService.findByEmail.mockResolvedValue({
      _id: '1',
      email: 'ada@bethy.app',
      passwordHash,
    });

    await expect(
      service.login({ email: 'ada@bethy.app', password: 'wrong' }),
    ).rejects.toThrow(UnauthorizedException);
  });
});

describe('AuthService OTP flow', () => {
  let service: AuthService;
  const usersService = {
    findByEmail: jest.fn(),
    create: jest.fn(),
    markEmailVerified: jest.fn(),
    update: jest.fn(),
  };
  const jwtService = {
    sign: jest.fn().mockReturnValue('signed-token'),
    verify: jest.fn(),
  };
  const refreshTokenModel = { create: jest.fn() };
  const otpModel = { create: jest.fn(), findOne: jest.fn() };
  const mailService = { sendOtpEmail: jest.fn(), sendInviteEmail: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        {
          provide: getModelToken(RefreshToken.name),
          useValue: refreshTokenModel,
        },
        { provide: getModelToken(OtpCode.name), useValue: otpModel },
        { provide: MailService, useValue: mailService },
      ],
    }).compile();
    service = module.get(AuthService);
    jest.clearAllMocks();
  });

  it('rejects login for an unverified user', async () => {
    usersService.findByEmail.mockResolvedValue({
      _id: '1',
      email: 'ada@bethy.app',
      passwordHash: await bcrypt.hash('password123', 10),
      isEmailVerified: false,
    });

    await expect(
      service.login({ email: 'ada@bethy.app', password: 'password123' }),
    ).rejects.toThrow('Email not verified');
  });

  it('generates and emails a 6-digit OTP on request', async () => {
    otpModel.create.mockResolvedValue({});
    await service.requestOtp({ email: 'ada@bethy.app', purpose: 'signup' });

    expect(otpModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'ada@bethy.app',
        purpose: 'signup',
        consumed: false,
      }),
    );
    expect(mailService.sendOtpEmail).toHaveBeenCalledWith(
      'ada@bethy.app',
      expect.any(String),
    );
  });

  it('surfaces a mail-sending failure as ServiceUnavailableException', async () => {
    otpModel.create.mockResolvedValue({});
    mailService.sendOtpEmail.mockRejectedValueOnce(
      new Error('Resend API down'),
    );

    await expect(
      service.requestOtp({ email: 'ada@bethy.app', purpose: 'signup' }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('verifies a correct signup OTP and returns tokens', async () => {
    otpModel.findOne.mockResolvedValue({
      _id: 'o1',
      code: '123456',
      consumed: false,
      expiresAt: new Date(Date.now() + 60000),
      save: jest.fn(),
    });
    usersService.findByEmail.mockResolvedValue({
      _id: '1',
      email: 'ada@bethy.app',
      role: 'MEMBER',
    });
    refreshTokenModel.create.mockResolvedValue({});

    const result = await service.verifyOtp({
      email: 'ada@bethy.app',
      code: '123456',
      purpose: 'signup',
    });

    expect(usersService.markEmailVerified).toHaveBeenCalledWith('1');
    expect((result as { accessToken?: string }).accessToken).toBeDefined();
  });

  it('rejects an expired or unknown OTP', async () => {
    otpModel.findOne.mockResolvedValue(null);

    await expect(
      service.verifyOtp({
        email: 'ada@bethy.app',
        code: '000000',
        purpose: 'signup',
      }),
    ).rejects.toThrow('Invalid or expired code');
  });

  it('rejects an OTP that exists but has already expired', async () => {
    otpModel.findOne.mockResolvedValue({
      _id: 'o3',
      code: '111111',
      consumed: false,
      expiresAt: new Date(Date.now() - 60000),
      save: jest.fn(),
    });

    await expect(
      service.verifyOtp({
        email: 'ada@bethy.app',
        code: '111111',
        purpose: 'signup',
      }),
    ).rejects.toThrow('Invalid or expired code');
  });

  it('issues a reset token for a verified reset OTP', async () => {
    otpModel.findOne.mockResolvedValue({
      _id: 'o2',
      code: '654321',
      consumed: false,
      expiresAt: new Date(Date.now() + 60000),
      save: jest.fn(),
    });

    const result = await service.verifyOtp({
      email: 'ada@bethy.app',
      code: '654321',
      purpose: 'reset',
    });

    expect((result as { resetToken?: string }).resetToken).toBeDefined();
  });

  it('resets the password for a valid reset token', async () => {
    jwtService.verify.mockReturnValue({
      email: 'ada@bethy.app',
      purpose: 'reset',
    });
    usersService.findByEmail.mockResolvedValue({
      _id: '1',
      email: 'ada@bethy.app',
    });
    usersService.update.mockResolvedValue({});

    await service.resetPassword({
      resetToken: 'valid-token',
      newPassword: 'newpassword123',
    });

    expect(usersService.update).toHaveBeenCalledWith(
      '1',
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect.objectContaining({ passwordHash: expect.any(String) }),
    );
  });

  it('throws UnauthorizedException for an invalid or malformed reset token', async () => {
    jwtService.verify.mockImplementation(() => {
      throw new Error('jwt malformed');
    });

    await expect(
      service.resetPassword({
        resetToken: 'not-a-real-token',
        newPassword: 'newpassword123',
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(usersService.update).not.toHaveBeenCalled();
  });

  it('throws UnauthorizedException for an expired reset token', async () => {
    jwtService.verify.mockImplementation(() => {
      const err = new Error('jwt expired');
      err.name = 'TokenExpiredError';
      throw err;
    });

    await expect(
      service.resetPassword({
        resetToken: 'expired-token',
        newPassword: 'newpassword123',
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(usersService.update).not.toHaveBeenCalled();
  });
});
