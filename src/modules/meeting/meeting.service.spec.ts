import { Test } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { MeetingService } from './meeting.service';
import { Meeting } from './schemas/meeting.schema';
import { CreateMeetingDto } from './dto/create-meeting.dto';
import { Role } from '../../common/enums/role.enum';

describe('MeetingService', () => {
  let service: MeetingService;
  const mockModel = { find: jest.fn(), findById: jest.fn(), create: jest.fn() };

  const validCreateDto: CreateMeetingDto = {
    title: 'Sprint planning',
    date: '2026-09-01T10:00:00.000Z',
    startTime: '10:00',
    endTime: '10:30',
    location: 'Zoom',
    type: 'Sprint',
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MeetingService,
        { provide: getModelToken(Meeting.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(MeetingService);
    jest.clearAllMocks();
  });

  it('lists all meetings sorted by date when no filter is given', async () => {
    const sort = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ title: 'Sprint planning' }]),
    });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAll({});
    expect(mockModel.find).toHaveBeenCalledWith({});
    expect(result).toEqual([{ title: 'Sprint planning' }]);
  });

  it('filters by status', async () => {
    const sort = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });
    await service.findAll({ status: 'live' });
    expect(mockModel.find).toHaveBeenCalledWith({ status: 'live' });
  });

  it('filters by a case-insensitive search term across title and description', async () => {
    const sort = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    mockModel.find.mockReturnValue({ sort });
    await service.findAll({ search: 'sprint' });
    expect(mockModel.find).toHaveBeenCalledWith({
      $or: [
        { title: { $regex: 'sprint', $options: 'i' } },
        { description: { $regex: 'sprint', $options: 'i' } },
      ],
    });
  });

  it('throws NotFoundException for a missing meeting id', async () => {
    mockModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.findById('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('creates a meeting with the caller as host and status upcoming', async () => {
    mockModel.create.mockResolvedValue({
      title: 'Sprint planning',
      hostId: 'u1',
      status: 'upcoming',
    });
    const result = await service.create('u1', validCreateDto);
    expect(mockModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: 'u1', status: 'upcoming' }),
    );
    expect(result.status).toBe('upcoming');
  });
});

describe('MeetingService ownership checks', () => {
  let service: MeetingService;
  const mockModel = { find: jest.fn(), findById: jest.fn(), create: jest.fn() };

  const hostMeeting = {
    _id: 'm1',
    hostId: { toString: () => 'host-1' },
    status: 'upcoming',
    save: jest.fn(),
    deleteOne: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MeetingService,
        { provide: getModelToken(Meeting.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(MeetingService);
    jest.clearAllMocks();

    mockModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(hostMeeting),
    });
    hostMeeting.save.mockResolvedValue({ ...hostMeeting, title: 'Updated' });
    hostMeeting.deleteOne.mockResolvedValue(undefined);
  });

  it('allows the host to update their own meeting', async () => {
    const result = await service.update(
      'm1',
      { userId: 'host-1', email: 'h@bethy.app', role: Role.MEMBER },
      { title: 'Updated' },
    );
    expect(result.title).toBe('Updated');
  });

  it('allows an Admin to update a meeting they do not host', async () => {
    const result = await service.update(
      'm1',
      { userId: 'other-user', email: 'a@bethy.app', role: Role.ADMIN },
      { title: 'Updated' },
    );
    expect(result.title).toBe('Updated');
  });

  it("rejects a non-host, non-admin member from updating someone else's meeting", async () => {
    await expect(
      service.update(
        'm1',
        { userId: 'other-user', email: 'm@bethy.app', role: Role.MEMBER },
        { title: 'Updated' },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it("rejects a non-host, non-admin member from deleting someone else's meeting", async () => {
    await expect(
      service.remove('m1', {
        userId: 'other-user',
        email: 'm@bethy.app',
        role: Role.MEMBER,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows the host to delete their own meeting', async () => {
    await service.remove('m1', {
      userId: 'host-1',
      email: 'h@bethy.app',
      role: Role.MEMBER,
    });
    expect(hostMeeting.deleteOne).toHaveBeenCalled();
  });
});
