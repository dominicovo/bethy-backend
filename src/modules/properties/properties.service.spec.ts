import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { PropertiesService } from './properties.service';
import { Property } from './schemas/property.schema';
import { CreatePropertyDto } from './dto/create-property.dto';

describe('PropertiesService', () => {
  let service: PropertiesService;
  const mockPropertyModel = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PropertiesService,
        { provide: getModelToken(Property.name), useValue: mockPropertyModel },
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
});
