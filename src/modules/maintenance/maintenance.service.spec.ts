import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { MaintenanceService } from './maintenance.service';
import {
  MaintenanceRequest,
  MaintenanceCategory,
  MaintenancePriority,
  MaintenanceStatus,
  TimelineEntry,
} from './schemas/maintenance-request.schema';
import { Tradesperson } from './schemas/tradesperson.schema';
import { Property } from '../properties/schemas/property.schema';
import { Tenant } from '../tenants/schemas/tenant.schema';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { InvalidStatusTransitionException } from '../../common/exceptions/invalid-status-transition.exception';

describe('MaintenanceService CRUD', () => {
  let service: MaintenanceService;
  const requestModel = {
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };
  const tradespersonModel = { findById: jest.fn() };
  const propertyModel = { findById: jest.fn() };
  const tenantModel = { findById: jest.fn() };

  const validCreateDto: CreateMaintenanceRequestDto = {
    title: 'Leaky tap',
    description: 'Kitchen sink',
    category: MaintenanceCategory.PLUMBING,
    priority: MaintenancePriority.MEDIUM,
    propertyId: 'p1',
    tenantId: 't1',
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MaintenanceService,
        {
          provide: getModelToken(MaintenanceRequest.name),
          useValue: requestModel,
        },
        {
          provide: getModelToken(Tradesperson.name),
          useValue: tradespersonModel,
        },
        { provide: getModelToken(Property.name), useValue: propertyModel },
        { provide: getModelToken(Tenant.name), useValue: tenantModel },
      ],
    }).compile();
    service = module.get(MaintenanceService);
    jest.clearAllMocks();
  });

  it('lists requests filtered by status/property/tenant', async () => {
    const exec = jest
      .fn()
      .mockResolvedValue([{ _id: '1', status: MaintenanceStatus.REPORTED }]);
    requestModel.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({ exec }),
    });

    const result = await service.list({ status: MaintenanceStatus.REPORTED });

    expect(requestModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ status: MaintenanceStatus.REPORTED }),
    );
    expect(result).toHaveLength(1);
  });

  it('throws NotFoundException for a missing request', async () => {
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.findById('missing')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects create() when the property does not exist', async () => {
    propertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(service.create(validCreateDto)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects create() when the tenant does not exist', async () => {
    propertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });
    tenantModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(service.create(validCreateDto)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('creates a request with an initial timeline entry when refs are valid', async () => {
    propertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });
    tenantModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 't1' }),
    });
    requestModel.create.mockResolvedValue({
      _id: 'r1',
      timeline: [{ actor: 'tenant', message: 'x', at: new Date() }],
    });

    const result = await service.create(validCreateDto);

    expect(requestModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        status: MaintenanceStatus.REPORTED,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        timeline: expect.arrayContaining([
          expect.objectContaining({ actor: 'tenant' }),
        ]),
      }),
    );
    expect(result.timeline).toHaveLength(1);
  });

  it('updates a request when it exists', async () => {
    const updated = { _id: 'r1', title: 'New title' };
    requestModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(updated),
    });

    const dto: UpdateMaintenanceRequestDto = { title: 'New title' };
    const result = await service.update('r1', dto);

    expect(requestModel.findByIdAndUpdate).toHaveBeenCalledWith('r1', dto, {
      new: true,
    });
    expect(result).toBe(updated);
  });

  it('throws NotFoundException when updating a missing request', async () => {
    requestModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(service.update('missing', { title: 'x' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('deletes a request, throwing if it does not exist', async () => {
    requestModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
  });

  it('deletes a request that exists', async () => {
    requestModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'r1' }),
    });
    await expect(service.remove('r1')).resolves.toBeUndefined();
  });

  it('appends a photo url to an existing request', async () => {
    const doc = {
      _id: 'r1',
      photos: ['existing.jpg'],
      save: jest.fn(),
    };
    doc.save.mockResolvedValue(doc);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    const result = await service.addPhoto('r1', 'new.jpg');

    expect(doc.photos).toEqual(['existing.jpg', 'new.jpg']);
    expect(doc.save).toHaveBeenCalled();
    expect(result).toBe(doc);
  });

  it('throws NotFoundException when adding a photo to a missing request', async () => {
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.addPhoto('missing', 'new.jpg')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('MaintenanceService state machine', () => {
  let service: MaintenanceService;
  const requestModel = {
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };
  const tradespersonModel = { findById: jest.fn() };
  const propertyModel = { findById: jest.fn() };
  const tenantModel = { findById: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MaintenanceService,
        {
          provide: getModelToken(MaintenanceRequest.name),
          useValue: requestModel,
        },
        {
          provide: getModelToken(Tradesperson.name),
          useValue: tradespersonModel,
        },
        { provide: getModelToken(Property.name), useValue: propertyModel },
        { provide: getModelToken(Tenant.name), useValue: tenantModel },
      ],
    }).compile();
    service = module.get(MaintenanceService);
    jest.clearAllMocks();
  });

  interface MockMaintenanceDoc {
    _id: string;
    status: MaintenanceStatus;
    timeline: TimelineEntry[];
    tradespersonId?: string;
    scheduledAt?: Date;
    feeEstimate?: number;
    approvedAt?: Date;
    completedAt?: Date;
    verificationNote?: string;
    save: jest.Mock;
  }

  function buildRequest(status: MaintenanceStatus): MockMaintenanceDoc {
    const doc: MockMaintenanceDoc = {
      _id: 'r1',
      status,
      timeline: [],
      save: jest.fn(),
    };
    doc.save.mockImplementation(() => Promise.resolve(doc));
    return doc;
  }

  it('allows REPORTED -> SCOUTING and appends a timeline entry', async () => {
    const doc = buildRequest(MaintenanceStatus.REPORTED);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    const result = await service.startScouting('r1');

    expect(result.status).toBe(MaintenanceStatus.SCOUTING);
    expect(result.timeline).toHaveLength(1);
  });

  it('rejects an illegal jump from SCOUTING straight to IN_PROGRESS', async () => {
    const doc = buildRequest(MaintenanceStatus.SCOUTING);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    await expect(service.approve('r1')).rejects.toThrow(
      InvalidStatusTransitionException,
    );
  });

  it('matches a tradesperson, moving SCOUTING -> AWAITING_APPROVAL', async () => {
    const doc = buildRequest(MaintenanceStatus.SCOUTING);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });
    tradespersonModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'tp1', name: 'Dave Plumb' }),
    });

    const result = await service.matchTradesperson('r1', {
      tradespersonId: 'tp1',
      scheduledAt: '2026-08-10T10:00:00.000Z',
      feeEstimate: 120,
    });

    expect(result.status).toBe(MaintenanceStatus.AWAITING_APPROVAL);
    expect(result.tradespersonId).toBe('tp1');
    expect(result.feeEstimate).toBe(120);
  });

  it('rejects matchTradesperson when the tradesperson does not exist', async () => {
    const doc = buildRequest(MaintenanceStatus.SCOUTING);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });
    tradespersonModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.matchTradesperson('r1', {
        tradespersonId: 'missing-tp',
        scheduledAt: '2026-08-10T10:00:00.000Z',
        feeEstimate: 120,
      }),
    ).rejects.toThrow(NotFoundException);
    expect(doc.save).not.toHaveBeenCalled();
  });

  it('rejects matchTradesperson while still REPORTED (no scouting has happened yet)', async () => {
    const doc = buildRequest(MaintenanceStatus.REPORTED);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    await expect(
      service.matchTradesperson('r1', {
        tradespersonId: 'tp1',
        scheduledAt: '2026-08-10T10:00:00.000Z',
        feeEstimate: 120,
      }),
    ).rejects.toThrow(InvalidStatusTransitionException);
  });

  it('approves AWAITING_APPROVAL -> IN_PROGRESS and stamps approvedAt', async () => {
    const doc = buildRequest(MaintenanceStatus.AWAITING_APPROVAL);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    const result = await service.approve('r1');

    expect(result.status).toBe(MaintenanceStatus.IN_PROGRESS);
    expect(result.approvedAt).toBeInstanceOf(Date);
  });

  it('declines AWAITING_APPROVAL -> SCOUTING and clears the tradesperson match', async () => {
    const doc = buildRequest(MaintenanceStatus.AWAITING_APPROVAL);
    doc.tradespersonId = 'tp1';
    doc.scheduledAt = new Date();
    doc.feeEstimate = 120;
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    const result = await service.decline('r1');

    expect(result.status).toBe(MaintenanceStatus.SCOUTING);
    expect(result.tradespersonId).toBeUndefined();
    expect(result.scheduledAt).toBeUndefined();
    expect(result.feeEstimate).toBeUndefined();
  });

  it('rejects decline() while still SCOUTING (nothing to decline yet)', async () => {
    // Guards against a naive "current status allows this target" matrix:
    // SCOUTING is a legal *target* for startScouting() out of REPORTED/SCOUTING
    // contexts, but decline() must only ever fire out of AWAITING_APPROVAL.
    const doc = buildRequest(MaintenanceStatus.SCOUTING);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    await expect(service.decline('r1')).rejects.toThrow(
      InvalidStatusTransitionException,
    );
  });

  it('completes IN_PROGRESS -> COMPLETED with a verification note', async () => {
    const doc = buildRequest(MaintenanceStatus.IN_PROGRESS);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    const result = await service.complete('r1', {
      verificationNote: 'Tenant confirmed the fix',
    });

    expect(result.status).toBe(MaintenanceStatus.COMPLETED);
    expect(result.completedAt).toBeInstanceOf(Date);
    expect(result.verificationNote).toBe('Tenant confirmed the fix');
  });

  it('rejects completing a request that is still REPORTED', async () => {
    const doc = buildRequest(MaintenanceStatus.REPORTED);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    await expect(
      service.complete('r1', { verificationNote: 'n/a' }),
    ).rejects.toThrow(InvalidStatusTransitionException);
  });

  it('rejects decline() on a REPORTED request (never scouted or matched)', async () => {
    // This is the exact case the assertStatus redesign is justified by: under
    // the brief's original shared LEGAL_TRANSITIONS[current]->[targets] matrix,
    // LEGAL_TRANSITIONS[REPORTED] includes SCOUTING (via startScouting), so a
    // naive "is target in current's legal list" check would have incorrectly
    // let decline() fire here too. assertStatus requires the exact expected
    // predecessor (AWAITING_APPROVAL) and must reject this.
    const doc = buildRequest(MaintenanceStatus.REPORTED);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    await expect(service.decline('r1')).rejects.toThrow(
      InvalidStatusTransitionException,
    );
  });

  it('rejects startScouting() on an AWAITING_APPROVAL request (already matched)', async () => {
    // Symmetric case: under the brief's original matrix,
    // LEGAL_TRANSITIONS[AWAITING_APPROVAL] includes SCOUTING (via decline),
    // which is also startScouting()'s hardcoded target. A naive matrix check
    // would have incorrectly let startScouting() fire here too. assertStatus
    // requires the exact expected predecessor (REPORTED) and must reject this.
    const doc = buildRequest(MaintenanceStatus.AWAITING_APPROVAL);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    await expect(service.startScouting('r1')).rejects.toThrow(
      InvalidStatusTransitionException,
    );
  });

  it('rejects any transition once a request is COMPLETED', async () => {
    const doc = buildRequest(MaintenanceStatus.COMPLETED);
    requestModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    await expect(service.startScouting('r1')).rejects.toThrow(
      InvalidStatusTransitionException,
    );
  });
});
