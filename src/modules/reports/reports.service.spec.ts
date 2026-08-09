import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ReportsService } from './reports.service';

describe('ReportsService.getSummary', () => {
  let service: ReportsService;
  const taskModel = { aggregate: jest.fn(), find: jest.fn() };
  const invoiceModel = { aggregate: jest.fn(), find: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: getModelToken('Task'), useValue: taskModel },
        { provide: getModelToken('Invoice'), useValue: invoiceModel },
      ],
    }).compile();
    service = module.get(ReportsService);
    jest.clearAllMocks();
  });

  it('computes tasksCompleted, tasksCreated, completionRate, and revenue for the given range', async () => {
    taskModel.aggregate.mockResolvedValue([
      { created: [{ count: 20 }], completed: [{ count: 15 }] },
    ]);
    invoiceModel.aggregate.mockResolvedValue([{ _id: null, total: 4200 }]);

    const result = await service.getSummary('30d');

    expect(result).toEqual({
      tasksCreated: 20,
      tasksCompleted: 15,
      completionRate: 75,
      revenue: 4200,
    });
    expect(taskModel.aggregate).toHaveBeenCalled();
    expect(invoiceModel.aggregate).toHaveBeenCalled();
  });

  it('returns a zero completionRate and zero revenue when there is no data in range', async () => {
    taskModel.aggregate.mockResolvedValue([{ created: [], completed: [] }]);
    invoiceModel.aggregate.mockResolvedValue([]);

    const result = await service.getSummary('7d');

    expect(result).toEqual({
      tasksCreated: 0,
      tasksCompleted: 0,
      completionRate: 0,
      revenue: 0,
    });
  });
});
