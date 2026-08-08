import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { BillingLimitsService } from './billing-limits.service';
import { Subscription } from './schemas/subscription.schema';
import { Plan } from './schemas/plan.schema';
import { PropertiesService } from '../properties/properties.service';
import { TeamService } from '../team/team.service';
import { PlanLimitExceededException } from '../../common/exceptions/plan-limit-exceeded.exception';

describe('BillingLimitsService', () => {
  let service: BillingLimitsService;
  const subscriptionModel = { findOne: jest.fn() };
  const planModel = { findById: jest.fn(), findOne: jest.fn() };
  const propertiesService = { countUnits: jest.fn() };
  const teamService = { countActiveMembers: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        BillingLimitsService,
        {
          provide: getModelToken(Subscription.name),
          useValue: subscriptionModel,
        },
        { provide: getModelToken(Plan.name), useValue: planModel },
        { provide: PropertiesService, useValue: propertiesService },
        { provide: TeamService, useValue: teamService },
      ],
    }).compile();
    service = module.get(BillingLimitsService);
    jest.clearAllMocks();
  });

  it('allows any number of units when the active plan unitCap is null (unlimited)', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({
      name: 'Enterprise',
      unitCap: null,
      teamCap: null,
    });
    propertiesService.countUnits.mockResolvedValue(500);

    await expect(service.checkUnitCap(1000)).resolves.toBeUndefined();
  });

  it('allows adding units that stay within the cap', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({
      name: 'Pro',
      unitCap: 10,
      teamCap: 2,
    });
    propertiesService.countUnits.mockResolvedValue(8);

    await expect(service.checkUnitCap(2)).resolves.toBeUndefined();
  });

  it('throws PlanLimitExceededException when adding units would exceed the cap', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({
      name: 'Pro',
      unitCap: 10,
      teamCap: 2,
    });
    propertiesService.countUnits.mockResolvedValue(9);

    await expect(service.checkUnitCap(2)).rejects.toThrow(
      PlanLimitExceededException,
    );
  });

  it('allows any number of team members when the active plan teamCap is null (unlimited)', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({
      name: 'Enterprise',
      unitCap: null,
      teamCap: null,
    });
    teamService.countActiveMembers.mockResolvedValue(50);

    await expect(service.checkTeamCap(10)).resolves.toBeUndefined();
  });

  it('throws PlanLimitExceededException when adding team members would exceed the cap', async () => {
    subscriptionModel.findOne.mockResolvedValue({ planId: 'p1' });
    planModel.findById.mockResolvedValue({
      name: 'Pro',
      unitCap: 10,
      teamCap: 2,
    });
    teamService.countActiveMembers.mockResolvedValue(2);

    await expect(service.checkTeamCap(1)).rejects.toThrow(
      PlanLimitExceededException,
    );
  });

  it('falls back to the default Pro plan caps when no subscription exists yet', async () => {
    subscriptionModel.findOne.mockResolvedValue(null);
    planModel.findOne.mockResolvedValue({
      name: 'Pro',
      unitCap: 10,
      teamCap: 2,
    });
    propertiesService.countUnits.mockResolvedValue(10);

    await expect(service.checkUnitCap(1)).rejects.toThrow(
      PlanLimitExceededException,
    );
  });
});
