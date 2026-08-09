import { IsArray, IsIn, IsString } from 'class-validator';

export class ExportReportDto {
  @IsIn(['csv', 'xlsx']) format: 'csv' | 'xlsx';
  @IsArray() @IsString({ each: true }) sections: string[];
}
