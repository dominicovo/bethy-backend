import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter } from 'mongoose';
import {
  TeamMember,
  TeamMemberDocument,
  TeamMemberStatus,
} from './schemas/team-member.schema';
import { ListTeamQueryDto } from './dto/list-team-query.dto';
import { UpdateTeamMemberDto } from './dto/update-team-member.dto';
import { UsersService } from '../users/users.service';
import { Role } from '../../common/enums/role.enum';

@Injectable()
export class TeamService {
  constructor(
    @InjectModel(TeamMember.name)
    private teamMemberModel: Model<TeamMemberDocument>,
    private usersService: UsersService,
  ) {}

  list(query: ListTeamQueryDto): Promise<TeamMemberDocument[]> {
    const filter: QueryFilter<TeamMemberDocument> = { active: true };
    if (query.department) filter.department = query.department;
    if (query.search) filter.jobTitle = { $regex: query.search, $options: 'i' };
    return this.teamMemberModel
      .find(filter)
      .populate('userId', 'name email avatarUrl')
      .exec();
  }

  async findById(id: string): Promise<TeamMemberDocument> {
    const member = await this.teamMemberModel
      .findById(id)
      .populate('userId', 'name email avatarUrl')
      .exec();
    if (!member) throw new NotFoundException('Team member not found');
    return member;
  }

  // Deliberately unpopulated: findById() populates userId into a full User
  // document, whose .toString() does not yield the id (it delegates to
  // Document#inspect()). update()/remove() read the raw ref here so
  // member.userId.toString() in remove() returns the real id.
  private async findRaw(id: string): Promise<TeamMemberDocument> {
    const member = await this.teamMemberModel.findById(id).exec();
    if (!member) throw new NotFoundException('Team member not found');
    return member;
  }

  async update(
    id: string,
    dto: UpdateTeamMemberDto,
  ): Promise<TeamMemberDocument> {
    const member = await this.findRaw(id);
    Object.assign(member, dto);
    return member.save();
  }

  async remove(id: string): Promise<TeamMemberDocument> {
    const member = await this.findRaw(id);
    member.active = false;
    member.status = TeamMemberStatus.OFFLINE;
    member.role = Role.MEMBER;
    await member.save();
    await this.usersService.updateRole(member.userId.toString(), Role.MEMBER);
    return member;
  }

  countActiveMembers(): Promise<number> {
    return this.teamMemberModel.countDocuments({ active: true }).exec();
  }
}
