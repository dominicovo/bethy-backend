import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { TeamInvite, TeamInviteDocument } from './schemas/team-invite.schema';
import {
  TeamMember,
  TeamMemberDocument,
  Department,
  TeamMemberStatus,
} from './schemas/team-member.schema';
import { CreateTeamInviteDto } from './dto/create-team-invite.dto';
import { AcceptTeamInviteDto } from './dto/accept-team-invite.dto';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { AuthService } from '../auth/auth.service';
import { Role } from '../../common/enums/role.enum';
import { BillingLimitsService } from '../billing/billing-limits.service';

@Injectable()
export class TeamInvitesService {
  constructor(
    @InjectModel(TeamInvite.name)
    private inviteModel: Model<TeamInviteDocument>,
    @InjectModel(TeamMember.name)
    private teamMemberModel: Model<TeamMemberDocument>,
    private usersService: UsersService,
    private mailService: MailService,
    private authService: AuthService,
    private config: ConfigService,
    @Inject(forwardRef(() => BillingLimitsService))
    private billingLimitsService: BillingLimitsService,
  ) {}

  async createInvite(dto: CreateTeamInviteDto): Promise<TeamInviteDocument> {
    if (dto.role === Role.OWNER) {
      throw new BadRequestException('Cannot invite a member as Owner');
    }
    const existingUser = await this.usersService.findByEmail(dto.email);
    if (existingUser) {
      throw new ConflictException('A user with this email already exists');
    }

    await this.billingLimitsService.checkTeamCap(1);

    const token = randomBytes(32).toString('hex');
    const invite = await this.inviteModel.create({
      email: dto.email,
      role: dto.role,
      token,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const inviteUrl = `${this.config.get<string>('corsOrigin')}/accept-invite?token=${token}`;
    await this.mailService.sendInviteEmail(dto.email, inviteUrl);

    return invite;
  }

  async acceptInvite(
    dto: AcceptTeamInviteDto,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const invite = await this.inviteModel.findOne({
      token: dto.token,
      acceptedAt: { $exists: false },
    });
    if (!invite || invite.expiresAt < new Date()) {
      throw new UnauthorizedException('Invalid or expired invite');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.usersService.create({
      name: dto.name,
      email: invite.email,
      passwordHash,
      role: invite.role,
      isEmailVerified: true,
    });

    await this.teamMemberModel.create({
      userId: user._id,
      jobTitle: dto.jobTitle,
      department: dto.department ?? Department.UNASSIGNED,
      status: TeamMemberStatus.OFFLINE,
      skills: [],
      role: invite.role,
      active: true,
    });

    invite.acceptedAt = new Date();
    await invite.save();

    return this.authService.issueTokens(
      user._id.toString(),
      user.email,
      user.role,
    );
  }
}
