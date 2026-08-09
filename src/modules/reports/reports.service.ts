import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ReportSummaryDto } from './dto/report-summary.dto';
import { Task } from '../project-task/schemas/task.schema';
import { Invoice } from '../billing/schemas/invoice.schema';
import { ExportColumn } from './export.service';
import {
  ExportJobDocument,
  ExportFormat,
  ExportJobType,
} from './schemas/export-job.schema';

export type ReportRange = '7d' | '30d' | '90d';
export type ReportExportSection = 'tasks' | 'revenue';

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
  private static readonly ALLOWED_SECTIONS: readonly ReportExportSection[] = [
    'tasks',
    'revenue',
  ];

  constructor(
    @InjectModel('Task') private taskModel: Model<Task>,
    @InjectModel('Invoice') private invoiceModel: Model<Invoice>,
    @InjectModel('ExportJob') private exportJobModel: Model<ExportJobDocument>,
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

  async buildExportRows(
    sections: string[],
  ): Promise<{ columns: ExportColumn[]; rows: Record<string, unknown>[] }> {
    const invalid = sections.filter(
      (s) =>
        !ReportsService.ALLOWED_SECTIONS.includes(s as ReportExportSection),
    );
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Unknown report section(s): ${invalid.join(', ')}`,
      );
    }

    const columns: ExportColumn[] = [
      { key: 'section', header: 'Section' },
      { key: 'id', header: 'ID' },
      { key: 'summary', header: 'Summary' },
      { key: 'status', header: 'Status' },
      { key: 'date', header: 'Date' },
    ];
    const rows: Record<string, unknown>[] = [];

    if (sections.includes('tasks')) {
      const tasks = await this.taskModel.find().exec();
      for (const task of tasks) {
        const createdAt = (task as unknown as { createdAt?: Date }).createdAt;
        rows.push({
          section: 'tasks',
          id: task._id?.toString(),
          summary: task.text,
          status: task.done ? 'done' : 'open',
          date: createdAt instanceof Date ? createdAt.toISOString() : '',
        });
      }
    }

    if (sections.includes('revenue')) {
      const invoices = await this.invoiceModel.find().exec();
      for (const invoice of invoices) {
        rows.push({
          section: 'revenue',
          id: invoice._id?.toString(),
          summary: `Invoice for ${invoice.amount}`,
          status: invoice.status,
          date: invoice.date instanceof Date ? invoice.date.toISOString() : '',
        });
      }
    }

    return { columns, rows };
  }

  createExportJob(
    requestedBy: string,
    type: ExportJobType,
    format: ExportFormat,
  ): Promise<ExportJobDocument> {
    return this.exportJobModel.create({
      type,
      format,
      requestedBy,
      status: 'pending',
    });
  }

  async completeExportJob(id: string): Promise<void> {
    await this.exportJobModel
      .findByIdAndUpdate(id, { status: 'completed' })
      .exec();
  }

  async failExportJob(id: string): Promise<void> {
    await this.exportJobModel
      .findByIdAndUpdate(id, { status: 'failed' })
      .exec();
  }
}
