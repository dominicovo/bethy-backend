import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { WorkspaceService } from './workspace.service';
import { Workspace } from './schemas/workspace.schema';

describe('WorkspaceService', () => {
  let service: WorkspaceService;
  const mockModel = {
    findOne: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        WorkspaceService,
        { provide: getModelToken(Workspace.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(WorkspaceService);
    jest.clearAllMocks();
  });

  it('creates the singleton workspace doc if none exists', async () => {
    mockModel.findOne.mockResolvedValue(null);
    mockModel.create.mockResolvedValue({ name: 'Bethy AI', slug: 'bethy' });

    const result = await service.get();

    expect(mockModel.create).toHaveBeenCalled();
    expect(result.name).toBe('Bethy AI');
  });

  it('returns the existing workspace doc if present', async () => {
    mockModel.findOne.mockResolvedValue({ name: 'Existing Co' });
    const result = await service.get();
    expect(mockModel.create).not.toHaveBeenCalled();
    expect(result.name).toBe('Existing Co');
  });

  it('updates fields on the singleton workspace and saves', async () => {
    const existing: { name: string; slug: string; save: jest.Mock } = {
      name: 'Existing Co',
      slug: 'existing',
      save: jest.fn(),
    };
    existing.save.mockImplementation(() => Promise.resolve(existing));
    mockModel.findOne.mockResolvedValue(existing);

    const result = await service.update({ name: 'New Name' });

    expect(existing.save).toHaveBeenCalled();
    expect(result.name).toBe('New Name');
  });

  it('sets the logo url on the singleton workspace and saves', async () => {
    const existing: { name: string; logoUrl?: string; save: jest.Mock } = {
      name: 'Existing Co',
      save: jest.fn(),
    };
    existing.save.mockImplementation(() => Promise.resolve(existing));
    mockModel.findOne.mockResolvedValue(existing);

    const result = await service.updateLogo('https://cdn.example.com/logo.png');

    expect(existing.save).toHaveBeenCalled();
    expect(result.logoUrl).toBe('https://cdn.example.com/logo.png');
  });
});
