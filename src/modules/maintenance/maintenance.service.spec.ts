import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { MaintenanceService } from './maintenance.service';
import {
  MaintenanceRequest,
  MaintenanceCategory,
  MaintenancePriority,
  MaintenanceStatus,
} from './schemas/maintenance-request.schema';
import { Tradesperson } from './schemas/tradesperson.schema';
import { Property } from '../properties/schemas/property.schema';
import { Tenant } from '../tenants/schemas/tenant.schema';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';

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
