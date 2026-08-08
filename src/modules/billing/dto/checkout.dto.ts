import { IsIn } from 'class-validator';

export class CheckoutDto {
  @IsIn(['pro', 'business', 'enterprise'])
  planKey: 'pro' | 'business' | 'enterprise';

  @IsIn(['monthly', 'yearly'])
  billingCycle: 'monthly' | 'yearly';
}
