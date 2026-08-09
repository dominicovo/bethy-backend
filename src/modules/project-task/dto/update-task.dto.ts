import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class UpdateTaskDto {
  @IsOptional() @IsString() text?: string;
  @IsOptional() @IsBoolean() done?: boolean;
}
