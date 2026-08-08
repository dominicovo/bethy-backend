import { Model } from 'mongoose';
import { seedPlans, PLAN_SEED_DATA } from './seed-plans';
import { PlanDocument } from './schemas/plan.schema';

function mockPlanModel(): {
  findOneAndUpdate: jest.Mock;
  model: Model<PlanDocument>;
} {
  const findOneAndUpdate = jest.fn().mockResolvedValue({});
  const model = { findOneAndUpdate } as unknown as Model<PlanDocument>;
  return { findOneAndUpdate, model };
}

describe('PLAN_SEED_DATA', () => {
  it('defines exactly three plan tiers: pro, business, enterprise', () => {
    expect(PLAN_SEED_DATA.map((p) => p.key)).toEqual([
      'pro',
      'business',
      'enterprise',
    ]);
  });

  it('defines the pro tier with the exact name/price/period/caps/features', () => {
    const pro = PLAN_SEED_DATA.find((p) => p.key === 'pro');
    expect(pro).toEqual({
      key: 'pro',
      name: 'Pro',
      price: 49,
      period: 'month',
      unitCap: 10,
      teamCap: 2,
      features: [
        'Up to 10 units',
        'Up to 2 team members',
        'Maintenance request tracking',
        'Email support',
      ],
    });
  });

  it('defines the business tier with the exact name/price/period/caps/features', () => {
    const business = PLAN_SEED_DATA.find((p) => p.key === 'business');
    expect(business).toEqual({
      key: 'business',
      name: 'Business',
      price: 149,
      period: 'month',
      unitCap: 100,
      teamCap: 5,
      features: [
        'Up to 100 units',
        'Up to 5 team members',
        'AI assistant ("Ask Bethy")',
        'Priority support',
      ],
    });
  });

  it('defines the enterprise tier with unlimited (null) caps, never 0', () => {
    const enterprise = PLAN_SEED_DATA.find((p) => p.key === 'enterprise');
    expect(enterprise).toEqual({
      key: 'enterprise',
      name: 'Enterprise',
      price: 0,
      period: 'custom',
      unitCap: null,
      teamCap: null,
      features: [
        'Unlimited units',
        'Unlimited team members',
        'Dedicated account manager',
        'Custom contract & SLA',
      ],
    });
    // Explicitly guard the null-vs-zero semantic: unlimited must be `null`,
    // never `0` (which would mean "zero allowed" per Task 3.5's cap-enforcement).
    expect(enterprise?.unitCap).not.toBe(0);
    expect(enterprise?.teamCap).not.toBe(0);
    expect(enterprise?.unitCap).toBeNull();
    expect(enterprise?.teamCap).toBeNull();
  });
});

describe('seedPlans', () => {
  it('upserts each tier exactly once, keyed by `key`, with the exact $set payload (name/price/period/caps/features)', async () => {
    const { findOneAndUpdate, model } = mockPlanModel();

    await seedPlans(model);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(3);
    for (const plan of PLAN_SEED_DATA) {
      expect(findOneAndUpdate).toHaveBeenCalledWith(
        { key: plan.key },
        { $set: plan },
        { upsert: true, new: true },
      );
    }
  });

  it('is idempotent: running it twice still only issues one upsert call per tier each run', async () => {
    const { findOneAndUpdate, model } = mockPlanModel();

    await seedPlans(model);
    await seedPlans(model);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(6);
    for (const plan of PLAN_SEED_DATA) {
      expect(findOneAndUpdate).toHaveBeenCalledWith(
        { key: plan.key },
        { $set: plan },
        { upsert: true, new: true },
      );
    }
  });
});
