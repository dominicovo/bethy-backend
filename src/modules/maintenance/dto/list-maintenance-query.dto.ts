import { IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { MaintenanceStatus } from '../schemas/maintenance-request.schema';

export class ListMaintenanceQueryDto {
  @IsOptional() @IsEnum(MaintenanceStatus) status?: MaintenanceStatus;
  @IsOptional() @IsMongoId() propertyId?: string;
  @IsOptional() @IsMongoId() tenantId?: string;
}
