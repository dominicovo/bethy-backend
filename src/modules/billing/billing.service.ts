import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Plan, PlanDocument } from './schemas/plan.schema';
import {
  Subscription,
  SubscriptionDocument,
} from './schemas/subscription.schema';
import { Invoice, InvoiceDocument } from './schemas/invoice.schema';

@Injectable()
export class BillingService {
  constructor(
    @InjectModel(Plan.name) private planModel: Model<PlanDocument>,
    @InjectModel(Subscription.name)
    private subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(Invoice.name) private invoiceModel: Model<InvoiceDocument>,
  ) {}

  listPlans(): Promise<PlanDocument[]> {
    return this.planModel.find().sort({ price: 1 }).exec();
  }

  async getOrCreateSubscription(): Promise<SubscriptionDocument> {
    const existing = await this.subscriptionModel.findOne();
    if (existing) return existing;

    const defaultPlan = await this.planModel.findOne({ key: 'pro' });
    if (!defaultPlan) {
      throw new NotFoundException(
        'No plans seeded — run `npm run seed:plans` first',
      );
    }

    return this.subscriptionModel.create({
      planId: defaultPlan._id,
      status: 'inactive',
      billingCycle: 'monthly',
    });
  }
}
