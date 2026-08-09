import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ReportSummaryDto } from './dto/report-summary.dto';
import { Task } from '../project-task/schemas/task.schema';
import { Invoice } from '../billing/schemas/invoice.schema';

export type ReportRange = '7d' | '30d' | '90d';

interface TaskFacetResult {
  created: { count: number }[];
  completed: { count: number }[];
}

interface RevenueAggResult {
  _id: null;
  total: number;
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel('Task') private taskModel: Model<Task>,
    @InjectModel('Invoice') private invoiceModel: Model<Invoice>,
  ) {}

  private rangeToDate(range: ReportRange): Date {
    const days = { '7d': 7, '30d': 30, '90d': 90 }[range];
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  }

  async getSummary(range: ReportRange): Promise<ReportSummaryDto> {
    const since = this.rangeToDate(range);

    const [facet] = await this.taskModel.aggregate<TaskFacetResult>([
      {
        $facet: {
          created: [
            { $match: { createdAt: { $gte: since } } },
            { $count: 'count' },
          ],
          completed: [
            { $match: { done: true, updatedAt: { $gte: since } } },
            { $count: 'count' },
          ],
        },
      },
    ]);
    const tasksCreated: number = facet?.created?.[0]?.count ?? 0;
    const tasksCompleted: number = facet?.completed?.[0]?.count ?? 0;
    const completionRate =
      tasksCreated === 0
        ? 0
        : Math.round((tasksCompleted / tasksCreated) * 100);

    const revenueAgg = await this.invoiceModel.aggregate<RevenueAggResult>([
      { $match: { status: 'paid', date: { $gte: since } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const revenue: number = revenueAgg[0]?.total ?? 0;

    return { tasksCreated, tasksCompleted, completionRate, revenue };
  }
}
