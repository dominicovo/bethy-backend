import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Plan, PlanSchema } from './schemas/plan.schema';
import {
  Subscription,
  SubscriptionSchema,
} from './schemas/subscription.schema';
import { Invoice, InvoiceSchema } from './schemas/invoice.schema';
import { BillingService } from './billing.service';
import { StripeService } from './stripe.service';
import { BillingLimitsService } from './billing-limits.service';
import { BillingController } from './billing.controller';
import { PropertiesModule } from '../properties/properties.module';
import { TeamModule } from '../team/team.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Plan.name, schema: PlanSchema },
      { name: Subscription.name, schema: SubscriptionSchema },
      { name: Invoice.name, schema: InvoiceSchema },
    ]),
    forwardRef(() => PropertiesModule),
    forwardRef(() => TeamModule),
  ],
  providers: [BillingService, StripeService, BillingLimitsService],
  controllers: [BillingController],
  exports: [BillingService, StripeService, BillingLimitsService],
})
export class BillingModule {}
