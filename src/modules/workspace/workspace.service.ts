import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Workspace, WorkspaceDocument } from './schemas/workspace.schema';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';

@Injectable()
export class WorkspaceService {
  constructor(
    @InjectModel(Workspace.name)
    private workspaceModel: Model<WorkspaceDocument>,
  ) {}

  async get(): Promise<WorkspaceDocument> {
    const existing = await this.workspaceModel.findOne();
    if (existing) return existing;
    return this.workspaceModel.create({});
  }

  async update(dto: UpdateWorkspaceDto): Promise<WorkspaceDocument> {
    const workspace = await this.get();
    Object.assign(workspace, dto);
    return workspace.save();
  }

  async updateLogo(logoUrl: string): Promise<WorkspaceDocument> {
    const workspace = await this.get();
    workspace.logoUrl = logoUrl;
    return workspace.save();
  }
}
