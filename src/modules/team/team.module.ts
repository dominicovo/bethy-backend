import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TeamMember, TeamMemberSchema } from './schemas/team-member.schema';
import { TeamInvite, TeamInviteSchema } from './schemas/team-invite.schema';
import { TeamService } from './team.service';
import { TeamController } from './team.controller';
import { TeamInvitesService } from './team-invites.service';
import { TeamInvitesController } from './team-invites.controller';
import { UsersModule } from '../users/users.module';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TeamMember.name, schema: TeamMemberSchema },
      { name: TeamInvite.name, schema: TeamInviteSchema },
    ]),
    UsersModule,
    AuthModule,
    MailModule,
  ],
  providers: [TeamService, TeamInvitesService],
  controllers: [TeamController, TeamInvitesController],
  exports: [TeamService],
})
export class TeamModule {}
