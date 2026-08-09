import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { CalendarService } from './calendar.service';
import { CalendarEvent } from './schemas/calendar-event.schema';
import { CreateCalendarEventDto } from './dto/create-calendar-event.dto';

describe('CalendarService', () => {
  let service: CalendarService;
  const mockModel = {
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };

  const validCreateDto: CreateCalendarEventDto = {
    title: 'Viewing',
    date: '2026-09-01T10:00:00.000Z',
    startTime: '10:00',
    endTime: '10:30',
    type: 'Viewing',
    location: '12 Baker Street',
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        CalendarService,
        { provide: getModelToken(CalendarEvent.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(CalendarService);
    jest.clearAllMocks();
  });

  it('lists all events sorted by date', async () => {
    const sort = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ title: 'Viewing' }]),
    });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAll();
    expect(mockModel.find).toHaveBeenCalledWith({});
    expect(sort).toHaveBeenCalledWith({ date: 1 });
    expect(result).toEqual([{ title: 'Viewing' }]);
  });

  it('throws NotFoundException for a missing event id', async () => {
    mockModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.findById('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('creates a calendar event', async () => {
    mockModel.create.mockResolvedValue({
      title: 'Viewing',
      date: new Date('2026-09-01'),
    });
    const result = await service.create(validCreateDto);
    expect(mockModel.create).toHaveBeenCalled();
    expect(result.title).toBe('Viewing');
  });

  it('updates a calendar event and returns the updated document', async () => {
    mockModel.findByIdAndUpdate.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue({ _id: 'event-1', location: '14 Baker Street' }),
    });
    const result = await service.update('event-1', {
      location: '14 Baker Street',
    });
    expect(mockModel.findByIdAndUpdate).toHaveBeenCalledWith(
      'event-1',
      { location: '14 Baker Street' },
      { new: true },
    );
    expect(result.location).toBe('14 Baker Street');
  });

  it('throws NotFoundException when updating a missing event', async () => {
    mockModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(
      service.update('missing-id', { location: 'nowhere' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException when removing a missing event', async () => {
    mockModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.remove('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('CalendarService date-range filtering', () => {
  let service: CalendarService;
  const mockModel = {
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    findByIdAndDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        CalendarService,
        { provide: getModelToken(CalendarEvent.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(CalendarService);
    jest.clearAllMocks();
  });

  it('builds a $gte/$lte range query when both from and to are given', async () => {
    const sort = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });

    await service.findAllInRange({
      from: '2026-09-01T00:00:00.000Z',
      to: '2026-09-30T23:59:59.000Z',
    });

    expect(mockModel.find).toHaveBeenCalledWith({
      date: {
        $gte: new Date('2026-09-01T00:00:00.000Z'),
        $lte: new Date('2026-09-30T23:59:59.000Z'),
      },
    });
  });

  it('builds a $gte-only query when only from is given', async () => {
    const sort = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });

    await service.findAllInRange({ from: '2026-09-01T00:00:00.000Z' });

    expect(mockModel.find).toHaveBeenCalledWith({
      date: { $gte: new Date('2026-09-01T00:00:00.000Z') },
    });
  });

  it('builds a $lte-only query when only to is given', async () => {
    const sort = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });

    await service.findAllInRange({ to: '2026-09-30T23:59:59.000Z' });

    expect(mockModel.find).toHaveBeenCalledWith({
      date: { $lte: new Date('2026-09-30T23:59:59.000Z') },
    });
  });

  it('queries everything when neither from nor to is given', async () => {
    const sort = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });

    await service.findAllInRange({});

    expect(mockModel.find).toHaveBeenCalledWith({});
  });
});
