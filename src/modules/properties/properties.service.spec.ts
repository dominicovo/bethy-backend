import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { PropertiesService } from './properties.service';
import { Property } from './schemas/property.schema';
import { Tenant } from '../tenants/schemas/tenant.schema';
import { CreatePropertyDto } from './dto/create-property.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';
import { PropertyHasTenantsException } from '../../common/exceptions/property-has-tenants.exception';

describe('PropertiesService', () => {
  let service: PropertiesService;
  const mockPropertyModel = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
    aggregate: jest.fn(),
  };
  const mockTenantModel = {
    find: jest.fn(),
    countDocuments: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: getModelToken(Property.name), useValue: mockPropertyModel },
        { provide: getModelToken(Tenant.name), useValue: mockTenantModel },
      ],
    }).compile();
    service = module.get(PropertiesService);
    jest.clearAllMocks();
  });

  it('creates a property with the given fields', async () => {
    mockPropertyModel.create.mockResolvedValue({
      _id: 'p1',
      name: '221B Baker Street',
    });

    const dto: CreatePropertyDto = {
      name: '221B Baker Street',
      address: 'Baker Street',
      city: 'London',
      status: 'Vacant',
      houseType: 'Flat',
      propertyType: 'Residential',
      occupancyType: 'Vacant',
    };
    const result = await service.create(dto);

    expect(mockPropertyModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: '221B Baker Street' }),
    );
    expect(result.name).toBe('221B Baker Street');
  });

  it('searches by name or address when a search term is given', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ exec });
    mockPropertyModel.find.mockReturnValue({ sort });

    await service.findAll('baker');

    expect(mockPropertyModel.find).toHaveBeenCalledWith({
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      $or: [{ name: expect.any(RegExp) }, { address: expect.any(RegExp) }],
    });
  });

  it('throws NotFoundException when a property id does not exist', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(service.findById('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('treats regex-special characters in the search term literally', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const sort = jest.fn().mockReturnValue({ exec });
    mockPropertyModel.find.mockReturnValue({ sort });

    await expect(service.findAll('12 (Rear) Lane')).resolves.toEqual([]);

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const filter = mockPropertyModel.find.mock.calls[0][0] as {
      $or: Array<{ name?: RegExp; address?: RegExp }>;
    };
    const nameRegex = filter.$or[0].name;
    expect(nameRegex).toBeInstanceOf(RegExp);
    // The parentheses/spaces should be escaped, not treated as a capture
    // group, so the literal string matches and nothing throws.
    expect(nameRegex?.test('12 (Rear) Lane')).toBe(true);
    expect(nameRegex?.source).toBe('12 \\(Rear\\) Lane');
  });

  it('updates a property and returns the updated document', async () => {
    const updatedProperty = { _id: 'p1', name: 'Updated Name' };
    mockPropertyModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(updatedProperty),
    });

    const dto: UpdatePropertyDto = { name: 'Updated Name' };
    const result = await service.update('p1', dto);

    expect(mockPropertyModel.findByIdAndUpdate).toHaveBeenCalledWith(
      'p1',
      dto,
      { new: true },
    );
    expect(result).toBe(updatedProperty);
  });

  it('throws NotFoundException from update when the property id does not exist', async () => {
    mockPropertyModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.update('missing-id', { name: 'Nope' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('removes a property when it exists', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });
    mockTenantModel.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(0),
    });
    mockPropertyModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });

    await expect(service.remove('p1')).resolves.toBeUndefined();
    expect(mockPropertyModel.findByIdAndDelete).toHaveBeenCalledWith('p1');
  });

  it('throws NotFoundException from remove when the property id does not exist', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(service.remove('missing-id')).rejects.toThrow(
      NotFoundException,
    );
    expect(mockPropertyModel.findByIdAndDelete).not.toHaveBeenCalled();
  });
});

describe('PropertiesService — tenant relationship', () => {
  let service: PropertiesService;
  const mockPropertyModel = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
    aggregate: jest.fn(),
  };
  const mockTenantModel = {
    find: jest.fn(),
    countDocuments: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: getModelToken(Property.name), useValue: mockPropertyModel },
        { provide: getModelToken(Tenant.name), useValue: mockTenantModel },
      ],
    }).compile();
    service = module.get(PropertiesService);
    jest.clearAllMocks();
  });

  it('lists tenants linked to a property', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });
    const findExec = jest
      .fn()
      .mockResolvedValue([{ _id: 't1', name: 'John Watson' }]);
    mockTenantModel.find.mockReturnValue({ exec: findExec });

    const result = await service.findTenantsForProperty('p1');

    expect(mockTenantModel.find).toHaveBeenCalledWith({ propertyId: 'p1' });
    expect(result).toHaveLength(1);
  });

  it('rejects deleting a property that still has tenants with a 409', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });
    mockTenantModel.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(2),
    });

    await expect(service.remove('p1')).rejects.toThrow(
      PropertyHasTenantsException,
    );
    expect(mockPropertyModel.findByIdAndDelete).not.toHaveBeenCalled();
  });

  it('deletes a property with no linked tenants', async () => {
    mockPropertyModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });
    mockTenantModel.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(0),
    });
    mockPropertyModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });

    await service.remove('p1');

    expect(mockPropertyModel.findByIdAndDelete).toHaveBeenCalledWith('p1');
  });

  it('counts total units across all properties', async () => {
    mockPropertyModel.aggregate.mockResolvedValue([{ total: 12 }]);

    await expect(service.countUnits()).resolves.toBe(12);
  });

  it('resolves to 0 units when there are no properties', async () => {
    mockPropertyModel.aggregate.mockResolvedValue([]);

    await expect(service.countUnits()).resolves.toBe(0);
  });
});
