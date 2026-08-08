import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { NotFoundException } from '@nestjs/common';
import { TeamService } from './team.service';
import {
  TeamMember,
  Department,
  TeamMemberStatus,
} from './schemas/team-member.schema';
import { UpdateTeamMemberDto } from './dto/update-team-member.dto';
import { UsersService } from '../users/users.service';
import { Role } from '../../common/enums/role.enum';

describe('TeamService', () => {
  let service: TeamService;
  const mockModel = {
    find: jest.fn(),
    findById: jest.fn(),
    countDocuments: jest.fn(),
  };
  const usersService = { updateRole: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TeamService,
        { provide: getModelToken(TeamMember.name), useValue: mockModel },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();
    service = module.get(TeamService);
    jest.clearAllMocks();
  });

  it('lists team members filtered by department, always excluding inactive members', async () => {
    const exec = jest
      .fn()
      .mockResolvedValue([{ _id: '1', department: Department.LEASING }]);
    mockModel.find.mockReturnValue({
      populate: jest.fn().mockReturnValue({ exec }),
    });

    const result = await service.list({ department: Department.LEASING });

    expect(mockModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ department: Department.LEASING, active: true }),
    );
    expect(result).toHaveLength(1);
  });

  it('throws NotFoundException when a team member does not exist', async () => {
    mockModel.findById.mockReturnValue({
      populate: jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
    });
    await expect(service.findById('missing')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('updates profile fields only', async () => {
    const doc = { _id: '1', jobTitle: 'Old' } as unknown as {
      _id: string;
      jobTitle: string;
      save: jest.Mock;
    };
    doc.save = jest.fn().mockImplementation(() => Promise.resolve(doc));
    mockModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    const dto: UpdateTeamMemberDto = { jobTitle: 'New' };
    const result = await service.update('1', dto);

    expect(doc.jobTitle).toBe('New');
    expect(result).toBe(doc);
  });

  it('deactivates and demotes on remove, without deleting anything', async () => {
    const doc = {
      _id: '1',
      userId: 'u1',
      active: true,
      role: Role.ADMIN,
      status: TeamMemberStatus.ONLINE,
    } as unknown as {
      _id: string;
      userId: string;
      active: boolean;
      role: Role;
      status: TeamMemberStatus;
      save: jest.Mock;
    };
    doc.save = jest.fn().mockImplementation(() => Promise.resolve(doc));
    mockModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(doc),
    });

    const result = await service.remove('1');

    expect(result.active).toBe(false);
    expect(result.status).toBe(TeamMemberStatus.OFFLINE);
    expect(result.role).toBe(Role.MEMBER);
    expect(usersService.updateRole).toHaveBeenCalledWith('u1', Role.MEMBER);
  });

  it('counts active members', async () => {
    mockModel.countDocuments.mockReturnValue({
      exec: jest.fn().mockResolvedValue(3),
    });

    const result = await service.countActiveMembers();

    expect(mockModel.countDocuments).toHaveBeenCalledWith({ active: true });
    expect(result).toBe(3);
  });
});
