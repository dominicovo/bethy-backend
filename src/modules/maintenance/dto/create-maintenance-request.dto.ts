import { IsEnum, IsMongoId, IsString } from 'class-validator';
import {
  MaintenanceCategory,
  MaintenancePriority,
} from '../schemas/maintenance-request.schema';

export class CreateMaintenanceRequestDto {
  @IsString() title: string;
  @IsString() description: string;
  @IsEnum(MaintenanceCategory) category: MaintenanceCategory;
  @IsEnum(MaintenancePriority) priority: MaintenancePriority;
  @IsMongoId() propertyId: string;
  @IsMongoId() tenantId: string;
}
