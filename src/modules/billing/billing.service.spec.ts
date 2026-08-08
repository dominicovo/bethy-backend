import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import Stripe from 'stripe';
import { BillingService } from './billing.service';
import { Plan } from './schemas/plan.schema';
import { Subscription } from './schemas/subscription.schema';
import { Invoice } from './schemas/invoice.schema';

describe('BillingService', () => {
  let service: BillingService;
  const planModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
  };
  const subscriptionModel = {
    findOne: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const invoiceModel = { find: jest.fn(), findOneAndUpdate: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: getModelToken(Plan.name), useValue: planModel },
        {
          provide: getModelToken(Subscription.name),
          useValue: subscriptionModel,
        },
        { provide: getModelToken(Invoice.name), useValue: invoiceModel },
      ],
    }).compile();
    service = module.get(BillingService);
    jest.clearAllMocks();
  });

  it('lists all seeded plans sorted by price', async () => {
    const sort = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue([{ key: 'pro' }]) });
    planModel.find.mockReturnValue({ sort });

    const result = await service.listPlans();

    expect(planModel.find).toHaveBeenCalled();
    expect(result).toEqual([{ key: 'pro' }]);
  });

  it('creates a default Pro subscription if none exists', async () => {
    subscriptionModel.findOne.mockResolvedValue(null);
    planModel.findOne.mockResolvedValue({ _id: 'plan1', key: 'pro' });
    subscriptionModel.create.mockResolvedValue({
      _id: 'sub1',
      planId: 'plan1',
      status: 'inactive',
    });

    const result = await service.getOrCreateSubscription();

    expect(subscriptionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        planId: 'plan1',
        status: 'inactive',
        billingCycle: 'monthly',
      }),
    );
    expect(result.status).toBe('inactive');
  });

  it('returns the existing subscription if present', async () => {
    subscriptionModel.findOne.mockResolvedValue({
      _id: 'sub1',
      status: 'active',
    });

    const result = await service.getOrCreateSubscription();

    expect(subscriptionModel.create).not.toHaveBeenCalled();
    expect(result.status).toBe('active');
  });

  it('throws NotFoundException if no plans are seeded yet', async () => {
    subscriptionModel.findOne.mockResolvedValue(null);
    planModel.findOne.mockResolvedValue(null);

    await expect(service.getOrCreateSubscription()).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('BillingService.handleStripeEvent', () => {
  let service: BillingService;
  const planModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
  };
  const subscriptionModel = {
    findOne: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const invoiceModel = { find: jest.fn(), findOneAndUpdate: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: getModelToken(Plan.name), useValue: planModel },
        {
          provide: getModelToken(Subscription.name),
          useValue: subscriptionModel,
        },
        { provide: getModelToken(Invoice.name), useValue: invoiceModel },
      ],
    }).compile();
    service = module.get(BillingService);
    jest.clearAllMocks();
  });

  it('upserts the singleton subscription on checkout.session.completed', async () => {
    planModel.findOne.mockResolvedValue({
      _id: 'plan-business',
      key: 'business',
    });

    const event = {
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: 'cus_123',
          subscription: 'sub_123',
          metadata: { planKey: 'business', billingCycle: 'yearly' },
        },
      },
    } as unknown as Stripe.Event;

    await service.handleStripeEvent(event);

    expect(subscriptionModel.findOneAndUpdate).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        planId: 'plan-business',
        stripeCustomerId: 'cus_123',
        stripeSubscriptionId: 'sub_123',
        status: 'active',
        billingCycle: 'yearly',
      }),
      { upsert: true, new: true },
    );
  });

  it('upserts an Invoice record on invoice.paid', async () => {
    const event = {
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_123',
          created: 1700000000,
          amount_paid: 14900,
          status: 'paid',
          hosted_invoice_url: 'https://invoice.stripe.com/in_123',
        },
      },
    } as unknown as Stripe.Event;

    await service.handleStripeEvent(event);

    expect(invoiceModel.findOneAndUpdate).toHaveBeenCalledWith(
      { stripeInvoiceId: 'in_123' },
      expect.objectContaining({
        amount: 149,
        status: 'paid',
        downloadUrl: 'https://invoice.stripe.com/in_123',
      }),
      { upsert: true, new: true },
    );
  });

  it('ignores unhandled event types', async () => {
    const event = {
      type: 'customer.updated',
      data: { object: {} },
    } as unknown as Stripe.Event;
    await expect(service.handleStripeEvent(event)).resolves.toBeUndefined();
  });
});
