import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ProjectCommentService } from './project-comment.service';
import { ProjectComment } from './schemas/project-comment.schema';
import { CreateCommentDto } from './dto/create-comment.dto';

describe('ProjectCommentService', () => {
  let service: ProjectCommentService;
  const mockModel = { find: jest.fn(), create: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ProjectCommentService,
        { provide: getModelToken(ProjectComment.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(ProjectCommentService);
    jest.clearAllMocks();
  });

  it('lists comments scoped to a project, oldest first', async () => {
    const sort = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue([{ text: 'Looks good' }]),
    });
    mockModel.find.mockReturnValue({ sort });
    const result = await service.findAllForProject('p1');
    expect(mockModel.find).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(result).toEqual([{ text: 'Looks good' }]);
  });

  it('creates a comment with the calling user as author', async () => {
    mockModel.create.mockResolvedValue({
      text: 'Looks good',
      projectId: 'p1',
      authorId: 'u1',
    });
    const dto: CreateCommentDto = { text: 'Looks good' };
    const result = await service.create('p1', 'u1', dto);
    expect(mockModel.create).toHaveBeenCalledWith({
      text: 'Looks good',
      projectId: 'p1',
      authorId: 'u1',
    });
    expect(result.authorId).toBe('u1');
  });
});
