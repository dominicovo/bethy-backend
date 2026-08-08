import { PartialType, OmitType } from '@nestjs/mapped-types';
import { CreateMaintenanceRequestDto } from './create-maintenance-request.dto';

export class UpdateMaintenanceRequestDto extends PartialType(
  OmitType(CreateMaintenanceRequestDto, ['propertyId', 'tenantId'] as const),
) {}
