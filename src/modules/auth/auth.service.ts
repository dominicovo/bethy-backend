import {
  Injectable,
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RequestOtpDto } from './dto/request-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import {
  RefreshToken,
  RefreshTokenDocument,
} from './schemas/refresh-token.schema';
import { OtpCode, OtpCodeDocument } from './schemas/otp-code.schema';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private mailService: MailService,
    @InjectModel(RefreshToken.name)
    private refreshTokenModel: Model<RefreshTokenDocument>,
    @InjectModel(OtpCode.name)
    private otpModel: Model<OtpCodeDocument>,
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.usersService.findByEmail(dto.email);
    if (existing) throw new ConflictException('Email already registered');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.usersService.create({
      name: dto.name,
      email: dto.email,
      passwordHash,
      isEmailVerified: false,
    });
    return { userId: user._id.toString() };
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user || !user.passwordHash)
      throw new UnauthorizedException('Invalid credentials');

    const matches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!matches) throw new UnauthorizedException('Invalid credentials');

    if (!user.isEmailVerified) {
      throw new UnauthorizedException('Email not verified');
    }

    return this.issueTokens(
      user._id.toString(),
      user.email,
      user.role,
      dto.rememberMe,
    );
  }

  async issueTokens(
    userId: string,
    email: string,
    role: string,
    rememberMe = false,
  ) {
    const accessToken = this.jwtService.sign(
      { sub: userId, email, role },
      {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: (process.env.JWT_ACCESS_EXPIRES_IN ??
          '15m') as JwtSignOptions['expiresIn'],
      },
    );
    const refreshToken = this.jwtService.sign(
      { sub: userId },
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: (rememberMe
          ? '90d'
          : (process.env.JWT_REFRESH_EXPIRES_IN ??
            '30d')) as JwtSignOptions['expiresIn'],
      },
    );
    const tokenHash = await bcrypt.hash(refreshToken, 10);
    await this.refreshTokenModel.create({ userId, tokenHash });

    return { accessToken, refreshToken };
  }

  private generateCode(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  async requestOtp(dto: RequestOtpDto): Promise<void> {
    const code = this.generateCode();
    await this.otpModel.create({
      email: dto.email,
      code,
      purpose: dto.purpose,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      consumed: false,
    });
    try {
      await this.mailService.sendOtpEmail(dto.email, code);
    } catch {
      throw new ServiceUnavailableException(
        'Unable to send verification email, please try again later',
      );
    }
  }

  async verifyOtp(
    dto: VerifyOtpDto,
  ): Promise<
    { accessToken: string; refreshToken: string } | { resetToken: string }
  > {
    const otp = await this.otpModel.findOne({
      email: dto.email,
      code: dto.code,
      purpose: dto.purpose,
      consumed: false,
    });
    if (!otp || otp.expiresAt < new Date()) {
      throw new UnauthorizedException('Invalid or expired code');
    }
    otp.consumed = true;
    await otp.save();

    if (dto.purpose === 'signup') {
      const user = await this.usersService.findByEmail(dto.email);
      if (!user) throw new UnauthorizedException('User not found');
      await this.usersService.markEmailVerified(user._id.toString());
      return this.issueTokens(user._id.toString(), user.email, user.role);
    }

    // purpose === 'reset': issue a short-lived reset token instead of logging in
    const resetToken = this.jwtService.sign(
      { email: dto.email, purpose: 'reset' },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' },
    );
    return { resetToken };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    let payload: { email: string; purpose: string };
    try {
      payload = this.jwtService.verify(dto.resetToken, {
        secret: process.env.JWT_ACCESS_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired reset token');
    }
    if (payload.purpose !== 'reset') {
      throw new UnauthorizedException('Invalid reset token');
    }

    const user = await this.usersService.findByEmail(payload.email);
    if (!user) throw new UnauthorizedException('User not found');

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.usersService.update(user._id.toString(), {
      passwordHash,
    } as any);
  }

  async refresh(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    let payload: { sub: string };
    try {
      payload = this.jwtService.verify(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const candidates = await this.refreshTokenModel.find({
      userId: payload.sub,
      revoked: false,
    });
    let matched: RefreshTokenDocument | null = null;
    for (const candidate of candidates) {
      if (await bcrypt.compare(refreshToken, candidate.tokenHash)) {
        matched = candidate;
        break;
      }
    }
    if (!matched) throw new UnauthorizedException('Invalid refresh token');

    matched.revoked = true;
    await matched.save();

    const user = await this.usersService.findById(payload.sub);
    if (!user) throw new UnauthorizedException('User not found');

    return this.issueTokens(user._id.toString(), user.email, user.role);
  }

  async loginWithGoogle(profile: {
    email: string;
    name: string;
    googleId: string;
  }): Promise<{ accessToken: string; refreshToken: string }> {
    let user = await this.usersService.findByEmail(profile.email);
    if (!user) {
      user = await this.usersService.create({
        name: profile.name,
        email: profile.email,
        googleId: profile.googleId,
        isEmailVerified: true,
      });
    }
    return this.issueTokens(user._id.toString(), user.email, user.role);
  }

  async listSessions(userId: string): Promise<RefreshTokenDocument[]> {
    return this.refreshTokenModel
      .find({ userId, revoked: false })
      .sort({ lastActiveAt: -1 })
      .exec();
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    await this.refreshTokenModel
      .updateOne({ _id: sessionId, userId }, { revoked: true })
      .exec();
  }
}
