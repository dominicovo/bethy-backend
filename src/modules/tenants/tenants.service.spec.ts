import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { TenantsService } from './tenants.service';
import { Tenant } from './schemas/tenant.schema';
import { Property } from '../properties/schemas/property.schema';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';

describe('TenantsService', () => {
  let service: TenantsService;
  const mockTenantModel = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };
  const mockPropertyModel = { findById: jest.fn() };
  const unitId = new Types.ObjectId();

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TenantsService,
        { provide: getModelToken(Tenant.name), useValue: mockTenantModel },
        { provide: getModelToken(Property.name), useValue: mockPropertyModel },
      ],
    }).compile();
    service = module.get(TenantsService);
    jest.clearAllMocks();
  });

  const baseDto: CreateTenantDto = {
    name: 'John Watson',
    email: 'john@bethy.app',
    phone: '0700000000',
    propertyId: 'prop1',
    unitId: unitId.toString(),
    status: 'Current',
    rentAmount: 1200,
    rentBillingPeriod: 'MONTHLY',
    rentDueDay: 1,
  };

  it('creates a tenant when the referenced property and unit exist', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: 'prop1',
        units: {
          id: (id: string) =>
            id === unitId.toString() ? { _id: unitId } : null,
        },
      }),
    });
    mockTenantModel.create.mockResolvedValue({
      _id: 't1',
      name: 'John Watson',
    });

    const result = await service.create(baseDto);

    expect(mockTenantModel.create).toHaveBeenCalledWith(baseDto);
    expect(result.name).toBe('John Watson');
  });

  it('throws NotFoundException when the referenced property does not exist', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.create({ ...baseDto, propertyId: 'missing-prop' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException when the referenced unit does not exist on the property', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue({ _id: 'prop1', units: { id: () => null } }),
    });

    await expect(service.create(baseDto)).rejects.toThrow(NotFoundException);
  });

  it('searches by name or email when a search term is given', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ exec });
    mockTenantModel.find.mockReturnValue({ sort });

    await service.findAll('john');

    expect(mockTenantModel.find).toHaveBeenCalledWith({
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      $or: [{ name: expect.any(RegExp) }, { email: expect.any(RegExp) }],
    });
  });

  it('treats regex-special characters in the search term literally', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ exec });
    mockTenantModel.find.mockReturnValue({ sort });

    await expect(service.findAll('john (watson)')).resolves.toEqual([]);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const filter = mockTenantModel.find.mock.calls[0][0] as {
      $or: Array<{ name?: RegExp; email?: RegExp }>;
    };
    const nameRegex = filter.$or[0].name;
    expect(nameRegex).toBeInstanceOf(RegExp);
    // The parentheses should be escaped, not treated as a capture group,
    // so the literal string matches and nothing throws.
    expect(nameRegex?.test('john (watson)')).toBe(true);
    expect(nameRegex?.source).toBe('john \\(watson\\)');
  });

  it('finds a tenant by id with propertyId populated', async () => {
    const populate = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 't1', name: 'John Watson' }),
    });
    mockTenantModel.findById.mockReturnValue({ populate });

    const result = await service.findById('t1');

    expect(populate).toHaveBeenCalledWith('propertyId');
    expect(result.name).toBe('John Watson');
  });

  it('throws NotFoundException from findById when the tenant does not exist', async () => {
    mockTenantModel.findById.mockReturnValue({
      populate: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
    });

    await expect(service.findById('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('updates a tenant without touching property/unit when neither changes', async () => {
    const updatedTenant = { _id: 't1', name: 'Updated Name' };
    mockTenantModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(updatedTenant),
    });

    const dto: UpdateTenantDto = { name: 'Updated Name' };
    const result = await service.update('t1', dto);

    expect(mockPropertyModel.findById).not.toHaveBeenCalled();
    expect(mockTenantModel.findByIdAndUpdate).toHaveBeenCalledWith('t1', dto, {
      new: true,
    });
    expect(result).toBe(updatedTenant);
  });

  it('re-validates property and unit when update changes unitId', async () => {
    // Simulates the *unpopulated* document that update() reads its fallback
    // ids from: propertyId is a real ObjectId-like ref, not a hydrated
    // Property document (whose .toString() would NOT return the id).
    const propertyObjectId = new Types.ObjectId();
    mockTenantModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: 't1',
        propertyId: propertyObjectId,
        unitId,
      }),
    });
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: propertyObjectId.toString(),
        units: {
          id: (id: string) =>
            id === unitId.toString() ? { _id: unitId } : null,
        },
      }),
    });
    mockTenantModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 't1', unitId }),
    });

    const dto: UpdateTenantDto = { unitId: unitId.toString() };
    await service.update('t1', dto);

    expect(mockPropertyModel.findById).toHaveBeenCalledWith(
      propertyObjectId.toString(),
    );
  });

  it('re-validates property and unit when only unitId changes and propertyId does not', async () => {
    // Regression test: current.propertyId must resolve to the real id even
    // though it is never explicitly supplied in the update dto. Before the
    // fix, this path fetched the tenant via findById() (which populates
    // propertyId into a full Property document), and calling .toString() on
    // that document does not return its id, causing a CastError downstream.
    const propertyObjectId = new Types.ObjectId();
    const newUnitId = new Types.ObjectId();
    mockTenantModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: 't1',
        propertyId: propertyObjectId,
        unitId,
      }),
    });
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: propertyObjectId.toString(),
        units: {
          id: (id: string) =>
            id === newUnitId.toString() ? { _id: newUnitId } : null,
        },
      }),
    });
    mockTenantModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: 't1',
        unitId: newUnitId,
        propertyId: propertyObjectId,
      }),
    });

    const dto: UpdateTenantDto = { unitId: newUnitId.toString() };
    await service.update('t1', dto);

    expect(mockPropertyModel.findById).toHaveBeenCalledWith(
      propertyObjectId.toString(),
    );
  });

  it('re-validates property and unit when only propertyId changes and unitId does not', async () => {
    const oldPropertyId = new Types.ObjectId();
    const newPropertyId = new Types.ObjectId();
    mockTenantModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: 't1',
        propertyId: oldPropertyId,
        unitId,
      }),
    });
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: newPropertyId.toString(),
        units: {
          id: (id: string) =>
            id === unitId.toString() ? { _id: unitId } : null,
        },
      }),
    });
    mockTenantModel.findByIdAndUpdate.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue({ _id: 't1', unitId, propertyId: newPropertyId }),
    });

    const dto: UpdateTenantDto = { propertyId: newPropertyId.toString() };
    await service.update('t1', dto);

    expect(mockPropertyModel.findById).toHaveBeenCalledWith(
      newPropertyId.toString(),
    );
  });

  it('throws NotFoundException from update when the new unit does not exist on the property', async () => {
    const propertyObjectId = new Types.ObjectId();
    mockTenantModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: 't1',
        propertyId: propertyObjectId,
        unitId,
      }),
    });
    mockPropertyModel.findById.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue({ _id: 'prop1', units: { id: () => null } }),
    });

    await expect(
      service.update('t1', { unitId: new Types.ObjectId().toString() }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException from update when the tenant to re-validate does not exist', async () => {
    mockTenantModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.update('missing-id', { unitId: new Types.ObjectId().toString() }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException from update when the tenant id does not exist', async () => {
    mockTenantModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.update('missing-id', { name: 'Nope' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('removes a tenant when it exists', async () => {
    mockTenantModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 't1' }),
    });

    await expect(service.remove('t1')).resolves.toBeUndefined();
    expect(mockTenantModel.findByIdAndDelete).toHaveBeenCalledWith('t1');
  });

  it('throws NotFoundException from remove when the tenant id does not exist', async () => {
    mockTenantModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(service.remove('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });
});
