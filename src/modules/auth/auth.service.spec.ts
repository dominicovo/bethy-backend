import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { RefreshToken } from './schemas/refresh-token.schema';

describe('AuthService.login', () => {
  let service: AuthService;
  const usersService = { findByEmail: jest.fn(), create: jest.fn() };
  const jwtService = { sign: jest.fn().mockReturnValue('signed-token') };
  const refreshTokenModel = { create: jest.fn() };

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
