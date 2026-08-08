import mongoose, { Model } from 'mongoose';
import { Plan, PlanDocument, PlanSchema } from './schemas/plan.schema';

export const PLAN_SEED_DATA: Plan[] = [
  {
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
  },
  {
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
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    price: 0,
    period: 'custom',
    // `null` = unlimited. Must never be `0` ("zero allowed") — see
    // Task 3.5's cap-enforcement, which treats `null` as "no limit".
    unitCap: null,
    teamCap: null,
    features: [
      'Unlimited units',
      'Unlimited team members',
      'Dedicated account manager',
      'Custom contract & SLA',
    ],
  },
];

export async function seedPlans(planModel: Model<PlanDocument>): Promise<void> {
  for (const plan of PLAN_SEED_DATA) {
    await planModel.findOneAndUpdate(
      { key: plan.key },
      { $set: plan },
      { upsert: true, new: true },
    );
  }
}

async function run(): Promise<void> {
  const mongoUri = process.env.MONGO_URI ?? 'mongodb://localhost:27017/bethy';
  await mongoose.connect(mongoUri);
  const planModel = mongoose.model<PlanDocument>(Plan.name, PlanSchema);
  await seedPlans(planModel);
  await mongoose.disconnect();

  console.log('Seeded plans: pro, business, enterprise');
}

if (require.main === module) {
  run().catch((err: unknown) => {
    console.error('Failed to seed plans', err);
    process.exit(1);
  });
}
