import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Subscription,
  SubscriptionDocument,
} from './schemas/subscription.schema';
import { Plan, PlanDocument } from './schemas/plan.schema';
import { PropertiesService } from '../properties/properties.service';
import { TeamService } from '../team/team.service';
import { PlanLimitExceededException } from '../../common/exceptions/plan-limit-exceeded.exception';

@Injectable()
export class BillingLimitsService {
  constructor(
    @InjectModel(Subscription.name)
    private subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(Plan.name) private planModel: Model<PlanDocument>,
    @Inject(forwardRef(() => PropertiesService))
    private propertiesService: PropertiesService,
    @Inject(forwardRef(() => TeamService)) private teamService: TeamService,
  ) {}

  private async getActivePlan(): Promise<PlanDocument | null> {
    const subscription = await this.subscriptionModel.findOne();
    if (subscription) {
      return this.planModel.findById(subscription.planId);
    }
    // No subscription doc yet (fresh install, before the first checkout) —
    // still enforce the default Pro caps rather than leaving usage uncapped.
    return this.planModel.findOne({ key: 'pro' });
  }

  async checkUnitCap(additionalUnits: number): Promise<void> {
    const plan = await this.getActivePlan();
    if (!plan || plan.unitCap === null || plan.unitCap === undefined) return;

    const currentUnits = await this.propertiesService.countUnits();
    if (currentUnits + additionalUnits > plan.unitCap) {
      throw new PlanLimitExceededException(
        `Adding ${additionalUnits} unit(s) would exceed the ${plan.name} plan's cap of ${plan.unitCap} units`,
      );
    }
  }

  async checkTeamCap(additionalMembers: number): Promise<void> {
    const plan = await this.getActivePlan();
    if (!plan || plan.teamCap === null || plan.teamCap === undefined) return;

    const currentMembers = await this.teamService.countActiveMembers();
    if (currentMembers + additionalMembers > plan.teamCap) {
      throw new PlanLimitExceededException(
        `Adding ${additionalMembers} member(s) would exceed the ${plan.name} plan's cap of ${plan.teamCap} team members`,
      );
    }
  }
}
