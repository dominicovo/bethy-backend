import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';

export type PlanKey = 'pro' | 'business' | 'enterprise';
export type BillingCycle = 'monthly' | 'yearly';

@Injectable()
export class StripeService {
  private stripeClient?: Stripe;

  constructor(private config: ConfigService) {}

  // Constructed lazily (rather than in the constructor) so that modules which
  // transitively depend on StripeService can still boot when STRIPE_SECRET_KEY
  // is unset (e.g. local dev before Stripe is configured, or CI) — the Stripe
  // SDK throws immediately if no key is available at construction time.
  private get stripe(): Stripe {
    if (!this.stripeClient) {
      this.stripeClient = new Stripe(
        this.config.get<string>('stripe.secretKey')!,
        {
          apiVersion: '2026-07-29.dahlia',
        },
      );
    }
    return this.stripeClient;
  }

  private priceIdFor(planKey: PlanKey, billingCycle: BillingCycle): string {
    const priceId = this.config.get<string>(
      `stripe.prices.${planKey}.${billingCycle}`,
    );
    if (!priceId) {
      throw new Error(
        `No Stripe price configured for ${planKey}/${billingCycle}`,
      );
    }
    return priceId;
  }

  async createCheckoutSession(
    planKey: PlanKey,
    billingCycle: BillingCycle,
  ): Promise<{ url: string }> {
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [
        { price: this.priceIdFor(planKey, billingCycle), quantity: 1 },
      ],
      success_url: `${this.config.get<string>('corsOrigin')}/billing?checkout=success`,
      cancel_url: `${this.config.get<string>('corsOrigin')}/billing?checkout=cancelled`,
      metadata: { planKey, billingCycle },
    });
    if (!session.url) {
      throw new Error('Stripe did not return a checkout URL');
    }
    return { url: session.url };
  }

  constructWebhookEvent(payload: Buffer, signature: string): Stripe.Event {
    return this.stripe.webhooks.constructEvent(
      payload,
      signature,
      this.config.get<string>('stripe.webhookSecret')!,
    );
  }
}
