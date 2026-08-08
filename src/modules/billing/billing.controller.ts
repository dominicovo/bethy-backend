import { Body, Controller, Get, Headers, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { BillingService } from './billing.service';
import { StripeService } from './stripe.service';
import { CheckoutDto } from './dto/checkout.dto';

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private billingService: BillingService,
    private stripeService: StripeService,
  ) {}

  @Public()
  @Get('plans')
  listPlans() {
    return this.billingService.listPlans();
  }

  @ApiBearerAuth()
  @Get('subscription')
  getSubscription() {
    return this.billingService.getSubscriptionWithUsage();
  }

  @ApiBearerAuth()
  @Roles(Role.OWNER, Role.ADMIN)
  @Post('checkout')
  checkout(@Body() dto: CheckoutDto) {
    return this.stripeService.createCheckoutSession(
      dto.planKey,
      dto.billingCycle,
    );
  }

  @Public()
  @Post('webhook')
  async handleWebhook(
    @Req() req: Request,
    @Headers('stripe-signature') signature: string,
  ) {
    const event = this.stripeService.constructWebhookEvent(
      req.body as Buffer,
      signature,
    );
    await this.billingService.handleStripeEvent(event);
    return { received: true };
  }

  @ApiBearerAuth()
  @Get('invoices')
  listInvoices() {
    return this.billingService.listInvoices();
  }
}
