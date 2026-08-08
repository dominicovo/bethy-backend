import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MaintenanceRequest,
  MaintenanceRequestSchema,
} from './schemas/maintenance-request.schema';
import {
  Tradesperson,
  TradespersonSchema,
} from './schemas/tradesperson.schema';
import { MaintenanceService } from './maintenance.service';
import { MaintenanceController } from './maintenance.controller';
import { PropertiesModule } from '../properties/properties.module';
import {
  Property,
  PropertySchema,
} from '../properties/schemas/property.schema';
import { TenantsModule } from '../tenants/tenants.module';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { UploadModule } from '../upload/upload.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MaintenanceRequest.name, schema: MaintenanceRequestSchema },
      { name: Tradesperson.name, schema: TradespersonSchema },
      { name: Property.name, schema: PropertySchema },
      { name: Tenant.name, schema: TenantSchema },
    ]),
    PropertiesModule,
    TenantsModule,
    UploadModule,
  ],
  providers: [MaintenanceService],
  controllers: [MaintenanceController],
  exports: [MaintenanceService],
})
export class MaintenanceModule {}
