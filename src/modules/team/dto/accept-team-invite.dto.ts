import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { Department } from '../schemas/team-member.schema';

export class AcceptTeamInviteDto {
  @IsString() token: string;
  @IsString() name: string;
  @IsString() @MinLength(8) password: string;
  @IsString() jobTitle: string;
  @IsOptional() @IsEnum(Department) department?: Department;
}
