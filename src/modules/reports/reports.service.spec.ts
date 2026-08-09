import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ReportsService } from './reports.service';

describe('ReportsService.getSummary', () => {
  let service: ReportsService;
  const taskModel = { aggregate: jest.fn(), find: jest.fn() };
  const invoiceModel = { aggregate: jest.fn(), find: jest.fn() };
  const exportJobModel = { create: jest.fn(), findByIdAndUpdate: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: getModelToken('Task'), useValue: taskModel },
        { provide: getModelToken('Invoice'), useValue: invoiceModel },
        { provide: getModelToken('ExportJob'), useValue: exportJobModel },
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

describe('buildExportRows / export job lifecycle', () => {
  let service2: ReportsService;
  const taskModel = { aggregate: jest.fn(), find: jest.fn() };
  const invoiceModel = { aggregate: jest.fn(), find: jest.fn() };
  const exportJobModel = {
    create: jest.fn(),
    findByIdAndUpdate: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: getModelToken('Task'), useValue: taskModel },
        { provide: getModelToken('Invoice'), useValue: invoiceModel },
        { provide: getModelToken('ExportJob'), useValue: exportJobModel },
      ],
    }).compile();
    service2 = module.get(ReportsService);
    jest.clearAllMocks();
    exportJobModel.findByIdAndUpdate.mockReturnValue({
      exec: jest.fn().mockResolvedValue({}),
    });
  });

  it('builds rows for the tasks and revenue sections', async () => {
    taskModel.find.mockReturnValue({
      exec: jest.fn().mockResolvedValue([
        {
          _id: 't1',
          text: 'Fix boiler',
          done: true,
          createdAt: new Date('2026-01-01'),
        },
      ]),
    });
    invoiceModel.find.mockReturnValue({
      exec: jest.fn().mockResolvedValue([
        {
          _id: 'inv1',
          amount: 500,
          status: 'paid',
          date: new Date('2026-01-02'),
        },
      ]),
    });

    const { columns, rows } = await service2.buildExportRows([
      'tasks',
      'revenue',
    ]);

    expect(columns.map((c) => c.key)).toEqual([
      'section',
      'id',
      'summary',
      'status',
      'date',
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      section: 'tasks',
      summary: 'Fix boiler',
      status: 'done',
    });
    expect(rows[1]).toMatchObject({ section: 'revenue', status: 'paid' });
  });

  it('rejects an unknown section', async () => {
    await expect(
      service2.buildExportRows(['not-a-real-section']),
    ).rejects.toThrow('Unknown report section(s): not-a-real-section');
  });

  it('creates, completes, and fails export jobs', async () => {
    exportJobModel.create.mockResolvedValue({ _id: 'job1' });
    await service2.createExportJob('user-1', 'report', 'csv');
    expect(exportJobModel.create).toHaveBeenCalledWith({
      type: 'report',
      format: 'csv',
      requestedBy: 'user-1',
      status: 'pending',
    });

    await service2.completeExportJob('job1');
    expect(exportJobModel.findByIdAndUpdate).toHaveBeenCalledWith('job1', {
      status: 'completed',
    });

    await service2.failExportJob('job1');
    expect(exportJobModel.findByIdAndUpdate).toHaveBeenCalledWith('job1', {
      status: 'failed',
    });
  });
});
