import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Tenant, TenantSchema } from './schemas/tenant.schema';
import {
  Property,
  PropertySchema,
} from '../properties/schemas/property.schema';
import { TenantsService } from './tenants.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: Property.name, schema: PropertySchema },
    ]),
  ],
  providers: [TenantsService],
  exports: [TenantsService],
})
export class TenantsModule {}
