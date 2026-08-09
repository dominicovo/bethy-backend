import { IsDateString, IsOptional } from 'class-validator';

export class ListCalendarEventsDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
