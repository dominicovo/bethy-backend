import {
  IsEmail,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsString,
  Max,
  Min,
} from 'class-validator';
import {
  RENT_BILLING_PERIODS,
  TENANT_STATUSES,
} from '../schemas/tenant.schema';
import type { RentBillingPeriod, TenantStatus } from '../schemas/tenant.schema';

export class CreateTenantDto {
  @IsString() name: string;
  @IsEmail() email: string;
  @IsString() phone: string;
  @IsMongoId() propertyId: string;
  @IsMongoId() unitId: string;
  @IsIn(TENANT_STATUSES) status: TenantStatus;
  @IsNumber() @Min(0) rentAmount: number;
  @IsIn(RENT_BILLING_PERIODS) rentBillingPeriod: RentBillingPeriod;
  @IsInt() @Min(1) @Max(31) rentDueDay: number;
}
