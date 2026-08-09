import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Property, PropertySchema } from './schemas/property.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { PropertiesService } from './properties.service';
import { PropertiesController } from './properties.controller';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Property.name, schema: PropertySchema },
      { name: Tenant.name, schema: TenantSchema },
    ]),
    forwardRef(() => BillingModule),
  ],
  controllers: [PropertiesController],
  providers: [PropertiesService],
  exports: [PropertiesService],
})
export class PropertiesModule {}
