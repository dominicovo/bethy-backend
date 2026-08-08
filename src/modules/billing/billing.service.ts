import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import Stripe from 'stripe';
import { Plan, PlanDocument } from './schemas/plan.schema';
import {
  Subscription,
  SubscriptionDocument,
} from './schemas/subscription.schema';
import { Invoice, InvoiceDocument } from './schemas/invoice.schema';
import { PlanKey, BillingCycle } from './stripe.service';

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

  async handleStripeEvent(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        const planKey = session.metadata?.planKey as PlanKey | undefined;
        const billingCycle =
          (session.metadata?.billingCycle as BillingCycle | undefined) ??
          'monthly';
        if (!planKey) return;

        const plan = await this.planModel.findOne({ key: planKey });
        if (!plan) return;

        await this.subscriptionModel.findOneAndUpdate(
          {},
          {
            planId: plan._id,
            stripeCustomerId:
              typeof session.customer === 'string'
                ? session.customer
                : session.customer?.id,
            stripeSubscriptionId:
              typeof session.subscription === 'string'
                ? session.subscription
                : session.subscription?.id,
            status: 'active',
            billingCycle,
          },
          { upsert: true, new: true },
        );
        break;
      }
      case 'invoice.paid': {
        const invoice = event.data.object;
        await this.invoiceModel.findOneAndUpdate(
          { stripeInvoiceId: invoice.id },
          {
            stripeInvoiceId: invoice.id,
            date: new Date(
              (invoice.created ?? Math.floor(Date.now() / 1000)) * 1000,
            ),
            amount: (invoice.amount_paid ?? 0) / 100,
            status: invoice.status ?? 'paid',
            downloadUrl: invoice.hosted_invoice_url ?? undefined,
          },
          { upsert: true, new: true },
        );
        break;
      }
      default:
        break;
    }
  }
}
