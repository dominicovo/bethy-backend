import { IsIn, IsNumber, IsString, Min } from 'class-validator';
import { UNIT_STATUSES } from '../schemas/property.schema';
import type { UnitStatus } from '../schemas/property.schema';

export class UnitDto {
  @IsString() label: string;
  @IsNumber() @Min(0) rentAmount: number;
  @IsIn(UNIT_STATUSES) status: UnitStatus;
}
