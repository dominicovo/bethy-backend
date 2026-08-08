import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { StripeService } from './stripe.service';

const mockSessionsCreate = jest.fn();
const mockConstructEvent = jest.fn();

jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    checkout: { sessions: { create: mockSessionsCreate } },
    webhooks: { constructEvent: mockConstructEvent },
  }));
});

describe('StripeService', () => {
  let service: StripeService;
  const configValues: Record<string, unknown> = {
    'stripe.secretKey': 'sk_test_x',
    'stripe.webhookSecret': 'whsec_x',
    'stripe.prices.pro.monthly': 'price_pro_monthly',
    corsOrigin: 'http://localhost:3000',
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        StripeService,
        {
          provide: ConfigService,
          useValue: { get: (key: string) => configValues[key] },
        },
      ],
    }).compile();
    service = module.get(StripeService);
    jest.clearAllMocks();
  });

  it('creates a subscription-mode checkout session and returns its URL', async () => {
    mockSessionsCreate.mockResolvedValue({
      url: 'https://checkout.stripe.com/session/abc',
    });

    const result = await service.createCheckoutSession('pro', 'monthly');

    expect(mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'subscription',
        line_items: [{ price: 'price_pro_monthly', quantity: 1 }],
      }),
    );
    expect(result).toEqual({ url: 'https://checkout.stripe.com/session/abc' });
  });

  it('throws if no Stripe price is configured for the requested plan/cycle', async () => {
    await expect(
      service.createCheckoutSession('pro', 'yearly'),
    ).rejects.toThrow('No Stripe price configured for pro/yearly');
  });

  it('verifies a webhook signature and returns the parsed event', () => {
    const fakeEvent = { type: 'checkout.session.completed' } as Stripe.Event;
    mockConstructEvent.mockReturnValue(fakeEvent);

    const result = service.constructWebhookEvent(Buffer.from('{}'), 'sig_test');

    expect(mockConstructEvent).toHaveBeenCalledWith(
      Buffer.from('{}'),
      'sig_test',
      'whsec_x',
    );
    expect(result).toBe(fakeEvent);
  });

  it('does not construct the Stripe client until a method is actually called', async () => {
    // Regression test: the real Stripe SDK throws synchronously from its
    // constructor when no API key is available (`new Stripe(undefined)`).
    // StripeService must defer `new Stripe(...)` until a method that needs
    // it is actually invoked, so the provider (and app boot) doesn't crash
    // when STRIPE_SECRET_KEY is unset.
    const module = await Test.createTestingModule({
      providers: [
        StripeService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'stripe.secretKey' ? undefined : configValues[key],
          },
        },
      ],
    }).compile();

    expect(() => module.get(StripeService)).not.toThrow();
    expect(Stripe).not.toHaveBeenCalled();

    module.get(StripeService).constructWebhookEvent(Buffer.from('{}'), 'sig');
    expect(Stripe).toHaveBeenCalledTimes(1);
  });
});
