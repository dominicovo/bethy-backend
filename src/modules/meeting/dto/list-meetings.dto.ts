import { IsIn, IsOptional, IsString } from 'class-validator';

export class ListMeetingsDto {
  @IsOptional()
  @IsIn(['live', 'upcoming'])
  status?: 'live' | 'upcoming';

  @IsOptional()
  @IsString()
  search?: string;
}
