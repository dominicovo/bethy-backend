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

describe('AuthService.refresh', () => {
  let service: AuthService;
  const usersService = {
    findByEmail: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    markEmailVerified: jest.fn(),
    update: jest.fn(),
  };
  const jwtService = {
    sign: jest.fn().mockReturnValue('signed-token'),
    verify: jest.fn(),
  };
  const refreshTokenModel = { create: jest.fn(), find: jest.fn() };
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

  it('rotates a valid refresh token', async () => {
    const refreshToken = 'some.refresh.token';
    const tokenHash = await bcrypt.hash(refreshToken, 10);
    jwtService.verify.mockReturnValue({ sub: '1' });
    const matched = {
      _id: 'rt1',
      userId: '1',
      tokenHash,
      revoked: false,
      save: jest.fn(),
    };
    refreshTokenModel.find.mockResolvedValue([matched]);
    usersService.findById.mockResolvedValue({
      _id: '1',
      email: 'ada@bethy.app',
      role: 'MEMBER',
    });
    refreshTokenModel.create.mockResolvedValue({});

    const result = await service.refresh(refreshToken);

    expect(result.accessToken).toBeDefined();
    expect(result.refreshToken).toBeDefined();
    expect(matched.revoked).toBe(true);
    expect(matched.save).toHaveBeenCalled();
  });

  it('rejects a revoked refresh token', async () => {
    jwtService.verify.mockReturnValue({ sub: '1' });
    refreshTokenModel.find.mockResolvedValue([]);

    await expect(service.refresh('revoked.token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a refresh token that does not match any stored hash', async () => {
    jwtService.verify.mockReturnValue({ sub: '1' });
    const otherHash = await bcrypt.hash('a-different-token', 10);
    refreshTokenModel.find.mockResolvedValue([
      { _id: 'rt1', userId: '1', tokenHash: otherHash, save: jest.fn() },
    ]);

    await expect(service.refresh('some.refresh.token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a refresh token that fails jwt verification', async () => {
    jwtService.verify.mockImplementation(() => {
      throw new Error('jwt malformed');
    });

    await expect(service.refresh('not-a-real-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a refresh token whose user no longer exists', async () => {
    const refreshToken = 'some.refresh.token';
    const tokenHash = await bcrypt.hash(refreshToken, 10);
    jwtService.verify.mockReturnValue({ sub: '1' });
    const matched = {
      _id: 'rt1',
      userId: '1',
      tokenHash,
      revoked: false,
      save: jest.fn(),
    };
    refreshTokenModel.find.mockResolvedValue([matched]);
    usersService.findById.mockResolvedValue(null);

    await expect(service.refresh(refreshToken)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

describe('AuthService.listSessions / revokeSession', () => {
  let service: AuthService;
  const usersService = {
    findByEmail: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    markEmailVerified: jest.fn(),
    update: jest.fn(),
  };
  const jwtService = { sign: jest.fn(), verify: jest.fn() };
  const refreshTokenModel = {
    create: jest.fn(),
    find: jest.fn(),
    updateOne: jest.fn(),
  };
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

  it('lists active sessions for a user sorted by last active', async () => {
    const sessions = [{ _id: 's1' }, { _id: 's2' }];
    const sort = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(sessions),
    });
    refreshTokenModel.find.mockReturnValue({ sort });

    const result = await service.listSessions('1');

    expect(refreshTokenModel.find).toHaveBeenCalledWith({
      userId: '1',
      revoked: false,
    });
    expect(sort).toHaveBeenCalledWith({ lastActiveAt: -1 });
    expect(result).toBe(sessions);
  });

  it('revokes a session belonging to the user', async () => {
    const exec = jest.fn().mockResolvedValue({ acknowledged: true });
    refreshTokenModel.updateOne.mockReturnValue({ exec });

    await service.revokeSession('1', 'rt1');

    expect(refreshTokenModel.updateOne).toHaveBeenCalledWith(
      { _id: 'rt1', userId: '1' },
      { revoked: true },
    );
    expect(exec).toHaveBeenCalled();
  });
});

describe('AuthService.loginWithGoogle', () => {
  let service: AuthService;
  const usersService = {
    findByEmail: jest.fn(),
    findById: jest.fn(),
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

  it('creates a new verified user on first Google login', async () => {
    usersService.findByEmail.mockResolvedValue(null);
    usersService.create.mockResolvedValue({
      _id: '2',
      email: 'ada@gmail.com',
      role: 'MEMBER',
    });
    refreshTokenModel.create.mockResolvedValue({});

    const result = await service.loginWithGoogle({
      email: 'ada@gmail.com',
      name: 'Ada',
      googleId: 'g-123',
    });

    expect(usersService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'ada@gmail.com',
        googleId: 'g-123',
        isEmailVerified: true,
      }),
    );
    expect(result.accessToken).toBeDefined();
  });

  it('logs in an existing user matched by email', async () => {
    usersService.findByEmail.mockResolvedValue({
      _id: '3',
      email: 'existing@gmail.com',
      role: 'MEMBER',
    });
    refreshTokenModel.create.mockResolvedValue({});

    const result = await service.loginWithGoogle({
      email: 'existing@gmail.com',
      name: 'Existing',
      googleId: 'g-456',
    });

    expect(usersService.create).not.toHaveBeenCalled();
    expect(result.accessToken).toBeDefined();
  });
});
