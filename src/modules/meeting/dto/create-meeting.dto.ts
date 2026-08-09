import {
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
} from 'class-validator';

const MEETING_TYPES = [
  'Sprint',
  'Design',
  'Client',
  'Engineering',
  '1:1',
  'Strategy',
] as const;

export class CreateMeetingDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsDateString()
  date: string;

  @IsString()
  startTime: string;

  @IsString()
  endTime: string;

  @IsString()
  location: string;

  @IsOptional()
  @IsString()
  locationUrl?: string;

  @IsIn(MEETING_TYPES)
  type: (typeof MEETING_TYPES)[number];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsMongoId({ each: true })
  attendeeIds?: string[];
}
