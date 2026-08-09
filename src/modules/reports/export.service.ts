import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';

export interface ExportColumn {
  key: string;
  header: string;
}

export type ExportFileFormat = 'csv' | 'xlsx';

@Injectable()
export class ExportService {
  async generateBuffer(
    format: ExportFileFormat,
    columns: ExportColumn[],
    rows: Record<string, unknown>[],
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Export');
    sheet.columns = columns.map((c) => ({ header: c.header, key: c.key }));
    rows.forEach((row) => sheet.addRow(row));

    if (format === 'csv') {
      const buffer = await workbook.csv.writeBuffer();
      return Buffer.from(buffer);
    }
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  contentType(format: ExportFileFormat): string {
    return format === 'csv'
      ? 'text/csv'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
}
