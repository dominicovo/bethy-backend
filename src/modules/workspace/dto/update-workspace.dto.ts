import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class UpdateWorkspaceDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() slug?: string;
  @IsOptional() @IsBoolean() allowInvites?: boolean;
  @IsOptional() @IsBoolean() publicProjects?: boolean;
}
