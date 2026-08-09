import {
  ArrayUnique,
  IsArray,
  IsDateString,
  IsMongoId,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateCalendarEventDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  // IsDateString requires a full ISO 8601 date(-time) string, e.g. "2026-09-01T14:00:00.000Z".
  // This is the fix for the old frontend, which stored only a bare day-of-month integer with
  // no real month/year — a plain number now fails validation instead of silently corrupting data.
  @IsDateString()
  date: string;

  @IsString()
  startTime: string;

  @IsString()
  endTime: string;

  @IsString()
  type: string;

  @IsString()
  location: string;

  @IsOptional()
  @IsMongoId()
  propertyId?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  attendees?: string[];
}
