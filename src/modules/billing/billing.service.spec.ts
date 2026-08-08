import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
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
