import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { WorkspaceService } from './workspace.service';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';
import { UploadService } from '../upload/upload.service';

@ApiTags('workspace')
@ApiBearerAuth()
@Controller('workspace')
export class WorkspaceController {
  constructor(
    private workspaceService: WorkspaceService,
    private uploadService: UploadService,
  ) {}

  @Get()
  get() {
    return this.workspaceService.get();
  }

  @Roles(Role.OWNER, Role.ADMIN)
  @Patch()
  update(@Body() dto: UpdateWorkspaceDto) {
    return this.workspaceService.update(dto);
  }

  @Roles(Role.OWNER, Role.ADMIN)
  @Post('logo')
  @UseInterceptors(FileInterceptor('file'))
  async uploadLogo(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file provided');
    const { url } = await this.uploadService.uploadFile(
      file.buffer,
      'workspace-logos',
    );
    return this.workspaceService.updateLogo(url);
  }
}
