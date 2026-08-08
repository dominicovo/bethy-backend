import { IsEnum, IsOptional, IsString } from 'class-validator';
import { Department } from '../schemas/team-member.schema';

export class ListTeamQueryDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsEnum(Department) department?: Department;
}
