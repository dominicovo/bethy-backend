import {
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
import { PropertiesService } from '../properties/properties.service';
import { TeamService } from '../team/team.service';

@Injectable()
export class BillingService {
  constructor(
    @InjectModel(Plan.name) private planModel: Model<PlanDocument>,
    @InjectModel(Subscription.name)
    private subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(Invoice.name) private invoiceModel: Model<InvoiceDocument>,
    @Inject(forwardRef(() => PropertiesService))
    private propertiesService: PropertiesService,
    @Inject(forwardRef(() => TeamService)) private teamService: TeamService,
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

  async getSubscriptionWithUsage(): Promise<{
    subscription: SubscriptionDocument;
    plan: PlanDocument;
    usage: { units: number; teamMembers: number };
  }> {
    const subscription = await this.getOrCreateSubscription();
    const plan = await this.planModel.findById(subscription.planId);
    if (!plan) throw new NotFoundException('Active plan not found');

    const [units, teamMembers] = await Promise.all([
      this.propertiesService.countUnits(),
      this.teamService.countActiveMembers(),
    ]);

    return { subscription, plan, usage: { units, teamMembers } };
  }

  listInvoices(): Promise<InvoiceDocument[]> {
    return this.invoiceModel.find().sort({ date: -1 }).exec();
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
