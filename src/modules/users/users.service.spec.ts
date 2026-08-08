import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { UsersService } from './users.service';
import { User } from './schemas/user.schema';
import { Role } from '../../common/enums/role.enum';

describe('UsersService', () => {
  let service: UsersService;
  const mockModel = {
    create: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getModelToken(User.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(UsersService);
    jest.clearAllMocks();
  });

  it('creates a user with the given fields', async () => {
    mockModel.create.mockResolvedValue({
      _id: '1',
      name: 'Ada',
      email: 'ada@bethy.app',
    });

    const result = await service.create({
      name: 'Ada',
      email: 'ada@bethy.app',
    });

    expect(mockModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Ada', email: 'ada@bethy.app' }),
    );
    expect(result.email).toBe('ada@bethy.app');
  });

  it('finds a user by email', async () => {
    const mockUser = { _id: '1', email: 'ada@bethy.app' };
    mockModel.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue(mockUser),
    });
    const result = await service.findByEmail('ada@bethy.app');
    expect(mockModel.findOne).toHaveBeenCalledWith({ email: 'ada@bethy.app' });
    expect(result?.email).toBe('ada@bethy.app');
  });

  it('updates a user role', async () => {
    mockModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ _id: '1', role: 'MEMBER' }),
    });
    const result = await service.updateRole('1', Role.MEMBER);
    expect(mockModel.findByIdAndUpdate).toHaveBeenCalledWith(
      '1',
      { role: Role.MEMBER },
      { new: true },
    );
    expect(result?.role).toBe('MEMBER');
  });
});
