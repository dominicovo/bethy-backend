import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { MaintenanceService } from './maintenance.service';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { ListMaintenanceQueryDto } from './dto/list-maintenance-query.dto';
import { MatchTradespersonDto } from './dto/match-tradesperson.dto';
import { CompleteMaintenanceDto } from './dto/complete-maintenance.dto';
import { UploadService } from '../upload/upload.service';

@ApiTags('maintenance')
@ApiBearerAuth()
@Controller('maintenance')
export class MaintenanceController {
  constructor(
    private maintenanceService: MaintenanceService,
    private uploadService: UploadService,
  ) {}

  @Get()
  list(@Query() query: ListMaintenanceQueryDto) {
    return this.maintenanceService.list(query);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.maintenanceService.findById(id);
  }

  @Post()
  create(@Body() dto: CreateMaintenanceRequestDto) {
    return this.maintenanceService.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateMaintenanceRequestDto) {
    return this.maintenanceService.update(id, dto);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.maintenanceService.remove(id);
  }

  @Post(':id/photos')
  @UseInterceptors(FileInterceptor('file'))
  async uploadPhoto(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file provided');
    const { url } = await this.uploadService.uploadFile(
      file.buffer,
      'maintenance-photos',
    );
    return this.maintenanceService.addPhoto(id, url);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post(':id/start-scouting')
  startScouting(@Param('id') id: string) {
    return this.maintenanceService.startScouting(id);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post(':id/match-tradesperson')
  matchTradesperson(
    @Param('id') id: string,
    @Body() dto: MatchTradespersonDto,
  ) {
    return this.maintenanceService.matchTradesperson(id, dto);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post(':id/approve')
  approve(@Param('id') id: string) {
    return this.maintenanceService.approve(id);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post(':id/decline')
  decline(@Param('id') id: string) {
    return this.maintenanceService.decline(id);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.MANAGER)
  @Post(':id/complete')
  complete(@Param('id') id: string, @Body() dto: CompleteMaintenanceDto) {
    return this.maintenanceService.complete(id, dto);
  }
}
