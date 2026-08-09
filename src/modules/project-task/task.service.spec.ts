import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { TaskService } from './task.service';
import { Task } from './schemas/task.schema';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

describe('TaskService', () => {
  let service: TaskService;
  const mockModel = {
    find: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findOneAndDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getModelToken(Task.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(TaskService);
    jest.clearAllMocks();
  });

  it('lists tasks scoped to a project', async () => {
    const sort = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ text: 'Wire up CI' }]),
    });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAllForProject('p1');
    expect(mockModel.find).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(result).toEqual([{ text: 'Wire up CI' }]);
  });

  it('creates a task under the given project', async () => {
    mockModel.create.mockResolvedValue({
      text: 'Wire up CI',
      projectId: 'p1',
      done: false,
    });
    const dto: CreateTaskDto = { text: 'Wire up CI' };
    const result = await service.create('p1', dto);
    expect(mockModel.create).toHaveBeenCalledWith({
      text: 'Wire up CI',
      projectId: 'p1',
    });
    expect(result.done).toBe(false);
  });

  it('toggles done on an existing task scoped to its project', async () => {
    mockModel.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ done: true }),
    });
    const dto: UpdateTaskDto = { done: true };
    const result = await service.update('p1', 't1', dto);
    expect(mockModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 't1', projectId: 'p1' },
      dto,
      { new: true },
    );
    expect(result.done).toBe(true);
  });

  it('throws NotFoundException when updating a task not in that project', async () => {
    mockModel.findOneAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(
      service.update('p1', 'wrong-task', { done: true }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException when removing a missing task', async () => {
    mockModel.findOneAndDelete.mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.remove('p1', 'missing-task')).rejects.toThrow(
      NotFoundException,
    );
  });
});
