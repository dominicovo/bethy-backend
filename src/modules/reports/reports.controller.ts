import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { ReportsService } from './reports.service';
import { ExportService } from './export.service';
import { ExportReportDto } from './dto/export-report.dto';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(
    private reportsService: ReportsService,
    private exportService: ExportService,
  ) {}

  @Get('summary')
  getSummary(@Query('range') range: string) {
    if (!['7d', '30d', '90d'].includes(range)) {
      throw new BadRequestException('range must be one of 7d, 30d, 90d');
    }
    return this.reportsService.getSummary(range as '7d' | '30d' | '90d');
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post('export')
  @HttpCode(HttpStatus.OK)
  async export(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ExportReportDto,
    @Res() res: Response,
  ) {
    const job = await this.reportsService.createExportJob(
      user.userId,
      'report',
      dto.format,
    );
    try {
      const { columns, rows } = await this.reportsService.buildExportRows(
        dto.sections,
      );
      const buffer = await this.exportService.generateBuffer(
        dto.format,
        columns,
        rows,
      );
      await this.reportsService.completeExportJob(job._id.toString());

      res.setHeader('Content-Type', this.exportService.contentType(dto.format));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="report-export.${dto.format}"`,
      );
      res.send(buffer);
    } catch (error) {
      await this.reportsService.failExportJob(job._id.toString());
      throw error;
    }
  }
}
