import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { TeamInvitesService } from './team-invites.service';
import { CreateTeamInviteDto } from './dto/create-team-invite.dto';
import { AcceptTeamInviteDto } from './dto/accept-team-invite.dto';

@ApiTags('team')
@Controller('team/invites')
export class TeamInvitesController {
  constructor(private invitesService: TeamInvitesService) {}

  @ApiBearerAuth()
  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post()
  create(@Body() dto: CreateTeamInviteDto) {
    return this.invitesService.createInvite(dto);
  }

  @Public()
  @Post('accept')
  accept(@Body() dto: AcceptTeamInviteDto) {
    return this.invitesService.acceptInvite(dto);
  }
}
