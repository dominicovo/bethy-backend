import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { ProjectService } from './project.service';
import { Project } from './schemas/project.schema';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

describe('ProjectService', () => {
  let service: ProjectService;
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
        ProjectService,
        { provide: getModelToken(Project.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(ProjectService);
    jest.clearAllMocks();
  });

  it('lists all projects sorted by newest first', async () => {
    const sort = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ name: 'Bethy Web' }]),
    });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAll();
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(result).toEqual([{ name: 'Bethy Web' }]);
  });

  it('throws NotFoundException when a project id does not exist', async () => {
    mockModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.findById('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('creates a project with the given fields', async () => {
    mockModel.create.mockResolvedValue({ name: 'Bethy Web', category: 'Web' });
    const dto: CreateProjectDto = {
      name: 'Bethy Web',
      category: 'Web',
      description: 'Rebuild',
      priority: 'High',
      dueDate: '2026-09-01',
    };
    const result = await service.create(dto);
    expect(mockModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Bethy Web' }),
    );
    expect(result.name).toBe('Bethy Web');
  });

  it('updates a project and returns the new document', async () => {
    mockModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ name: 'Renamed' }),
    });
    const dto: UpdateProjectDto = { name: 'Renamed' };
    const result = await service.update('1', dto);
    expect(mockModel.findByIdAndUpdate).toHaveBeenCalledWith('1', dto, {
      new: true,
    });
    expect(result.name).toBe('Renamed');
  });

  it('removes a project when it exists', async () => {
    mockModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: 'p1' }),
    });
    await expect(service.remove('p1')).resolves.toBeUndefined();
    expect(mockModel.findByIdAndDelete).toHaveBeenCalledWith('p1');
  });

  it('throws NotFoundException when removing a missing project', async () => {
    mockModel.findByIdAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.remove('missing-id')).rejects.toThrow(
      NotFoundException,
    );
  });
});
