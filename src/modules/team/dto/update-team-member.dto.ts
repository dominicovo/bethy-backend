import { IsArray, IsEnum, IsOptional, IsString } from 'class-validator';
import { Department, TeamMemberStatus } from '../schemas/team-member.schema';

export class UpdateTeamMemberDto {
  @IsOptional() @IsString() jobTitle?: string;
  @IsOptional() @IsEnum(Department) department?: Department;
  @IsOptional() @IsEnum(TeamMemberStatus) status?: TeamMemberStatus;
  @IsOptional() @IsArray() @IsString({ each: true }) skills?: string[];
  @IsOptional() @IsString() bio?: string;
}
